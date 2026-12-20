import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateHistoricalRul } from './rulEngine.js';

function history(healthValues, days = 1) {
  return healthValues.map((health, index) => ({
    health_score: health,
    risk_score: 100 - health,
    created_at: new Date(Date.UTC(2026, 0, 1 + index * days)).toISOString()
  }));
}

test('stable machine keeps a long bounded RUL', () => {
  const result = calculateHistoricalRul({ history: history([98, 98, 97, 98, 97]), currentHealth: 97, currentRiskScore: 3 });
  assert.equal(result.trend, 'stable');
  assert.ok(result.rulDays >= 100);
  assert.ok(result.rulDays <= 365);
  assert.ok(Number.isFinite(result.rulDays));
});

test('slow degradation has a positive rate and lower RUL than stable history', () => {
  const stable = calculateHistoricalRul({ history: history([98, 98, 97, 98, 97]), currentHealth: 97, currentRiskScore: 3 });
  const result = calculateHistoricalRul({ history: history([95, 92, 89, 86, 83]), currentHealth: 83, currentRiskScore: 17 });
  assert.ok(result.degradationRate > 0);
  assert.ok(result.rulDays < stable.rulDays);
});

test('fast degradation has a higher rate and significantly lower RUL', () => {
  const slow = calculateHistoricalRul({ history: history([95, 92, 89, 86, 83]), currentHealth: 83, currentRiskScore: 17 });
  const result = calculateHistoricalRul({ history: history([95, 85, 70, 50, 30]), currentHealth: 30, currentRiskScore: 70 });
  assert.ok(result.degradationRate > slow.degradationRate);
  assert.ok(result.rulDays < slow.rulDays);
  assert.equal(result.trend, 'rapidly_degrading');
});

test('insufficient history returns a conservative low-confidence estimate', () => {
  const result = calculateHistoricalRul({ history: history([90, 80, 70]), currentHealth: 70, currentRiskScore: 30 });
  assert.equal(result.rulConfidence, 'LOW');
  assert.equal(result.rulMethod, 'historical_health_trend_insufficient_data');
  assert.ok(result.rulDays >= 0.5 && result.rulDays <= 365);
});

test('same timestamps do not divide by zero', () => {
  const observations = history([95, 90, 85, 80, 75]).map((observation) => ({ ...observation, created_at: history([1])[0].created_at }));
  const result = calculateHistoricalRul({ history: observations, currentHealth: 75, currentRiskScore: 25 });
  assert.equal(result.rulConfidence, 'LOW');
  assert.ok(Number.isFinite(result.rulDays));
});

test('invalid values cannot produce NaN, Infinity, or negative RUL', () => {
  const result = calculateHistoricalRul({
    history: [{ health_score: 'invalid', created_at: 'bad' }, ...history([-50, 0, 20, 40, 60])],
    currentHealth: -10,
    currentRiskScore: 120
  });
  assert.ok(Number.isFinite(result.rulDays));
  assert.ok(result.rulDays >= 0.5);
});

test('dense sub-day history does not report false per-day degradation', () => {
  const start = Date.UTC(2026, 0, 1);
  const observations = [98, 80, 97, 82, 96].map((health, index) => ({
    health_score: health,
    risk_score: 100 - health,
    created_at: new Date(start + index * 864000).toISOString()
  }));
  const result = calculateHistoricalRul({ history: observations, currentHealth: 96, currentRiskScore: 4 });
  assert.equal(result.rulConfidence, 'LOW');
  assert.equal(result.degradationRate, 0);
  assert.equal(result.rulMethod, 'historical_health_trend_insufficient_time_span');
  assert.ok(result.rulDays > 100);
});