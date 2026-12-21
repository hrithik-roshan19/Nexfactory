import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWorkOrderDescription,
  evaluateMaintenanceRequirement,
  validateStatusTransition
} from './maintenanceService.js';

test('healthy predictions do not require maintenance', () => {
  assert.equal(evaluateMaintenanceRequirement({ riskScore: 20 }).required, false);
});

test('watch thresholds produce medium or high priority deterministically', () => {
  assert.equal(evaluateMaintenanceRequirement({ riskScore: 35 }).priority, 'MEDIUM');
  assert.equal(evaluateMaintenanceRequirement({ riskScore: 50 }).priority, 'HIGH');
});

test('critical threshold produces a critical work order requirement', () => {
  assert.deepEqual(evaluateMaintenanceRequirement({ riskScore: 75 }), { required: true, priority: 'CRITICAL', riskScore: 75 });
});

test('allowed lifecycle transitions pass and completed reopening fails', () => {
  assert.equal(validateStatusTransition('OPEN', 'SCHEDULED').valid, true);
  assert.equal(validateStatusTransition('SCHEDULED', 'IN_PROGRESS').valid, true);
  assert.equal(validateStatusTransition('IN_PROGRESS', 'COMPLETED').valid, true);
  assert.equal(validateStatusTransition('COMPLETED', 'IN_PROGRESS').valid, false);
});

test('work order description contains explainable prediction values', () => {
  const description = buildWorkOrderDescription({
    deviceUuid: 'CM-03', healthScore: 23, riskScore: 77, rulDays: 10.4,
    failureProbability: 73, primaryReason: 'Vibration elevated.', recommendation: 'Inspect bearing.'
  });
  assert.match(description, /CM-03/);
  assert.match(description, /10\.4 days/);
  assert.match(description, /Inspect bearing/);
});