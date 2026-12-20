import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateMultiSensorRisk, normalizeTelemetryInput, validateSensorThresholds } from './multiSensorRiskService.js';

const baseInput = {
  machineId: 'SIM-IMS-001',
  source: 'simulator',
  simulation: true,
  timestamp: '2026-10-04T10:00:00.000Z',
  vibration: { x: 0.1, y: 0.2, z: 0.3 },
  temperature: { value: 42, unit: 'C' },
  current: { value: 2.5, unit: 'A' },
  voltage: { value: 24, unit: 'V' },
  rpm: { value: 1450, unit: 'RPM' }
};

const thresholds = {
  vibration: { warning: 1, critical: 2 },
  temperature: { warning: 60, critical: 80 },
  current: { baseline: 10, warningRatio: 1.3, criticalRatio: 1.8 },
  rpm: { min: 1000, max: 2000, warningMin: 1200, warningMax: 1800 }
};

test('normalizes machine identity, timestamp, and the four physical sensor readings', () => {
  const normalized = normalizeTelemetryInput(baseInput);
  assert.equal(normalized.error, undefined);
  assert.equal(normalized.value.machineId, 'SIM-IMS-001');
  assert.equal(normalized.value.vibration.rms, Math.sqrt((0.1 ** 2 + 0.2 ** 2 + 0.3 ** 2) / 3));
  assert.equal(normalized.value.voltage, 24);
});

test('rejects missing temperature and invalid sensor values or machine identifiers', () => {
  const cases = [
    [{ ...baseInput, temperature: undefined }, 'temperature.value'],
    [{ ...baseInput, temperature: { value: 1600, unit: 'C' } }, 'temperature.value'],
    [{ ...baseInput, current: { value: -1, unit: 'A' } }, 'current.value'],
    [{ ...baseInput, rpm: { value: -1, unit: 'RPM' } }, 'rpm.value'],
    [{ ...baseInput, machineId: 'bad id' }, 'machineId'],
    [{ ...baseInput, vibration: { x: 0, y: 0, z: Number.NaN } }, 'vibration axes']
  ];
  for (const [input, expected] of cases) assert.match(normalizeTelemetryInput(input).error, new RegExp(expected));
});

test('uses the actual IMS inference output for vibration-only risk', () => {
  const inference = {
    is_anomaly: true,
    anomaly_score: -0.21,
    risk_score: 84,
    risk_level: 'CRITICAL',
    recommended_action: 'Inspect the observed IMS vibration anomaly.'
  };
  const risk = calculateMultiSensorRisk(normalizeTelemetryInput(baseInput).value, {}, inference);
  assert.equal(risk.riskScore, 84);
  assert.equal(risk.healthIndex, 16);
  assert.equal(risk.riskLevel, 'CRITICAL');
  assert.equal(risk.components.vibration.anomalyScore, -0.21);
  assert.equal(risk.components.temperature.status, 'UNCONFIGURED');
});

test('evaluates configured high temperature and current conditions', () => {
  const input = normalizeTelemetryInput({
    ...baseInput,
    temperature: { value: 90, unit: 'C' },
    current: { value: 19, unit: 'A' }
  }).value;
  const risk = calculateMultiSensorRisk(input, thresholds);
  assert.equal(risk.components.temperature.status, 'CRITICAL');
  assert.equal(risk.components.current.status, 'CRITICAL');
  assert.equal(risk.riskLevel, 'CRITICAL');
  assert.match(risk.recommendedAction, /cooling/i);
  assert.match(risk.recommendedAction, /electrical/i);
});

test('reports normal, warning, and critical states from configured temperature and current limits', () => {
  const base = normalizeTelemetryInput(baseInput).value;
  const normal = calculateMultiSensorRisk(base, thresholds);
  const warning = calculateMultiSensorRisk({ ...base, temperature: 70, current: 14 }, thresholds);
  const critical = calculateMultiSensorRisk({ ...base, temperature: 90, current: 19 }, thresholds);
  assert.equal(normal.components.temperature.status, 'NORMAL');
  assert.equal(normal.components.current.status, 'NORMAL');
  assert.equal(warning.components.temperature.status, 'WARNING');
  assert.equal(warning.components.current.status, 'WARNING');
  assert.equal(critical.components.temperature.status, 'CRITICAL');
  assert.equal(critical.components.current.status, 'CRITICAL');
});

test('detects low, high, and stopped motor speed from configured RPM bands', () => {
  const low = calculateMultiSensorRisk({ ...normalizeTelemetryInput(baseInput).value, rpm: 900 }, thresholds);
  const high = calculateMultiSensorRisk({ ...normalizeTelemetryInput(baseInput).value, rpm: 2200 }, thresholds);
  const stopped = calculateMultiSensorRisk({ ...normalizeTelemetryInput(baseInput).value, rpm: 0 }, thresholds);
  const warning = calculateMultiSensorRisk({ ...normalizeTelemetryInput(baseInput).value, rpm: 1900 }, thresholds);
  assert.equal(low.components.rpm.status, 'CRITICAL');
  assert.equal(high.components.rpm.status, 'CRITICAL');
  assert.equal(stopped.components.rpm.status, 'CRITICAL');
  assert.match(stopped.components.rpm.reason, /stall/i);
  assert.equal(warning.components.rpm.status, 'WARNING');
});

test('caps combined component risk at 100 while retaining the IMS vibration component', () => {
  const input = normalizeTelemetryInput({
    ...baseInput,
    temperature: { value: 90, unit: 'C' },
    current: { value: 19, unit: 'A' },
    rpm: { value: 0, unit: 'RPM' }
  }).value;
  const risk = calculateMultiSensorRisk(input, thresholds, {
    is_anomaly: false,
    anomaly_score: 0.04,
    risk_score: 12,
    risk_level: 'LOW',
    recommended_action: 'Continue normal monitoring'
  });
  assert.equal(risk.riskScore, 100);
  assert.equal(risk.healthIndex, 0);
  assert.equal(risk.riskLevel, 'CRITICAL');
  assert.equal(risk.components.vibration.riskScore, 12);
});

test('combined component risks rise above either individual contribution', () => {
  const input = normalizeTelemetryInput({
    ...baseInput,
    temperature: { value: 70, unit: 'C' },
    current: { value: 14, unit: 'A' }
  }).value;
  const risk = calculateMultiSensorRisk(input, thresholds);
  assert.equal(risk.components.temperature.status, 'WARNING');
  assert.equal(risk.components.current.status, 'WARNING');
  assert.ok(risk.riskScore > Math.max(risk.components.temperature.riskScore, risk.components.current.riskScore));
});

test('requires internally consistent, explicitly configured sensor thresholds', () => {
  assert.equal(validateSensorThresholds(thresholds).error, undefined);
  assert.match(validateSensorThresholds({ temperature: { warning: 90, critical: 80 } }).error, /critical must be greater/);
  assert.match(validateSensorThresholds({ rpm: { min: 1500, max: 1000 } }).error, /max greater than min/);
  const unavailable = calculateMultiSensorRisk(normalizeTelemetryInput(baseInput).value);
  assert.equal(unavailable.riskLevel, 'UNCONFIGURED');
  assert.equal(unavailable.riskScore, null);
});
