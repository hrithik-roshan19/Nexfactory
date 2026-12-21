import assert from 'node:assert/strict';
import express from 'express';
import { after, before, test } from 'node:test';
import { createImsWorkflowRouter } from './imsWorkflowRoutes.js';

class FakeWorkflowDatabase {
  alerts = [];
  tasks = [];
  nextAlertId = 1;
  nextTaskId = 1;

  async connect() {
    return { query: this.query.bind(this), release() {} };
  }

  async query(sql, values = []) {
    const query = sql.replace(/\s+/g, ' ').trim();
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(query)) return { rows: [], rowCount: 0 };

    if (query.startsWith('INSERT INTO ims_alerts')) {
      const [dataset, timestamp, riskScore, riskLevel, healthIndex, anomalyScore, recommendedAction] = values;
      if (this.alerts.some((item) => item.dataset === dataset && item.observation_timestamp === timestamp)) {
        return { rows: [], rowCount: 0 };
      }
      const alert = {
        id: String(this.nextAlertId++), dataset, observation_timestamp: timestamp,
        risk_score: riskScore, risk_level: riskLevel, health_index: healthIndex,
        anomaly_score: anomalyScore, recommended_action: recommendedAction,
        status: 'OPEN', created_at: new Date().toISOString(), acknowledged_at: null,
        resolved_at: null, resolution_notes: null
      };
      this.alerts.push(alert);
      return { rows: [alert], rowCount: 1 };
    }

    if (query.startsWith('SELECT a.*, t.id AS maintenance_task_id')) {
      let alerts = this.alerts;
      if (query.includes('WHERE a.status = ANY')) alerts = alerts.filter((alert) => values[0].includes(alert.status));
      else if (query.includes('WHERE a.status = $1')) alerts = alerts.filter((alert) => alert.status === values[0]);
      else if (query.includes('WHERE a.id = $1')) alerts = alerts.filter((alert) => alert.id === String(values[0]));
      return { rows: alerts.map((alert) => ({
        ...alert,
        maintenance_task_id: this.tasks.find((task) => task.alert_id === alert.id)?.id ?? null,
        maintenance_task_status: this.tasks.find((task) => task.alert_id === alert.id)?.status ?? null
      })), rowCount: alerts.length };
    }

    if (query.startsWith('SELECT * FROM ims_alerts WHERE id = $1')) {
      const alert = this.alerts.find((item) => item.id === String(values[0]));
      return { rows: alert ? [{ ...alert }] : [], rowCount: alert ? 1 : 0 };
    }

    if (query.startsWith('UPDATE ims_alerts') && query.includes("SET status = 'ACKNOWLEDGED'")) {
      const alert = this.alerts.find((item) => item.id === String(values[0]));
      if (alert) {
        alert.status = 'ACKNOWLEDGED';
        alert.acknowledged_at ||= new Date().toISOString();
      }
      return { rows: alert ? [{ ...alert }] : [], rowCount: alert ? 1 : 0 };
    }

    if (query.startsWith('UPDATE ims_alerts') && query.includes("SET status = 'RESOLVED'")) {
      const alert = this.alerts.find((item) => item.id === String(values[0]));
      if (alert) {
        alert.status = 'RESOLVED';
        alert.resolved_at ||= new Date().toISOString();
        alert.resolution_notes = values[1] ?? alert.resolution_notes;
      }
      return { rows: alert ? [{ ...alert }] : [], rowCount: alert ? 1 : 0 };
    }

    if (query.startsWith('UPDATE ims_maintenance_tasks') && query.includes("SET status = 'COMPLETED'")) {
      const [alertId, notes, activeStatuses] = values;
      const affected = this.tasks.filter((task) => task.alert_id === String(alertId) && activeStatuses.includes(task.status));
      affected.forEach((task) => {
        task.status = 'COMPLETED';
        task.completed_at ||= new Date().toISOString();
        task.resolution_notes = notes ?? task.resolution_notes;
      });
      return { rows: affected.map((task) => ({ ...task })), rowCount: affected.length };
    }

    if (query.startsWith('INSERT INTO ims_maintenance_tasks')) {
      const [alertId, machine, issue, recommendedAction, priority] = values;
      if (this.tasks.some((task) => task.alert_id === String(alertId))) return { rows: [], rowCount: 0 };
      const task = {
        id: String(this.nextTaskId++), alert_id: String(alertId), machine, issue,
        recommended_action: recommendedAction, priority, status: 'OPEN',
        created_at: new Date().toISOString(), resolution_notes: null, completed_at: null
      };
      this.tasks.push(task);
      return { rows: [{ ...task }], rowCount: 1 };
    }

    if (query.startsWith('SELECT * FROM ims_maintenance_tasks WHERE alert_id = $1')) {
      const task = this.tasks.find((item) => item.alert_id === String(values[0]));
      return { rows: task ? [{ ...task }] : [], rowCount: task ? 1 : 0 };
    }

    if (query.startsWith('SELECT * FROM ims_maintenance_tasks WHERE id = $1')) {
      const task = this.tasks.find((item) => item.id === String(values[0]));
      return { rows: task ? [{ ...task }] : [], rowCount: task ? 1 : 0 };
    }

    if (query.startsWith('UPDATE ims_maintenance_tasks') && query.includes('SET status = $2')) {
      const [id, status, notes] = values;
      const task = this.tasks.find((item) => item.id === String(id));
      if (task) {
        task.status = status;
        task.resolution_notes = notes ?? task.resolution_notes;
        if (status === 'COMPLETED') task.completed_at ||= new Date().toISOString();
      }
      return { rows: task ? [{ ...task }] : [], rowCount: task ? 1 : 0 };
    }

