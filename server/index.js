import express from 'express';
import cors from 'cors';
import { calculateAnomalyScore } from './aiEngine.js';
import { pool } from './db/connection.js';
import { ML_SERVICE_URL, predictImsWindow, predictTelemetry } from './services/mlService.js';
import { calculateHistoricalRul } from './services/rulEngine.js';
import { createMaintenanceWorkOrder, createManualMaintenanceWorkOrder, findOpenWorkOrder, HISTORY_STATUSES, isValidPriority, isValidStatus, updateMaintenanceWorkOrder } from './services/maintenanceService.js';
import { getAnomalyEvents, getDatasetSummary, getImsHealth, getRiskOverview, getRiskRows, getTrends } from './services/imsRiskService.js';
import { createImsWorkflowRouter } from './routes/imsWorkflowRoutes.js';
import { createTelemetryRouter } from './routes/telemetryRoutes.js';
import { createSimulatorRouter } from './routes/simulatorRoutes.js';
import { syncLatestRiskAlerts } from './services/imsWorkflowService.js';
import { ImsSimulator } from './services/imsSimulator.js';
import { ingestNormalizedTelemetry } from './services/telemetryService.js';

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors({
  origin: [
    'https://nex-factory.vercel.app',
    'http://localhost:3000',
    'http://localhost:5000'
  ],
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));

const presentationDefaults = {
  'CM-03': { estDowntimeAvoidedRupees: 184000, hourlyDowntimeCostRupees: 42000, powerKW: 18.5, excessPowerKW: 4.8, efficiencyScore: 68, vibrationBaseline: 2.1, tempBaseline: 52.0, currentBaseline: 15.0, rpmBaseline: 1450 },
  'CNC-01': { estDowntimeAvoidedRupees: 120000, hourlyDowntimeCostRupees: 65000, powerKW: 28.0, excessPowerKW: 0.2, efficiencyScore: 96, vibrationBaseline: 1.7, tempBaseline: 47.0, currentBaseline: 14.0, rpmBaseline: 3200 }
};

function mapMachine(row) {
  const defaults = presentationDefaults[row.device_uuid] || {};
  return {
    id: row.device_uuid,
    name: row.name,
    type: row.type,
    location: row.location,
    healthScore: row.health_score ?? 100,
    riskScore: row.risk_score ?? 0,
    status: row.prediction_status || row.machine_status,
    rulDays: row.rul_days ?? 45,
    rulConfidence: row.rul_confidence || 'LOW',
    degradationRate: row.degradation_rate ?? 0,
    rulMethod: row.rul_method || 'historical_health_trend_insufficient_data',
    failureProbability: row.failure_probability ?? 0,
    estDowntimeAvoidedRupees: defaults.estDowntimeAvoidedRupees || 0,
    hourlyDowntimeCostRupees: defaults.hourlyDowntimeCostRupees || 0,
    metrics: {
      vibration: row.vibration_rms ?? 0,
      vibrationBaseline: defaults.vibrationBaseline ?? 1.8,
      temperature: row.temperature_celsius ?? 0,
      tempBaseline: defaults.tempBaseline ?? 45.0,
      current: row.current_amps ?? 0,
      currentBaseline: defaults.currentBaseline ?? 14.0,
      rpm: row.rpm ?? 0,
      rpmBaseline: defaults.rpmBaseline ?? 0
    },
    powerKW: defaults.powerKW || 0,
    excessPowerKW: defaults.excessPowerKW || 0,
    efficiencyScore: defaults.efficiencyScore || 0,
    primaryReason: row.primary_reason || 'No prediction available.',
    recommendation: row.recommendation || 'Standard preventive maintenance schedule.'
  };
}

async function findMachine(deviceUuid) {
  const { rows } = await pool.query(`
    SELECT m.device_uuid, m.name, m.type, m.location, m.status AS machine_status,
           t.vibration_rms, t.temperature_celsius, t.current_amps, t.rpm,
           p.health_score, p.risk_score, p.status AS prediction_status, p.rul_days,
           p.failure_probability, p.primary_reason, p.recommendation,
           p.rul_confidence, p.degradation_rate, p.rul_method
    FROM machines m
    LEFT JOIN LATERAL (
      SELECT vibration_rms, temperature_celsius, current_amps, rpm
      FROM telemetry
      WHERE device_uuid = m.device_uuid
      ORDER BY timestamp DESC
      LIMIT 1
    ) t ON TRUE
    LEFT JOIN LATERAL (
      SELECT health_score, risk_score, status, rul_days, failure_probability, primary_reason, recommendation
      FROM predictions
      WHERE device_uuid = m.device_uuid
      ORDER BY created_at DESC
      LIMIT 1
    ) p ON TRUE
    WHERE m.device_uuid = $1`, [deviceUuid]);

  return rows[0] || null;
}

