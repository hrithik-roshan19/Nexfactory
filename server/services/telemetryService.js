import { calculateMultiSensorRisk, normalizeTelemetryInput } from './multiSensorRiskService.js';

function machineStatus(riskLevel) {
  if (riskLevel === 'CRITICAL') return 'Critical';
  if (riskLevel === 'HIGH' || riskLevel === 'MEDIUM') return 'Watch';
  if (riskLevel === 'LOW') return 'Healthy';
  return 'Unknown';
}

function alertDataset(machineId, dataset) {
  return dataset ? `${machineId}:${dataset}` : machineId;
}

export async function ingestNormalizedTelemetry(db, body, predictImsWindow) {
  const normalizedResult = normalizeTelemetryInput(body);
  if (normalizedResult.error) {
    const error = new Error(normalizedResult.error);
    error.code = 'INVALID_TELEMETRY';
    throw error;
  }
  const telemetry = normalizedResult.value;
  const window = telemetry.vibration.window;
  let imsPrediction = null;
  let inferenceStatus = 'not_requested';
  let inferenceMessage = null;

  if (window) {
    if (window[0].length !== 8) {
      inferenceStatus = 'incompatible_channels';
      inferenceMessage = 'The saved IMS model requires 8 channels per vibration sample; no channel padding was applied.';
    } else if (window.length < 32) {
      inferenceStatus = 'insufficient_samples';
      inferenceMessage = 'The saved IMS model requires at least 32 vibration samples.';
    } else {
      try {
        imsPrediction = await predictImsWindow(window);
        inferenceStatus = 'complete';
      } catch (error) {
        inferenceStatus = 'unavailable';
        inferenceMessage = error.message || 'IMS inference service unavailable';
      }
    }
  } else {
    inferenceStatus = 'awaiting_ims_window';
    inferenceMessage = 'ADXL345 axis readings are stored; a model-compatible 8-channel window is required for IMS inference.';
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO machines (device_uuid, name, type, location, status)
       VALUES ($1, $1, 'Sensor-enabled equipment', 'Unassigned', 'Unknown')
       ON CONFLICT (device_uuid) DO NOTHING`,
      [telemetry.machineId]
    );
    const machineResult = await client.query(
      'SELECT sensor_thresholds FROM machines WHERE device_uuid = $1',
      [telemetry.machineId]
    );
    const thresholds = machineResult.rows[0]?.sensor_thresholds || {};
    const risk = calculateMultiSensorRisk(telemetry, thresholds, imsPrediction);
    const sensorPayload = {
      vibration: {
        axes: telemetry.vibration.axes,
        rms: telemetry.vibration.rms,
        sampleCount: window?.length || (telemetry.vibration.axes ? 1 : 0),
        channelCount: window?.[0]?.length || (telemetry.vibration.axes ? 3 : null)
      },
      temperature: { value: telemetry.temperature, unit: 'C' },
      current: { value: telemetry.current, unit: 'A' },
      voltage: { value: telemetry.voltage, unit: 'V' },
      rpm: { value: telemetry.rpm, unit: 'RPM' }
    };
    const insert = await client.query(
      `INSERT INTO telemetry
        (device_uuid, vibration_rms, temperature_celsius, current_amps, rpm,
         voltage_volts, source, simulation, dataset, sensor_payload,
         ims_prediction, inference_status, inference_message,
         component_results, overall_risk_score, overall_health_index, overall_risk_level,
         data_source, timestamp)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb,
               $11::jsonb, $12, $13, $14::jsonb, $15, $16, $17, $18, $19)
       RETURNING id`,
      [telemetry.machineId, telemetry.vibration.rms, telemetry.temperature, telemetry.current,
        telemetry.rpm, telemetry.voltage, telemetry.source, telemetry.simulation, telemetry.dataset,
        JSON.stringify(sensorPayload), imsPrediction ? JSON.stringify(imsPrediction) : null,
        inferenceStatus, inferenceMessage, JSON.stringify(risk.components), risk.riskScore,
        risk.healthIndex, risk.riskLevel,
        telemetry.simulation ? 'simulator' : telemetry.source === 'esp32' ? 'production' : telemetry.source,
        telemetry.timestamp]
    );

    await client.query(
      `UPDATE machines SET status = $1, updated_at = NOW() WHERE device_uuid = $2`,
      [machineStatus(risk.riskLevel), telemetry.machineId]
    );

    let alert = null;
    if (risk.riskScore !== null && ['HIGH', 'CRITICAL'].includes(risk.riskLevel)) {
      const dataset = alertDataset(telemetry.machineId, telemetry.dataset);
      const observationTimestamp = telemetry.timestamp.replace(/Z$/, '').replace(/([+-]\d\d:\d\d)$/, '');
      const alertResult = await client.query(
        `INSERT INTO ims_alerts
          (dataset, observation_timestamp, observed_at, risk_score, risk_level, health_index,
           anomaly_score, recommended_action, source, machine_id, components)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
         ON CONFLICT (dataset, observation_timestamp) DO NOTHING
         RETURNING *`,
        [dataset, observationTimestamp, telemetry.timestamp, risk.riskScore, risk.riskLevel, risk.healthIndex,
          imsPrediction?.anomaly_score ?? null, risk.recommendedAction, telemetry.source,
          telemetry.machineId, JSON.stringify(risk.components)]
      );
      const created = Boolean(alertResult.rows[0]);
      alert = alertResult.rows[0] || (await client.query(
        'SELECT * FROM ims_alerts WHERE dataset = $1 AND observation_timestamp = $2',
        [dataset, observationTimestamp]
      )).rows[0];
      alert = alert ? { ...alert, wasCreated: created } : null;
    }

    await client.query('COMMIT');
    return {
      status: 'OK',
      telemetry: {
        id: insert.rows[0].id,
        machineId: telemetry.machineId,
        dataset: telemetry.dataset,
        timestamp: telemetry.timestamp,
        source: telemetry.source,
        simulation: telemetry.simulation,
        sensors: sensorPayload
      },
      vibrationInference: { status: inferenceStatus, message: inferenceMessage, result: imsPrediction },
      risk,
      alert: alert ? {
        id: alert.id,
        status: alert.status,
        riskLevel: alert.risk_level,
        dataset: alert.dataset,
        created: alert.wasCreated
      } : null
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