    if (query.startsWith('SELECT t.*, a.risk_level')) {
      let tasks = this.tasks;
      const statusListMatch = query.includes('t.status = ANY');
      const statusMatch = query.includes('t.status = $');
      if (statusListMatch) tasks = tasks.filter((task) => values.find((value) => Array.isArray(value))?.includes(task.status));
      else if (statusMatch) tasks = tasks.filter((task) => task.status === values.find((value) => typeof value === 'string'));
      if (query.includes('t.machine = $')) tasks = tasks.filter((task) => task.machine === values.at(-1));
      return { rows: tasks.map((task) => ({ ...task })), rowCount: tasks.length };
    }

    throw new Error(`Unexpected test query: ${query}`);
  }
}

const observations = [
  { dataset: 'bearing-A', timestamp: '2004-01-01 10:00:00', riskScore: 92, riskLevel: 'CRITICAL', healthIndex: 8, anomalyScore: -0.2, recommendedAction: 'Investigate immediately' },
  { dataset: 'bearing-A', timestamp: '2004-01-02 10:00:00', riskScore: 78, riskLevel: 'HIGH', healthIndex: 22, anomalyScore: -0.1, recommendedAction: 'Inspect bearing' },
  { dataset: 'bearing-B', timestamp: '2004-01-03 10:00:00', riskScore: 88, riskLevel: 'CRITICAL', healthIndex: 12, anomalyScore: -0.3, recommendedAction: 'Plan immediate service' },
  { dataset: 'bearing-C', timestamp: '2004-01-04 10:00:00', riskScore: 44, riskLevel: 'MEDIUM', healthIndex: 56, anomalyScore: -0.04, recommendedAction: 'Monitor condition' }
];

let server;
let baseUrl;
let db;

before(async () => {
  db = new FakeWorkflowDatabase();
  const app = express();
  app.use(express.json());
  app.use('/api', createImsWorkflowRouter({ db, loadRiskRows: async () => observations }));
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

async function request(path, options) {
  const response = await fetch(`${baseUrl}${path}`, options);
  return { status: response.status, body: await response.json() };
}

function json(method, body = {}) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

test('active alert API materializes only current HIGH and CRITICAL observations without duplicates', async () => {
  const first = await request('/api/alerts/active');
  assert.equal(first.status, 200);
  assert.equal(first.body.alerts.length, 2);
  const high = first.body.alerts.find((alert) => alert.dataset === 'bearing-A');
  assert.equal(high.riskLevel, 'HIGH');
  assert.equal(high.riskScore, 78);
  assert.equal(high.healthIndex, 22);
  assert.equal(high.anomalyScore, -0.1);
  assert.equal(high.recommendedAction, 'Inspect bearing');
  assert.equal(high.status, 'OPEN');

  const second = await request('/api/alerts');
  assert.equal(second.body.alerts.length, 2);
  assert.equal(db.alerts.length, 2);
});

test('alert detail, acknowledgement, task creation, completion and resolution form one workflow', async () => {
  const detail = await request('/api/alerts/1');
  assert.equal(detail.status, 200);
  assert.equal(detail.body.alert.dataset, 'bearing-A');

  const acknowledged = await request('/api/alerts/1/acknowledge', json('PATCH'));
  assert.equal(acknowledged.status, 200);
  assert.equal(acknowledged.body.alert.status, 'ACKNOWLEDGED');

  const created = await request('/api/maintenance/tasks', json('POST', { alertId: '1' }));
  assert.equal(created.status, 201);
  assert.equal(created.body.task.machine, 'bearing-A');
  assert.equal(created.body.task.priority, 'HIGH');
  assert.match(created.body.task.issue, /HIGH predictive-maintenance risk/);
  assert.equal(created.body.task.recommendedAction, 'Inspect bearing');

  const duplicate = await request('/api/maintenance/tasks', json('POST', { alertId: '1' }));
  assert.equal(duplicate.status, 200);
  assert.equal(db.tasks.length, 1);

  const started = await request('/api/maintenance/tasks/1', json('PATCH', { status: 'IN_PROGRESS' }));
  assert.equal(started.body.task.status, 'IN_PROGRESS');
  const completed = await request('/api/maintenance/tasks/1', json('PATCH', { status: 'COMPLETED', resolutionNotes: 'Bearing replaced and tested.' }));
  assert.equal(completed.body.task.status, 'COMPLETED');
  assert.equal(completed.body.task.resolutionNotes, 'Bearing replaced and tested.');

  const resolved = await request('/api/alerts/1');
  assert.equal(resolved.body.alert.status, 'RESOLVED');
  assert.equal(resolved.body.alert.maintenanceTaskStatus, 'COMPLETED');
  const active = await request('/api/alerts/active');
  assert.equal(active.body.alerts.length, 1);
});

test('direct alert resolution and invalid API requests return the expected states', async () => {
  const resolved = await request('/api/alerts/2/resolve', json('PATCH', { resolutionNotes: 'Signal reviewed.' }));
  assert.equal(resolved.status, 200);
  assert.equal(resolved.body.alert.status, 'RESOLVED');
  assert.equal(resolved.body.alert.resolutionNotes, 'Signal reviewed.');

  assert.equal((await request('/api/alerts?status=INVALID')).status, 400);
  assert.equal((await request('/api/alerts/not-an-id')).status, 400);
  assert.equal((await request('/api/alerts/999')).status, 404);
  assert.equal((await request('/api/maintenance/tasks', json('POST', { alertId: '999' }))).status, 404);
  assert.equal((await request('/api/maintenance/tasks/1', json('PATCH', { status: 'OPEN' }))).status, 409);
});
