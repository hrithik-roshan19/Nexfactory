import assert from 'node:assert/strict';
import express from 'express';
import { after, before, test } from 'node:test';
import { createTelemetryRouter } from './telemetryRoutes.js';

class FakeTelemetryDatabase {
  machines = new Map();
  telemetry = [];
  alerts = [];
  nextTelemetryId = 1;
  nextAlertId = 1;
  connectCount = 0;

  async connect() {
    this.connectCount += 1;
    return { query: this.query.bind(this), release() {} };
  }

  async query(sql, values = []) {
    const query = sql.replace(/\s+/g, ' ').trim();
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(query)) return { rows: [], rowCount: 0 };
    if (query.startsWith('INSERT INTO machines')) {
      if (!this.machines.has(values[0])) this.machines.set(values[0], { device_uuid: values[0], sensor_thresholds: {} });
      return { rows: [], rowCount: 0 };
    }
    if (query.startsWith('SELECT sensor_thresholds FROM machines')) {
      const machine = this.machines.get(values[0]);
      return { rows: machine ? [{ sensor_thresholds: machine.sensor_thresholds }] : [], rowCount: machine ? 1 : 0 };
    }
    if (query.startsWith('INSERT INTO telemetry')) {
      const row = {
        id: String(this.nextTelemetryId++), device_uuid: values[0], vibration_rms: values[1],
        temperature_celsius: values[2], current_amps: values[3], rpm: values[4], voltage_volts: values[5],
        source: values[6], simulation: values[7], dataset: values[8], sensor_payload: JSON.parse(values[9]),
        ims_prediction: values[10] ? JSON.parse(values[10]) : null, inference_status: values[11],
        inference_message: values[12], component_results: JSON.parse(values[13]),
        overall_risk_score: values[14], overall_health_index: values[15], overall_risk_level: values[16],
        data_source: values[17], timestamp: values[18]
      };
      this.telemetry.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (query.startsWith('UPDATE machines SET status')) return { rows: [], rowCount: 1 };
    if (query.startsWith('INSERT INTO ims_alerts')) {
      const [dataset, timestamp, observedAt, riskScore, riskLevel, healthIndex, anomalyScore, recommendedAction, source, machineId, components] = values;
      if (this.alerts.some((alert) => alert.dataset === dataset && alert.observation_timestamp === timestamp)) return { rows: [], rowCount: 0 };
      const row = {
        id: String(this.nextAlertId++), dataset, observation_timestamp: timestamp, observed_at: observedAt, risk_score: riskScore,
        risk_level: riskLevel, health_index: healthIndex, anomaly_score: anomalyScore,
        recommended_action: recommendedAction, source, machine_id: machineId, components: JSON.parse(components), status: 'OPEN'
      };
      this.alerts.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (query.startsWith('SELECT * FROM ims_alerts WHERE dataset')) {
      const row = this.alerts.find((alert) => alert.dataset === values[0] && alert.observation_timestamp === values[1]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (query.startsWith('SELECT id, device_uuid, dataset, timestamp, source')) {
      const row = this.telemetry.filter((item) => item.device_uuid === values[0]).at(-1);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (query.startsWith('UPDATE machines SET sensor_thresholds')) {
      const machine = this.machines.get(values[0]);
      if (!machine) return { rows: [], rowCount: 0 };
      machine.sensor_thresholds = JSON.parse(values[1]);
      return { rows: [{ sensor_thresholds: machine.sensor_thresholds }], rowCount: 1 };
    }
    if (query.startsWith('SELECT sensor_thresholds FROM machines WHERE')) {
      const machine = this.machines.get(values[0]);
      return { rows: machine ? [{ sensor_thresholds: machine.sensor_thresholds }] : [], rowCount: machine ? 1 : 0 };
    }
    throw new Error(`Unexpected query: ${query}`);
  }
}

const database = new FakeTelemetryDatabase();
let server;
let baseUrl;
let inferenceCalls = 0;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', createTelemetryRouter({
    db: database,
    predictImsWindow: async (window) => {
      inferenceCalls += 1;
      assert.equal(window[0].length, 8);
      return {
        is_anomaly: true,
        anomaly_score: -0.21,
        risk_score: 84,
        risk_level: 'CRITICAL',
        health_index: 16,
        recommended_action: 'Investigate the observed IMS vibration anomaly'
      };
    }
  }));
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

function validBody(timestamp = '2026-10-04T10:00:00.000Z') {
  return {
    machineId: 'SIM-IMS-001', source: 'simulator', simulation: true, dataset: '1st_test', timestamp,
    vibration: { window: Array.from({ length: 32 }, () => Array(8).fill(0.1)) },
    temperature: { value: 42, unit: 'C' }, current: { value: 2.5, unit: 'A' },
    voltage: { value: 24, unit: 'V' }, rpm: { value: 1450, unit: 'RPM' }
  };
}

test('valid normalized telemetry runs real-path inference and creates a deduplicated machine alert', async () => {
  const first = await fetch(`${baseUrl}/telemetry`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(validBody())
  });
  const firstBody = await first.json();
  assert.equal(first.status, 201);
  assert.equal(firstBody.telemetry.simulation, true);
  assert.equal(firstBody.vibrationInference.status, 'complete');
  assert.equal(firstBody.risk.riskLevel, 'CRITICAL');
  assert.equal(firstBody.alert.created, true);
  assert.equal(database.alerts[0].observed_at, '2026-10-04T10:00:00.000Z');
  assert.equal(database.telemetry.length, 1);
  assert.equal(database.alerts.length, 1);

  const repeated = await fetch(`${baseUrl}/telemetry`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(validBody())
  });
  const repeatedBody = await repeated.json();
  assert.equal(repeated.status, 201);
  assert.equal(repeatedBody.alert.created, false);
  assert.equal(database.alerts.length, 1);
  assert.equal(inferenceCalls, 2);
});