function validateTelemetry(body) {
  const { device_uuid, vibration_rms, temp_celsius, current_amps, rpm } = body;
  if (typeof device_uuid !== 'string' || device_uuid.trim() === '') {
    return 'device_uuid is required';
  }

  for (const [name, value] of Object.entries({ vibration_rms, temp_celsius, current_amps, rpm })) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `${name} must be a finite number`;
    }
  }

  return null;
}

function isValidTimestamp(value) {
  return value === undefined || value === null || (typeof value === 'string' && !Number.isNaN(new Date(value).getTime()));
}

function telemetryMetrics({ vibration_rms, temp_celsius, current_amps, rpm }) {
  return {
    vibration: vibration_rms,
    vibrationBaseline: 1.8,
    temperature: temp_celsius,
    tempBaseline: 45.0,
    current: current_amps,
    currentBaseline: 14.0,
    rpm
  };
}

async function loadHistoricalPredictionHistory(deviceUuid) {
  const { rows } = await pool.query(`
    SELECT p.health_score, p.risk_score, p.created_at,
           t.vibration_rms, t.temperature_celsius, t.current_amps, t.rpm
    FROM predictions p
    LEFT JOIN LATERAL (
      SELECT vibration_rms, temperature_celsius, current_amps, rpm
      FROM telemetry
      WHERE device_uuid = p.device_uuid
      ORDER BY ABS(EXTRACT(EPOCH FROM (timestamp - p.created_at)))
      LIMIT 1
    ) t ON TRUE
    WHERE p.device_uuid = $1
    ORDER BY p.created_at ASC`, [deviceUuid]);
  const predictionSpanDays = rows.length > 1
    ? (new Date(rows.at(-1).created_at) - new Date(rows[0].created_at)) / 86400000
    : 0;
  if (rows.length >= 5 && predictionSpanDays >= 1) {
    return rows;
  }

  const telemetry = await pool.query(
    `SELECT vibration_rms, temperature_celsius, current_amps, rpm, timestamp
     FROM telemetry WHERE device_uuid = $1 ORDER BY timestamp ASC`,
    [deviceUuid]
  );
  if (telemetry.rows.length < 5) {
    return rows;
  }

  const median = (values) => {
    const sorted = values.slice().sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
  };
  const baselines = {
    vibration: median(telemetry.rows.map((row) => Number(row.vibration_rms))),
    temperature: median(telemetry.rows.map((row) => Number(row.temperature_celsius))),
    current: median(telemetry.rows.map((row) => Number(row.current_amps)))
  };

  return telemetry.rows.map((row) => {
    const historicalScore = calculateAnomalyScore({
      vibration: Number(row.vibration_rms),
      vibrationBaseline: baselines.vibration,
      temperature: Number(row.temperature_celsius),
      tempBaseline: baselines.temperature,
      current: Number(row.current_amps),
      currentBaseline: baselines.current,
      rpm: Number(row.rpm)
    });
    return {
      health_score: historicalScore.healthScore,
      risk_score: historicalScore.riskScore,
      created_at: row.timestamp,
      vibration_rms: row.vibration_rms,
      temperature_celsius: row.temperature_celsius,
      current_amps: row.current_amps,
      rpm: row.rpm
    };
  });
}

function convertMlResult(mlResult) {
  const riskScore = Math.max(0, Math.min(100, Math.round(mlResult.anomaly_score * 100)));
  let status = 'Healthy';
  if (riskScore > 75) status = 'Critical';
  else if (riskScore > 35) status = 'Watch';

  return {
    healthScore: Math.max(5, 100 - riskScore),
    riskScore,
    status,
    rulDays: 45,
    failureProbability: Math.min(99, Math.round(riskScore * 0.95)),
    primaryReason: mlResult.is_anomaly
      ? `Isolation Forest anomaly detected (score ${mlResult.anomaly_score.toFixed(2)}).`
      : 'Isolation Forest found no significant anomaly.',
    recommendation: mlResult.is_anomaly
      ? 'Review recent telemetry and schedule a maintenance inspection.'
      : 'Standard preventive maintenance schedule.'
  };
}

