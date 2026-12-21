import express from 'express';
import { getRiskRows } from '../services/imsRiskService.js';
import {
  ACTIVE_ALERT_STATUSES,
  ACTIVE_TASK_STATUSES,
  ALERT_STATUSES,
  TASK_STATUSES,
  acknowledgeAlert,
  createTaskFromAlert,
  resolveAlert,
  syncLatestRiskAlerts,
  updateMaintenanceTask
} from '../services/imsWorkflowService.js';

function isId(value) {
  return typeof value === 'string' && /^[1-9]\d*$/.test(value);
}

function mapAlert(row) {
  return {
    id: row.id,
    dataset: row.dataset,
    timestamp: row.observed_at ?? row.observation_timestamp,
    riskScore: Number(row.risk_score),
    riskLevel: row.risk_level,
    healthIndex: Number(row.health_index),
    anomalyScore: row.anomaly_score === null || row.anomaly_score === undefined ? null : Number(row.anomaly_score),
    recommendedAction: row.recommended_action,
    status: row.status,
    createdAt: row.created_at,
    acknowledgedAt: row.acknowledged_at,
    resolvedAt: row.resolved_at,
    resolutionNotes: row.resolution_notes,
    maintenanceTaskId: row.maintenance_task_id ?? null,
    maintenanceTaskStatus: row.maintenance_task_status ?? null,
    source: row.source ?? null,
    machineId: row.machine_id ?? null,
    components: row.components ?? null
  };
}

function mapTask(row) {
  return {
    id: row.id,
    alertId: row.alert_id,
    machine: row.machine,
    issue: row.issue,
    recommendedAction: row.recommended_action,
    priority: row.priority,
    createdAt: row.created_at,
    status: row.status,
    resolutionNotes: row.resolution_notes,
    completedAt: row.completed_at
  };
}

function alertSelect() {
  return `SELECT a.*, t.id AS maintenance_task_id, t.status AS maintenance_task_status
          FROM ims_alerts a
          LEFT JOIN ims_maintenance_tasks t ON t.alert_id = a.id`;
}

function taskSelect() {
  return `SELECT t.*, a.risk_level, a.risk_score, a.observation_timestamp
          FROM ims_maintenance_tasks t
          JOIN ims_alerts a ON a.id = t.alert_id`;
}

function errorResponse(error, res) {
  if (error.code === 'IMS_RISK_DATA_MISSING' || error.code === 'IMS_RISK_DATA_READ_ERROR') {
    return res.status(503).json({ error: 'IMS risk data unavailable' });
  }
  if (error.code === 'IMS_RISK_DATA_INVALID') {
    return res.status(500).json({ error: 'IMS risk data invalid' });
  }
  console.error('IMS alert and maintenance workflow failed:', error.message);
  return res.status(500).json({ error: 'Workflow storage unavailable' });
}

