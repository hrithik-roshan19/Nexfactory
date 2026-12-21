import express from 'express';
import { validateSensorThresholds } from '../services/multiSensorRiskService.js';
import { ingestNormalizedTelemetry } from '../services/telemetryService.js';

const MACHINE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

function sendIngestError(error, res) {
  if (error.code === 'INVALID_TELEMETRY') return res.status(400).json({ error: error.message });
  console.error('Normalized telemetry ingestion failed:', error.message);
  return res.status(500).json({ error: 'Telemetry could not be stored' });
}

function mapLatestTelemetry(row) {
  if (!row) return null;
  let sensors = row.sensor_payload;
  if (typeof sensors === 'string') {
    try { sensors = JSON.parse(sensors); } catch { sensors = null; }
  }
  let components = row.component_results;
  if (typeof components === 'string') {
    try { components = JSON.parse(components); } catch { components = null; }
  }
  let inference = row.ims_prediction;
  if (typeof inference === 'string') {
    try { inference = JSON.parse(inference); } catch { inference = null; }
  }
  return {
    id: row.id,
    machineId: row.device_uuid,
    dataset: row.dataset,
    timestamp: row.timestamp,
    source: row.source || row.data_source,
    simulation: Boolean(row.simulation),
    sensors: sensors || {
      vibration: { rms: row.vibration_rms, unit: 'sensor units' },
      temperature: { value: row.temperature_celsius, unit: 'C' },
      current: { value: row.current_amps, unit: 'A' },
      voltage: { value: row.voltage_volts, unit: 'V' },
      rpm: { value: row.rpm, unit: 'RPM' }
    },
    vibrationInference: { status: row.inference_status || 'not_available', message: row.inference_message, result: inference },
    risk: {
      riskScore: row.overall_risk_score === null ? null : Number(row.overall_risk_score),
      healthIndex: row.overall_health_index === null ? null : Number(row.overall_health_index),
      riskLevel: row.overall_risk_level || 'UNCONFIGURED',
      components: components || {}
    }
  };
}

export function createTelemetryRouter({ db, predictImsWindow }) {
  const router = express.Router();

  async function ingest(req, res) {
    try {
      const result = await ingestNormalizedTelemetry(db, req.body, predictImsWindow);
      res.status(201).json(result);
    } catch (error) {
      sendIngestError(error, res);
    }
  }

  router.post('/telemetry', ingest);
  router.post('/v1/telemetry/ingest', (req, res, next) => {
    if (req.body && (Object.hasOwn(req.body, 'machineId') || (Object.hasOwn(req.body, 'simulation') && !Object.hasOwn(req.body, 'device_uuid')))) return ingest(req, res);
    return next();
  });

  router.get('/telemetry/latest', async (req, res) => {
    const machineId = req.query.machineId;
    if (typeof machineId !== 'string' || !MACHINE_ID_PATTERN.test(machineId)) {
      return res.status(400).json({ error: 'machineId is required' });
    }
    try {
      const { rows } = await db.query(
        `SELECT id, device_uuid, dataset, timestamp, source, simulation, data_source,
                vibration_rms, temperature_celsius, current_amps, voltage_volts, rpm,
                sensor_payload, ims_prediction, inference_status, inference_message,
                component_results, overall_risk_score, overall_health_index, overall_risk_level
         FROM telemetry WHERE device_uuid = $1 ORDER BY timestamp DESC, id DESC LIMIT 1`,
        [machineId]
      );
      res.json({ status: 'OK', telemetry: mapLatestTelemetry(rows[0]) });
    } catch (error) {
      console.error('Latest telemetry query failed:', error.message);
      res.status(500).json({ error: 'Telemetry storage unavailable' });
    }
  });

  router.get('/machines/:machineId/sensor-thresholds', async (req, res) => {
    if (!MACHINE_ID_PATTERN.test(req.params.machineId)) return res.status(400).json({ error: 'Invalid machineId' });
    try {
      const { rows } = await db.query('SELECT sensor_thresholds FROM machines WHERE device_uuid = $1', [req.params.machineId]);
      if (!rows[0]) return res.status(404).json({ error: 'Machine not found' });
      res.json({ status: 'OK', machineId: req.params.machineId, thresholds: rows[0].sensor_thresholds || {} });
    } catch (error) {
      console.error('Sensor threshold query failed:', error.message);
      res.status(500).json({ error: 'Machine configuration unavailable' });
    }
  });

  router.put('/machines/:machineId/sensor-thresholds', async (req, res) => {
    if (!MACHINE_ID_PATTERN.test(req.params.machineId)) return res.status(400).json({ error: 'Invalid machineId' });
    const validation = validateSensorThresholds(req.body?.thresholds);
    if (validation.error) return res.status(400).json({ error: validation.error });
    try {
      const { rows } = await db.query(
        'UPDATE machines SET sensor_thresholds = $2::jsonb, updated_at = NOW() WHERE device_uuid = $1 RETURNING sensor_thresholds',
        [req.params.machineId, JSON.stringify(validation.value)]
      );
      if (!rows[0]) return res.status(404).json({ error: 'Machine not found' });
      res.json({ status: 'OK', machineId: req.params.machineId, thresholds: rows[0].sensor_thresholds });
    } catch (error) {
      console.error('Sensor threshold update failed:', error.message);
      res.status(500).json({ error: 'Machine configuration could not be saved' });
    }
  });

  return router;
}

export { mapLatestTelemetry };