test('accepts 4-channel dataset vibration without padding it into the 8-channel IMS contract', async () => {
  const body = {
    ...validBody('2026-10-04T10:01:00.000Z'),
    dataset: '2nd_test',
    vibration: { window: Array.from({ length: 32 }, () => Array(4).fill(0.1)) }
  };
  const response = await fetch(`${baseUrl}/v1/telemetry/ingest`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const result = await response.json();
  assert.equal(response.status, 201);
  assert.equal(result.vibrationInference.status, 'incompatible_channels');
  assert.match(result.vibrationInference.message, /8 channels/);
  assert.equal(inferenceCalls, 2);
});

test('rejects missing or invalid telemetry fields before opening a database connection', async () => {
  const beforeConnect = database.connectCount;
  const bodies = [
    { ...validBody(), temperature: undefined },
    { ...validBody(), temperature: { value: 2000, unit: 'C' } },
    { ...validBody(), current: { value: -1, unit: 'A' } },
    { ...validBody(), rpm: { value: -1, unit: 'RPM' } },
    { ...validBody(), machineId: 'invalid machine id' }
  ];
  for (const body of bodies) {
    const response = await fetch(`${baseUrl}/telemetry`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.equal(response.status, 400);
  }
  assert.equal(database.connectCount, beforeConnect);
});

test('allows explicit per-machine threshold configuration and returns the latest telemetry', async () => {
  const response = await fetch(`${baseUrl}/machines/SIM-IMS-001/sensor-thresholds`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ thresholds: { temperature: { warning: 60, critical: 80 }, rpm: { min: 900, max: 2000 } } })
  });
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.thresholds.temperature.critical, 80);

  const latest = await fetch(`${baseUrl}/telemetry/latest?machineId=SIM-IMS-001`);
  const latestBody = await latest.json();
  assert.equal(latest.status, 200);
  assert.equal(latestBody.telemetry.machineId, 'SIM-IMS-001');
  assert.equal(latestBody.telemetry.simulation, true);
  assert.equal(latestBody.telemetry.sensors.voltage.value, 24);
});