export function createImsWorkflowRouter({ db, loadRiskRows = getRiskRows }) {
  const router = express.Router();

  async function syncAlerts() {
    const rows = await loadRiskRows();
    await syncLatestRiskAlerts(db, rows);
  }

  router.get('/alerts/active', async (req, res) => {
    try {
      if (process.env.NODE_ENV !== 'production') await syncAlerts();
      const { rows } = await db.query(
        `${alertSelect()} WHERE a.status = ANY($1::text[])
         ORDER BY a.observation_timestamp DESC, a.id DESC`,
        [ACTIVE_ALERT_STATUSES]
      );
      res.json({ status: 'OK', alerts: rows.map(mapAlert) });
    } catch (error) {
      errorResponse(error, res);
    }
  });

  router.get('/alerts', async (req, res) => {
    if (req.query.status !== undefined && !ALERT_STATUSES.includes(req.query.status)) {
      return res.status(400).json({ error: 'Invalid alert status' });
    }
    try {
      if (process.env.NODE_ENV !== 'production') await syncAlerts();
      const statusFilter = req.query.status ? 'WHERE a.status = $1' : '';
      const values = req.query.status ? [req.query.status] : [];
      const { rows } = await db.query(
        `${alertSelect()} ${statusFilter}
         ORDER BY a.observation_timestamp DESC, a.id DESC`, values
      );
      res.json({ status: 'OK', alerts: rows.map(mapAlert) });
    } catch (error) {
      errorResponse(error, res);
    }
  });

  router.get('/alerts/:id', async (req, res) => {
    if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid alert id' });
    try {
      const { rows } = await db.query(`${alertSelect()} WHERE a.id = $1`, [req.params.id]);
      if (!rows[0]) return res.status(404).json({ error: 'Alert not found' });
      res.json({ status: 'OK', alert: mapAlert(rows[0]) });
    } catch (error) {
      errorResponse(error, res);
    }
  });

  router.patch('/alerts/:id/acknowledge', async (req, res) => {
    if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid alert id' });
    try {
      const result = await acknowledgeAlert(db, req.params.id);
      if (!result.alert) return res.status(404).json({ error: 'Alert not found' });
      if (result.conflict) return res.status(409).json({ error: 'Resolved alerts cannot be acknowledged' });
      res.json({ status: 'OK', alert: mapAlert(result.alert) });
    } catch (error) {
      errorResponse(error, res);
    }
  });

  router.patch('/alerts/:id/resolve', async (req, res) => {
    if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid alert id' });
    const resolutionNotes = req.body?.resolutionNotes ?? req.body?.resolution_notes ?? null;
    if (resolutionNotes !== null && (typeof resolutionNotes !== 'string' || resolutionNotes.length > 2000)) {
      return res.status(400).json({ error: 'resolutionNotes must be text of at most 2000 characters' });
    }
    try {
      const alert = await resolveAlert(db, req.params.id, resolutionNotes?.trim() || null);
      if (!alert) return res.status(404).json({ error: 'Alert not found' });
      res.json({ status: 'OK', alert: mapAlert(alert) });
    } catch (error) {
      errorResponse(error, res);
    }
  });

  router.get('/maintenance/tasks', async (req, res) => {
    if (req.query.status !== undefined && !TASK_STATUSES.includes(req.query.status)) {
      return res.status(400).json({ error: 'Invalid maintenance task status' });
    }
    const filters = [];
    const values = [];
    if (req.query.status !== undefined) {
      values.push(req.query.status);
      filters.push(`t.status = $${values.length}`);
    }
    if (req.query.active === 'true') {
      values.push(ACTIVE_TASK_STATUSES);
      filters.push(`t.status = ANY($${values.length}::text[])`);
    }
    if (req.query.machine !== undefined) {
      values.push(req.query.machine);
      filters.push(`t.machine = $${values.length}`);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    try {
      const { rows } = await db.query(
        `${taskSelect()} ${where} ORDER BY t.created_at DESC, t.id DESC`, values
      );
      res.json({ status: 'OK', tasks: rows.map(mapTask) });
    } catch (error) {
      errorResponse(error, res);
    }
  });

  router.post('/maintenance/tasks', async (req, res) => {
    const alertId = req.body?.alertId ?? req.body?.alert_id;
    if (!isId(String(alertId ?? ''))) return res.status(400).json({ error: 'alertId is required' });
    try {
      const result = await createTaskFromAlert(db, String(alertId));
      if (result.missingAlert) return res.status(404).json({ error: 'Alert not found' });
      if (result.resolvedAlert) return res.status(409).json({ error: 'Resolved alerts cannot have a new task' });
      res.status(result.created ? 201 : 200).json({ status: 'OK', created: result.created, task: mapTask(result.task) });
    } catch (error) {
      errorResponse(error, res);
    }
  });

  router.patch('/maintenance/tasks/:id', async (req, res) => {
    if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid maintenance task id' });
    const { status } = req.body || {};
    const resolutionNotes = req.body?.resolutionNotes ?? req.body?.resolution_notes ?? null;
    if (!TASK_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid maintenance task status' });
    if (resolutionNotes !== null && (typeof resolutionNotes !== 'string' || resolutionNotes.length > 2000)) {
      return res.status(400).json({ error: 'resolutionNotes must be text of at most 2000 characters' });
    }
    try {
      const result = await updateMaintenanceTask(db, req.params.id, status, resolutionNotes?.trim() || null);
      if (!result.task) return res.status(404).json({ error: 'Maintenance task not found' });
      if (result.conflict) return res.status(409).json({ error: 'Invalid maintenance task status transition' });
      res.json({ status: 'OK', task: mapTask(result.task) });
    } catch (error) {
      if (error.code === 'INVALID_TASK_TRANSITION') {
        return res.status(409).json({ error: error.message });
      }
      errorResponse(error, res);
    }
  });

  return router;
}
