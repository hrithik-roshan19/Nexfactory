import express from 'express';
import { calculateHistoricalRul } from '../services/rulEngine.js';
import { validateStatusTransition } from '../services/maintenanceService.js';

const scenarios = ['normal', 'bearing', 'vibration', 'thermal', 'current', 'rpm', 'combined'];
const machines = ['DEMO-01', 'DEMO-02'];
const limits = { vibration_rms: [0, 100], temperature_celsius: [-50, 250], current_amps: [0, 500], rpm: [1, 20000] };
const mode = 'cloud_demo';

export function validReading(data) {
  return Object.entries(limits).every(([key, [low, high]]) =>
    Number.isFinite(data?.[key]) && data[key] >= low && data[key] <= high);
}

export function estimate(rows) {
  const latest = rows.at(-1);
  if (!latest) return null;
  const result = calculateHistoricalRul({
    currentHealth: 100 - latest.risk, currentRiskScore: latest.risk,
    history: rows.map(r => ({ health_score: 100 - r.risk, risk_score: r.risk, timestamp: r.recorded_at }))
  });
  return result.rulMethod === 'historical_health_trend' && result.degradationRate > .05 &&
    result.rSquared >= .6 ? result.rulDays : null;
}

async function transaction(db, operation) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function save(client, machine, scenario, sensors, prediction) {
  const { risk, anomaly_score, recommendation, model_version } = prediction;
  const { rows: [reading] } = await client.query(
    `INSERT INTO nex_demo_readings (machine,scenario,sensors,version,anomaly,risk,recommendation)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [machine, scenario, sensors, model_version, anomaly_score, risk, recommendation]);
  if (risk >= 35) {
    // Preserve a critical incident until maintenance is completed.
    await client.query(
      `INSERT INTO nex_demo_alerts (machine,reading_id,severity) VALUES ($1,$2,$3)
       ON CONFLICT (machine) WHERE resolved_at IS NULL DO UPDATE
       SET severity=EXCLUDED.severity, reading_id=EXCLUDED.reading_id
       WHERE nex_demo_alerts.severity='Warning' AND EXCLUDED.severity='Critical'`,
      [machine, reading.id, risk >= 75 ? 'Critical' : 'Warning']);
  }
  return reading;
}

export function demoRouter(db, predict, mlReady) {
  const router = express.Router();
  async function database() {
    return db.query('SELECT 1 FROM nex_demo_readings,nex_demo_alerts,nex_demo_tasks,nex_demo_orders LIMIT 0')
      .then(() => true).catch(() => false);
  }
  router.get('/ready', async (_, res) => {
    const [connected, inference] = await Promise.all([database(), mlReady().catch(() => false)]);
    const ready = connected && inference;
    res.status(ready ? 200 : 503).json({ mode, ready, database: connected, inference, ims: false });
  });
  router.get('/api/health', async (_, res) => {
    const ok = await database();
    res.status(ok ? 200 : 503).json({ mode, database: ok ? 'connected' : 'disconnected' });
  });
  router.get('/api/demo', async (_, res) => {
    const histories = await Promise.all(machines.map(async machine => {
      const { rows } = await db.query(
        'SELECT * FROM nex_demo_readings WHERE machine=$1 ORDER BY id DESC LIMIT 120', [machine]);
      rows.reverse();
      return { machine, rows, rulEstimateDays: estimate(rows) };
    }));
    const { rows: alerts } = await db.query(
      `SELECT a.*, r.recommendation, t.id AS task, t.action, o.id AS work_order, o.status
       FROM nex_demo_alerts a JOIN nex_demo_readings r ON r.id=a.reading_id
       LEFT JOIN nex_demo_tasks t ON t.alert_id=a.id
       LEFT JOIN nex_demo_orders o ON o.task_id=t.id AND o.status <> 'CANCELLED'
       ORDER BY (a.resolved_at IS NULL) DESC,a.id DESC LIMIT 40`);
    res.json({ mode, simulation: true, histories, alerts });
  });

  router.post(['/api/demo/simulate', '/api/v1/telemetry/ingest'], async (req, res) => {
    const { device_uuid: machine, scenario, step } = req.body;
    const simulate = req.path.endsWith('/simulate');
    if (!machines.includes(machine) || (simulate
      ? !scenarios.includes(scenario) || !Number.isInteger(step) || step < 0 || step > 1000000
      : req.body.simulation !== true || !validReading(req.body))) {
      return res.status(400).json({ error: 'Invalid synthetic measurement or scenario' });
    }
    const input = simulate ? { scenario, step } : { device_uuid: machine };
    if (!simulate) for (const key of Object.keys(limits)) input[key] = req.body[key];
    let result;
    try {
      result = await predict(input, simulate);
    } catch {
      return res.status(503).json({ error: 'Demo inference unavailable. No measurement saved.' });
    }
    const sensors = simulate ? result.reading : input;
    if (!validReading(sensors) || result.source !== 'synthetic' || result.model_version !== 'motor-demo-v1' ||
        !Number.isInteger(result.risk) || result.risk < 0 || result.risk > 100 ||
        !Number.isFinite(result.anomaly_score) || result.anomaly_score < 0 || result.anomaly_score > 1 ||
        typeof result.recommendation !== 'string') {
      return res.status(503).json({ error: 'Invalid demo inference response' });
    }
    const reading = await transaction(db, client => save(client, machine, simulate ? scenario : 'custom', sensors, result));
    res.status(201).json({ mode, simulation: true, reading });
  });

  router.post('/api/demo/alerts/:id/task', async (req, res) => {
    if (!/^\d{1,18}$/.test(req.params.id)) return res.sendStatus(400);
    const { rows: [task] } = await db.query(
      `INSERT INTO nex_demo_tasks (alert_id,action)
       SELECT a.id,r.recommendation FROM nex_demo_alerts a JOIN nex_demo_readings r ON r.id=a.reading_id
       WHERE a.id=$1 AND resolved_at IS NULL ON CONFLICT DO NOTHING RETURNING *`, [req.params.id]);
    res.status(task ? 201 : 409).json(task || { error: 'Alert unavailable or already assigned' });
  });
  router.post('/api/demo/tasks/:id/order', async (req, res) => {
    if (!/^\d{1,18}$/.test(req.params.id)) return res.sendStatus(400);
    const { rows: [order] } = await db.query(
      `INSERT INTO nex_demo_orders (task_id)
       SELECT t.id FROM nex_demo_tasks t JOIN nex_demo_alerts a ON a.id=t.alert_id
       WHERE t.id=$1 AND a.resolved_at IS NULL ON CONFLICT DO NOTHING RETURNING *`, [req.params.id]);
    res.status(order ? 201 : 409).json(order || { error: 'Task unavailable or already assigned' });
  });
  router.patch('/api/demo/orders/:id', async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;
    if (!/^\d{1,18}$/.test(id) || typeof status !== 'string') return res.sendStatus(400);
    const order = await transaction(db, async client => {
      const { rows: [existing] } = await client.query('SELECT * FROM nex_demo_orders WHERE id=$1 FOR UPDATE', [id]);
      if (!existing || !validateStatusTransition(existing.status, status).valid) return null;
      const { rows: [updated] } = await client.query(
        'UPDATE nex_demo_orders SET status=$1,updated_at=now() WHERE id=$2 RETURNING *', [status, id]);
      if (status === 'COMPLETED') await client.query(
        'UPDATE nex_demo_alerts SET resolved_at=now() WHERE id=(SELECT alert_id FROM nex_demo_tasks WHERE id=$1)',
        [updated.task_id]);
      return updated;
    });
    res.status(order ? 200 : 409).json(order || { error: 'Invalid work order transition' });
  });
  router.use(['/api/ims','/predict/ims'], (_, res) => res.status(503).json({
    mode, error: 'IMS research data is available only in local research mode.'
  }));
  // Do not expose any production or IMS routes from the demo.
  router.use((_, res) => res.status(404).json({ error: 'Unavailable in cloud demonstration mode' }));
  return router;
}