app.get('/api/health', async (req, res) => {
  const timestamp = new Date().toISOString();
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected', timestamp });
  } catch (error) {
    console.error('Health check failed:', error.message);
    res.status(503).json({ status: 'error', database: 'disconnected', timestamp });
  }
});

function parseApiLimit(value, fallback, maximum) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, maximum);
}

function handleImsError(error, res) {
  if (error.code === 'IMS_RISK_DATA_MISSING' || error.code === 'IMS_RISK_DATA_READ_ERROR') {
    return res.status(503).json({ error: 'IMS risk data unavailable' });
  }
  if (error.code === 'IMS_RISK_DATA_INVALID') {
    return res.status(500).json({ error: 'IMS risk data invalid' });
  }
  console.error('IMS risk service failed:', error.message);
  return res.status(500).json({ error: 'IMS risk service unavailable' });
}

app.get('/api/ims/health', async (req, res) => {
  try {
    const [health, mlAvailable] = await Promise.all([
      getImsHealth(),
      fetch(`${ML_SERVICE_URL}/predict/ims/health`, { signal: AbortSignal.timeout(4000) })
        .then(async response => response.ok && (await response.json()).model_loaded === true)
        .catch(() => false)
    ]);
    res.json({ ...health, mlAvailable, status: mlAvailable ? health.status : 'degraded' });
  } catch (error) {
    handleImsError(error, res);
  }
});

app.get('/api/ims/risk', async (req, res) => {
  try {
    res.json(await getRiskOverview({
      trendLimit: parseApiLimit(req.query.limit, 1000, 5000),
      eventLimit: parseApiLimit(req.query.event_limit, 50, 500)
    }));
  } catch (error) {
    handleImsError(error, res);
  }
});

app.get('/api/ims/risk/summary', async (req, res) => {
  try {
    res.json({ datasetSummary: await getDatasetSummary() });
  } catch (error) {
    handleImsError(error, res);
  }
});

app.get('/api/ims/risk/trends', async (req, res) => {
  try {
    res.json({
      dataset: req.query.dataset || null,
      trends: await getTrends({ dataset: req.query.dataset, limit: parseApiLimit(req.query.limit, 1000, 5000) })
    });
  } catch (error) {
    handleImsError(error, res);
  }
});

app.get('/api/ims/risk/events', async (req, res) => {
  try {
    res.json({
      dataset: req.query.dataset || null,
      events: await getAnomalyEvents({ dataset: req.query.dataset, limit: parseApiLimit(req.query.limit, 50, 500) })
    });
  } catch (error) {
    handleImsError(error, res);
  }
});

app.post('/predict/ims', async (req, res) => {
  if (!Array.isArray(req.body?.vibration)) {
    return res.status(400).json({ error: 'vibration must be an array of channel samples' });
  }
  try {
    res.json(await predictImsWindow(req.body.vibration));
  } catch (error) {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 503;
    res.status(status).json({ error: status === 503 ? 'IMS prediction service unavailable' : error.message });
  }
});

const simulator = new ImsSimulator({
  ingest: (telemetry) => ingestNormalizedTelemetry(pool, telemetry, predictImsWindow)
});

app.use('/api', createTelemetryRouter({ db: pool, predictImsWindow }));
app.use('/api', createSimulatorRouter({ simulator }));
app.use('/api', createImsWorkflowRouter({ db: pool }));

