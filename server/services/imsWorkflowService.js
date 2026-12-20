export const ALERT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'];
export const ACTIVE_ALERT_STATUSES = ['OPEN', 'ACKNOWLEDGED'];
export const TASK_STATUSES = ['OPEN', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
export const ACTIVE_TASK_STATUSES = ['OPEN', 'SCHEDULED', 'IN_PROGRESS'];

const TASK_TRANSITIONS = {
  OPEN: ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  SCHEDULED: ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: []
};

function isFiniteValue(value) {
  return Number.isFinite(Number(value));
}

export function latestRiskObservations(rows) {
  const latestByDataset = new Map();
  for (const row of rows) {
    const current = latestByDataset.get(row.dataset);
    if (!current || String(row.timestamp).localeCompare(String(current.timestamp)) > 0) {
      latestByDataset.set(row.dataset, row);
    }
  }
  return [...latestByDataset.values()];
}

export function isAlertWorthyObservation(row) {
  return ['HIGH', 'CRITICAL'].includes(String(row.riskLevel || '').toUpperCase())
    && typeof row.dataset === 'string'
    && row.dataset.length > 0
    && typeof row.timestamp === 'string'
    && row.timestamp.length > 0
    && isFiniteValue(row.riskScore)
    && isFiniteValue(row.healthIndex)
    && isFiniteValue(row.anomalyScore)
    && typeof row.recommendedAction === 'string'
    && row.recommendedAction.length > 0;
}

export async function syncLatestRiskAlerts(db, rows) {
  const observations = latestRiskObservations(rows).filter(isAlertWorthyObservation);
  const created = [];

  for (const row of observations) {
    const { rows: inserted } = await db.query(
      `INSERT INTO ims_alerts
        (dataset, observation_timestamp, risk_score, risk_level, health_index, anomaly_score, recommended_action)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (dataset, observation_timestamp) DO NOTHING
       RETURNING *`,
      [row.dataset, row.timestamp, Number(row.riskScore), String(row.riskLevel).toUpperCase(),
        Number(row.healthIndex), Number(row.anomalyScore), row.recommendedAction]
    );
    created.push(...inserted);
  }

  return created;
}

export function validateTaskTransition(currentStatus, nextStatus) {
  if (!TASK_STATUSES.includes(nextStatus)) {
    return { valid: false, error: `Invalid maintenance task status: ${nextStatus}` };
  }
  if (currentStatus === nextStatus) return { valid: true };
  if (!TASK_TRANSITIONS[currentStatus]?.includes(nextStatus)) {
    return { valid: false, error: `Invalid transition: ${currentStatus} -> ${nextStatus}` };
  }
  return { valid: true };
}

async function withTransaction(db, operation) {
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

export async function acknowledgeAlert(db, id) {
  return withTransaction(db, async (client) => {
    const { rows } = await client.query('SELECT * FROM ims_alerts WHERE id = $1 FOR UPDATE', [id]);
    const alert = rows[0];
    if (!alert) return { alert: null, conflict: false };
    if (alert.status === 'RESOLVED') return { alert, conflict: true };

    const result = await client.query(
      `UPDATE ims_alerts
       SET status = 'ACKNOWLEDGED', acknowledged_at = COALESCE(acknowledged_at, NOW())
       WHERE id = $1 RETURNING *`,
      [id]
    );
    return { alert: result.rows[0], conflict: false };
  });
}

export async function resolveAlert(db, id, resolutionNotes = null) {
  return withTransaction(db, async (client) => {
    const { rows } = await client.query('SELECT * FROM ims_alerts WHERE id = $1 FOR UPDATE', [id]);
    const alert = rows[0];
    if (!alert) return null;
    if (alert.status !== 'RESOLVED') {
      await client.query(
        `UPDATE ims_alerts
         SET status = 'RESOLVED', resolved_at = NOW(), resolution_notes = $2
         WHERE id = $1`,
        [id, resolutionNotes]
      );
      await client.query(
        `UPDATE ims_maintenance_tasks
         SET status = 'COMPLETED', completed_at = COALESCE(completed_at, NOW()),
             resolution_notes = COALESCE($2, resolution_notes)
         WHERE alert_id = $1 AND status = ANY($3::text[])`,
        [id, resolutionNotes, ACTIVE_TASK_STATUSES]
      );
    }
    const updated = await client.query('SELECT * FROM ims_alerts WHERE id = $1', [id]);
    return updated.rows[0];
  });
}

export async function createTaskFromAlert(db, alertId) {
  return withTransaction(db, async (client) => {
    const { rows: alerts } = await client.query(
      'SELECT * FROM ims_alerts WHERE id = $1 FOR UPDATE', [alertId]
    );
    const alert = alerts[0];
    if (!alert) return { task: null, created: false, missingAlert: true };
    if (alert.status === 'RESOLVED') return { task: null, created: false, resolvedAlert: true };

    const components = typeof alert.components === 'string' ? JSON.parse(alert.components) : (alert.components || {});
    const contributingFactors = Object.entries(components)
      .filter(([, component]) => component?.status && !['NORMAL', 'UNCONFIGURED', 'LOW'].includes(component.status))
      .map(([sensor, component]) => `${sensor}: ${component.status}`);
    const issue = `${alert.risk_level} predictive-maintenance risk (score ${alert.risk_score})${contributingFactors.length ? `; contributing factors: ${contributingFactors.join(', ')}` : ''}`;
    const result = await client.query(
      `INSERT INTO ims_maintenance_tasks
        (alert_id, machine, issue, recommended_action, priority, status)
       VALUES ($1, $2, $3, $4, $5, 'OPEN')
       ON CONFLICT (alert_id) DO NOTHING
       RETURNING *`,
      [alert.id, alert.dataset, issue,
        alert.recommended_action, alert.risk_level]
    );

    let task = result.rows[0];
    const created = Boolean(task);
    if (!task) {
      const existing = await client.query('SELECT * FROM ims_maintenance_tasks WHERE alert_id = $1', [alert.id]);
      task = existing.rows[0];
    }

    if (created && alert.status === 'OPEN') {
      await client.query(
        `UPDATE ims_alerts
         SET status = 'ACKNOWLEDGED', acknowledged_at = COALESCE(acknowledged_at, NOW())
         WHERE id = $1`,
        [alert.id]
      );
    }
    return { task, created, missingAlert: false, resolvedAlert: false };
  });
}

export async function updateMaintenanceTask(db, id, status, resolutionNotes) {
  return withTransaction(db, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM ims_maintenance_tasks WHERE id = $1 FOR UPDATE', [id]
    );
    const task = rows[0];
    if (!task) return { task: null, conflict: false };

    const transition = validateTaskTransition(task.status, status);
    if (!transition.valid) {
      const error = new Error(transition.error);
      error.code = 'INVALID_TASK_TRANSITION';
      throw error;
    }

    const { rows: updatedRows } = await client.query(
      `UPDATE ims_maintenance_tasks
       SET status = $2,
           resolution_notes = COALESCE($3, resolution_notes),
           completed_at = CASE WHEN $2 = 'COMPLETED' THEN COALESCE(completed_at, NOW()) ELSE completed_at END
       WHERE id = $1 RETURNING *`,
      [id, status, resolutionNotes]
    );
    const updated = updatedRows[0];

    if (status === 'COMPLETED') {
      await client.query(
        `UPDATE ims_alerts
         SET status = 'RESOLVED', resolved_at = COALESCE(resolved_at, NOW()),
             resolution_notes = COALESCE($2, resolution_notes)
         WHERE id = $1`,
        [task.alert_id, resolutionNotes]
      );
    }

    return { task: updated, conflict: false };
  });
}
