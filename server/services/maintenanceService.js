const ACTIVE_STATUSES = ['OPEN', 'SCHEDULED', 'IN_PROGRESS'];
const HISTORY_STATUSES = ['COMPLETED', 'CANCELLED'];
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const STATUSES = ['OPEN', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
const STATUS_TRANSITIONS = {
  OPEN: ['SCHEDULED', 'IN_PROGRESS', 'CANCELLED'],
  SCHEDULED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: []
};

function finiteNumber(value) {
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

export function evaluateMaintenanceRequirement(prediction) {
  const riskScore = finiteNumber(prediction.riskScore ?? prediction.risk_score);
  if (riskScore === null || riskScore < 35) {
    return { required: false, priority: null, riskScore };
  }

  const priority = riskScore >= 75 ? 'CRITICAL' : riskScore >= 50 ? 'HIGH' : 'MEDIUM';
  return { required: true, priority, riskScore };
}

export function validateStatusTransition(currentStatus, nextStatus) {
  if (!STATUSES.includes(nextStatus)) {
    return { valid: false, error: `Invalid maintenance status: ${nextStatus}` };
  }
  if (currentStatus === nextStatus) {
    return { valid: true };
  }
  if (!STATUS_TRANSITIONS[currentStatus]?.includes(nextStatus)) {
    return { valid: false, error: `Invalid transition: ${currentStatus} -> ${nextStatus}` };
  }
  return { valid: true };
}

export function buildWorkOrderDescription({ deviceUuid, healthScore, riskScore, rulDays, failureProbability, primaryReason, recommendation }) {
  return [
    `Machine ${deviceUuid} has entered ${riskScore >= 75 ? 'Critical' : riskScore >= 50 ? 'High' : 'Watch'} risk.`,
    `Health: ${healthScore}`,
    `Risk: ${riskScore}`,
    `Estimated RUL: ${rulDays} days`,
    `Failure probability: ${failureProbability}%`,
    '',
    'Reason:',
    primaryReason || 'No reason provided.',
    '',
    'Recommendation:',
    recommendation || 'Review recent telemetry and schedule an inspection.'
  ].join('\n');
}

export async function findOpenWorkOrder(db, deviceUuid) {
  const { rows } = await db.query(
    `SELECT * FROM maintenance_work_orders
     WHERE device_uuid = $1 AND status = ANY($2::text[])
     ORDER BY created_at DESC LIMIT 1`,
    [deviceUuid, ACTIVE_STATUSES]
  );
  return rows[0] || null;
}

export async function createMaintenanceWorkOrder(db, input) {
  const evaluation = evaluateMaintenanceRequirement(input);
  if (!evaluation.required) {
    return { required: false, created: false, workOrder: null, evaluation };
  }

  const existing = await findOpenWorkOrder(db, input.deviceUuid);
  if (existing) {
    return { required: true, created: false, workOrder: existing, evaluation };
  }

  const description = buildWorkOrderDescription({
    deviceUuid: input.deviceUuid,
    healthScore: input.healthScore,
    riskScore: evaluation.riskScore,
    rulDays: input.rulDays,
    failureProbability: input.failureProbability,
    primaryReason: input.primaryReason,
    recommendation: input.recommendation
  });
  const { rows } = await db.query(
    `INSERT INTO maintenance_work_orders
      (device_uuid, prediction_id, title, description, priority, status, recommended_action,
       estimated_downtime_hours, estimated_cost_rupees, assigned_to)
     VALUES ($1, $2, $3, $4, $5, 'OPEN', $6, $7, $8, $9)
     RETURNING *`,
    [input.deviceUuid, input.predictionId || null,
      input.title || `Predictive maintenance alert — ${input.deviceUuid}`,
      input.description || description, evaluation.priority,
      input.recommendation || null, input.estimatedDowntimeHours ?? null,
      input.estimatedCostRupees ?? null, input.assignedTo || null]
  );
  return { required: true, created: true, workOrder: rows[0], evaluation };
}

export async function createManualMaintenanceWorkOrder(db, input) {
  const existing = await findOpenWorkOrder(db, input.deviceUuid);
  if (existing) {
    return { created: false, workOrder: existing };
  }
  if (!isValidPriority(input.priority)) {
    const error = new Error(`Invalid maintenance priority: ${input.priority}`);
    error.code = 'INVALID_PRIORITY';
    throw error;
  }

  const { rows } = await db.query(
    `INSERT INTO maintenance_work_orders
      (device_uuid, prediction_id, title, description, priority, status, recommended_action,
       estimated_downtime_hours, estimated_cost_rupees, scheduled_at, assigned_to)
     VALUES ($1, $2, $3, $4, $5, 'OPEN', $6, $7, $8, $9, $10)
     RETURNING *`,
    [input.deviceUuid, input.predictionId || null,
      input.title || `Maintenance work order — ${input.deviceUuid}`,
      input.description || `Manual maintenance work order for ${input.deviceUuid}.`,
      input.priority, input.recommendedAction || null,
      input.estimatedDowntimeHours ?? null, input.estimatedCostRupees ?? null,
      input.scheduledAt || null, input.assignedTo || null]
  );
  return { created: true, workOrder: rows[0] };
}

export async function updateMaintenanceWorkOrder(db, id, changes) {
  const existingResult = await db.query('SELECT * FROM maintenance_work_orders WHERE id = $1', [id]);
  const existing = existingResult.rows[0];
  if (!existing) return null;

  const nextStatus = changes.status || existing.status;
  const transition = validateStatusTransition(existing.status, nextStatus);
  if (!transition.valid) {
    const error = new Error(transition.error);
    error.code = 'INVALID_STATUS_TRANSITION';
    throw error;
  }

  const fields = [];
  const values = [];
  const add = (field, value) => {
    fields.push(`${field} = $${values.length + 1}`);
    values.push(value);
  };
  if (changes.status) add('status', nextStatus);
  if (changes.scheduled_at !== undefined) add('scheduled_at', changes.scheduled_at || null);
  if (changes.assigned_to !== undefined) add('assigned_to', changes.assigned_to || null);
  if (changes.completed_notes !== undefined) add('completed_notes', changes.completed_notes || null);
  if (changes.started_at !== undefined) add('started_at', changes.started_at || null);
  if (changes.completed_at !== undefined) add('completed_at', changes.completed_at || null);
  if (nextStatus === 'SCHEDULED' && !existing.scheduled_at && changes.scheduled_at === undefined) add('scheduled_at', new Date());
  if (nextStatus === 'IN_PROGRESS' && !existing.started_at && changes.started_at === undefined) add('started_at', new Date());
  if (nextStatus === 'COMPLETED' && !existing.completed_at && changes.completed_at === undefined) add('completed_at', new Date());
  if (fields.length === 0) return existing;

  values.push(id);
  const { rows } = await db.query(
    `UPDATE maintenance_work_orders SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING *`,
    values
  );
  return rows[0];
}

export function isValidPriority(priority) {
  return PRIORITIES.includes(priority);
}

export function isValidStatus(status) {
  return STATUSES.includes(status);
}

export { ACTIVE_STATUSES, HISTORY_STATUSES, PRIORITIES, STATUSES };