app.get(['/api/machines', '/api/machines/'], async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT m.device_uuid, m.name, m.type, m.location, m.status AS machine_status,
             t.vibration_rms, t.temperature_celsius, t.current_amps, t.rpm,
             p.health_score, p.risk_score, p.status AS prediction_status, p.rul_days,
             p.failure_probability, p.primary_reason, p.recommendation,
             p.rul_confidence, p.degradation_rate, p.rul_method
      FROM machines m
      LEFT JOIN LATERAL (
        SELECT vibration_rms, temperature_celsius, current_amps, rpm
        FROM telemetry
        WHERE device_uuid = m.device_uuid
        ORDER BY timestamp DESC
        LIMIT 1
      ) t ON TRUE
      LEFT JOIN LATERAL (
         SELECT health_score, risk_score, status, rul_days, failure_probability, primary_reason, recommendation,
           rul_confidence, degradation_rate, rul_method
        FROM predictions
        WHERE device_uuid = m.device_uuid
        ORDER BY created_at DESC
        LIMIT 1
      ) p ON TRUE
      ORDER BY m.id`);

    res.json({ status: 'OK', machines: rows.map(mapMachine) });
  } catch (error) {
    console.error('Machine list query failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/machines/:deviceUuid', async (req, res) => {
  try {
    const machine = await findMachine(req.params.deviceUuid);
    if (!machine) {
      return res.status(404).json({ error: 'Machine not found' });
    }
    res.json({ status: 'OK', machine: mapMachine(machine) });
  } catch (error) {
    console.error('Machine query failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/machines/:deviceUuid/telemetry', async (req, res) => {
  try {
    const machine = await pool.query('SELECT 1 FROM machines WHERE device_uuid = $1', [req.params.deviceUuid]);
    if (machine.rowCount === 0) {
      return res.status(404).json({ error: 'Machine not found' });
    }
    const { rows } = await pool.query(
      `SELECT id, device_uuid, vibration_rms, temperature_celsius, current_amps, rpm, timestamp
       FROM telemetry WHERE device_uuid = $1 ORDER BY timestamp DESC`,
      [req.params.deviceUuid]
    );
    res.json({ status: 'OK', device_uuid: req.params.deviceUuid, telemetry: rows });
  } catch (error) {
    console.error('Telemetry query failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/machines/:deviceUuid/predictions', async (req, res) => {
  try {
    const machine = await pool.query('SELECT 1 FROM machines WHERE device_uuid = $1', [req.params.deviceUuid]);
    if (machine.rowCount === 0) {
      return res.status(404).json({ error: 'Machine not found' });
    }
    const { rows } = await pool.query(
      `SELECT id, device_uuid, health_score, risk_score, status, rul_days, failure_probability,
              primary_reason, recommendation, model_name, model_version, trained_at, created_at
       FROM predictions WHERE device_uuid = $1 ORDER BY created_at DESC`,
      [req.params.deviceUuid]
    );
    res.json({ status: 'OK', device_uuid: req.params.deviceUuid, predictions: rows });
  } catch (error) {
    console.error('Prediction query failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/maintenance', async (req, res) => {
  try {
    const filters = [];
    const values = [];
    const addFilter = (sql, value) => {
      values.push(value);
      filters.push(sql.replace('?', `$${values.length}`));
    };
    if (req.query.status !== undefined) {
      if (!isValidStatus(req.query.status)) return res.status(400).json({ error: 'Invalid maintenance status' });
      addFilter('status = ?', req.query.status);
    }
    if (req.query.device_uuid !== undefined) addFilter('device_uuid = ?', req.query.device_uuid);
    if (req.query.priority !== undefined) {
      if (!isValidPriority(req.query.priority)) return res.status(400).json({ error: 'Invalid maintenance priority' });
      addFilter('priority = ?', req.query.priority);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const { rows } = await pool.query(`SELECT * FROM maintenance_work_orders ${where} ORDER BY created_at DESC`, values);
    res.json({ status: 'OK', workOrders: rows });
  } catch (error) {
    console.error('Maintenance list query failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/maintenance/history/:deviceUuid', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM maintenance_work_orders
       WHERE device_uuid = $1 AND status = ANY($2::text[])
       ORDER BY COALESCE(completed_at, created_at) DESC`,
      [req.params.deviceUuid, HISTORY_STATUSES]
    );
    res.json({ status: 'OK', device_uuid: req.params.deviceUuid, workOrders: rows });
  } catch (error) {
    console.error('Maintenance history query failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/maintenance/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM maintenance_work_orders WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Maintenance work order not found' });
    res.json({ status: 'OK', workOrder: rows[0] });
  } catch (error) {
    console.error('Maintenance detail query failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/maintenance', async (req, res) => {
  const { device_uuid, prediction_id, title, description, priority, recommended_action, scheduled_at, assigned_to, estimated_downtime_hours } = req.body;
  if (typeof device_uuid !== 'string' || device_uuid.trim() === '') {
    return res.status(400).json({ error: 'device_uuid is required' });
  }
  const selectedPriority = priority || 'MEDIUM';
  if (!isValidPriority(selectedPriority)) return res.status(400).json({ error: 'Invalid maintenance priority' });
  if (estimated_downtime_hours !== undefined && (!Number.isFinite(estimated_downtime_hours) || estimated_downtime_hours < 0)) {
    return res.status(400).json({ error: 'estimated_downtime_hours must be a non-negative number' });
  }
  if (!isValidTimestamp(scheduled_at)) return res.status(400).json({ error: 'scheduled_at must be a valid timestamp' });

  try {
    const machine = await pool.query('SELECT 1 FROM machines WHERE device_uuid = $1', [device_uuid]);
    if (machine.rowCount === 0) return res.status(404).json({ error: 'Machine not found' });
    if (prediction_id !== undefined) {
      const prediction = await pool.query('SELECT 1 FROM predictions WHERE id = $1 AND device_uuid = $2', [prediction_id, device_uuid]);
      if (prediction.rowCount === 0) return res.status(400).json({ error: 'prediction_id does not belong to device_uuid' });
    }
    const result = await createManualMaintenanceWorkOrder(pool, {
      deviceUuid: device_uuid, predictionId: prediction_id, title, description,
      priority: selectedPriority, recommendedAction: recommended_action,
      scheduledAt: scheduled_at, assignedTo: assigned_to, estimatedDowntimeHours: estimated_downtime_hours
    });
    if (!result.created) return res.status(409).json({ error: 'An unresolved work order already exists', workOrder: result.workOrder });
    res.status(201).json({ status: 'OK', workOrder: result.workOrder });
  } catch (error) {
    console.error('Maintenance creation failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.patch('/api/maintenance/:id', async (req, res) => {
  const allowed = ['status', 'scheduled_at', 'assigned_to', 'completed_notes', 'started_at', 'completed_at'];
  const changes = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));
  if (Object.keys(changes).length === 0) return res.status(400).json({ error: 'No valid maintenance fields supplied' });
  if (changes.status && !isValidStatus(changes.status)) return res.status(400).json({ error: 'Invalid maintenance status' });
  for (const field of ['scheduled_at', 'started_at', 'completed_at']) {
    if (!isValidTimestamp(changes[field])) return res.status(400).json({ error: `${field} must be a valid timestamp` });
  }

  try {
    const workOrder = await updateMaintenanceWorkOrder(pool, req.params.id, changes);
    if (!workOrder) return res.status(404).json({ error: 'Maintenance work order not found' });
    res.json({ status: 'OK', workOrder });
  } catch (error) {
    if (error.code === 'INVALID_STATUS_TRANSITION') return res.status(400).json({ error: error.message });
    console.error('Maintenance update failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/overview', async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT m.device_uuid, m.name, m.type, m.location, m.status AS machine_status,
             t.vibration_rms, t.temperature_celsius, t.current_amps, t.rpm,
             p.health_score, p.risk_score, p.status AS prediction_status, p.rul_days,
             p.failure_probability, p.primary_reason, p.recommendation,
             p.rul_confidence, p.degradation_rate, p.rul_method
      FROM machines m
      LEFT JOIN LATERAL (
        SELECT vibration_rms, temperature_celsius, current_amps, rpm
        FROM telemetry
        WHERE device_uuid = m.device_uuid
        ORDER BY timestamp DESC
        LIMIT 1
      ) t ON TRUE
      LEFT JOIN LATERAL (
         SELECT health_score, risk_score, status, rul_days, failure_probability, primary_reason, recommendation,
           rul_confidence, degradation_rate, rul_method
        FROM predictions
        WHERE device_uuid = m.device_uuid
        ORDER BY created_at DESC
        LIMIT 1
      ) p ON TRUE
      ORDER BY m.id`);

    const machines = rows.map(mapMachine);
    res.json({
      status: 'OK',
      totalMachines: machines.length,
      totalAvoidedSavingsRupees: machines.reduce((acc, machine) => acc + machine.estDowntimeAvoidedRupees, 0),
      machines
    });
  } catch (error) {
    console.error('Overview query failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/v1/telemetry/ingest', async (req, res) => {
  const validationError = validateTelemetry(req.body);
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }

  const { device_uuid, vibration_rms, temp_celsius, current_amps, rpm } = req.body;

  let client;
  let maintenance = { required: false, workOrderId: null, priority: null };
  try {
    const machine = await pool.query('SELECT 1 FROM machines WHERE device_uuid = $1', [device_uuid]);
    if (machine.rowCount === 0) {
      return res.status(404).json({ error: 'Machine not found' });
    }

    const metrics = telemetryMetrics(req.body);
    await pool.query(
      `INSERT INTO telemetry (device_uuid, vibration_rms, temperature_celsius, current_amps, rpm)
       VALUES ($1, $2, $3, $4, $5)`,
      [device_uuid, vibration_rms, temp_celsius, current_amps, rpm]
    );

    let aiResult;
    let modelMetadata;
    try {
      const mlResult = await predictTelemetry({
        device_uuid,
        vibration_rms,
        temperature_celsius: temp_celsius,
        current_amps,
        rpm
      });
      aiResult = convertMlResult(mlResult);
      modelMetadata = {
        modelName: mlResult.model_name || mlResult.model || 'IsolationForest',
        modelVersion: mlResult.model_version || null,
        trainedAt: mlResult.trained_at || null
      };
    } catch (error) {
      console.warn(`ML service unavailable; using statistical fallback: ${error.message}`);
      aiResult = calculateAnomalyScore(metrics);
      modelMetadata = {
        modelName: 'StatisticalFallback',
        modelVersion: null,
        trainedAt: null
      };
    }

    const historicalRul = calculateHistoricalRul({
      history: await loadHistoricalPredictionHistory(device_uuid),
      currentHealth: aiResult.healthScore,
      currentRiskScore: aiResult.riskScore
    });
    aiResult = {
      ...aiResult,
      rulDays: historicalRul.rulDays,
      rulConfidence: historicalRul.rulConfidence,
      degradationRate: historicalRul.degradationRate,
      rulMethod: historicalRul.rulMethod
    };

    client = await pool.connect();
    await client.query('BEGIN');
    const predictionInsert = await client.query(
      `INSERT INTO predictions
        (device_uuid, health_score, risk_score, status, rul_days, failure_probability, primary_reason, recommendation,
         model_name, model_version, trained_at, rul_confidence, degradation_rate, rul_method)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      RETURNING id`,
      [device_uuid, aiResult.healthScore, aiResult.riskScore, aiResult.status, aiResult.rulDays, aiResult.failureProbability, aiResult.primaryReason, aiResult.recommendation,
        modelMetadata.modelName, modelMetadata.modelVersion, modelMetadata.trainedAt, aiResult.rulConfidence, aiResult.degradationRate, aiResult.rulMethod]
    );
    const maintenanceResult = await createMaintenanceWorkOrder(client, {
      deviceUuid: device_uuid,
      predictionId: predictionInsert.rows[0].id,
      healthScore: aiResult.healthScore,
      riskScore: aiResult.riskScore,
      rulDays: aiResult.rulDays,
      failureProbability: aiResult.failureProbability,
      primaryReason: aiResult.primaryReason,
      recommendation: aiResult.recommendation
    });
    maintenance = {
      required: maintenanceResult.required,
      workOrderId: maintenanceResult.workOrder?.id || null,
      priority: maintenanceResult.workOrder?.priority || maintenanceResult.evaluation?.priority || null
    };
    await client.query(
      `UPDATE machines SET status = $1, updated_at = NOW() WHERE device_uuid = $2`,
      [aiResult.status, device_uuid]
    );
    await client.query('COMMIT');

    res.json({
      message: 'Telemetry ingested successfully',
      device_uuid,
      timestamp: new Date().toISOString(),
      aiResult,
      maintenance
    });
  } catch (error) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('Telemetry ingestion failed:', error.message);
    res.status(500).json({ error: 'Database error' });
  } finally {
    client?.release();
  }
});

app.use((error, req, res, next) => {
  if (error instanceof SyntaxError && 'body' in error) {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  console.error('Unhandled server error:', error.message);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`PredictIQ Express Server running on port ${PORT}`);
  getRiskRows()
    .then((rows) => syncLatestRiskAlerts(pool, rows))
    .then((created) => console.log(`Synchronized ${created.length} new high or critical IMS alert(s).`))
    .catch((error) => console.warn('Initial IMS alert sync skipped; alert endpoints will retry:', error.message));
});
