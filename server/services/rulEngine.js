const CRITICAL_HEALTH_THRESHOLD = 20;
const MIN_RUL_DAYS = 0.5;
const MAX_RUL_DAYS = 365;
const MIN_HISTORY = 5;

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function finiteOr(value, fallback) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function round(value, decimals = 1) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function normalizeHistory(history) {
  const valid = history
    .map((observation) => ({
      health: Number(observation.health_score ?? observation.healthScore),
      risk: Number(observation.risk_score ?? observation.riskScore),
      timestamp: new Date(observation.created_at ?? observation.timestamp),
      vibration: Number(observation.vibration_rms),
      temperature: Number(observation.temperature_celsius),
      current: Number(observation.current_amps),
      rpm: Number(observation.rpm)
    }))
    .filter((observation) => Number.isFinite(observation.health) && !Number.isNaN(observation.timestamp.getTime()))
    .sort((left, right) => left.timestamp - right.timestamp);

  const grouped = [];
  for (const observation of valid) {
    const previous = grouped[grouped.length - 1];
    if (previous && previous.timestamp.getTime() === observation.timestamp.getTime()) {
      previous.health = (previous.health + observation.health) / 2;
      previous.risk = (previous.risk + observation.risk) / 2;
      continue;
    }
    grouped.push(observation);
  }
  return grouped;
}

function fallbackRul(currentHealth, currentRisk) {
  const healthFactor = clamp(currentHealth, 0, 100) / 100;
  const riskFactor = 1 - clamp(currentRisk, 0, 100) / 100;
  return clamp(round(MAX_RUL_DAYS * healthFactor * riskFactor), MIN_RUL_DAYS, MAX_RUL_DAYS);
}

function calculateRegression(history) {
  const firstTimestamp = history[0].timestamp.getTime();
  const x = history.map((observation) => (observation.timestamp.getTime() - firstTimestamp) / 86400000);
  const y = history.map((observation) => observation.health);
  const xMean = x.reduce((sum, value) => sum + value, 0) / x.length;
  const yMean = y.reduce((sum, value) => sum + value, 0) / y.length;
  const denominator = x.reduce((sum, value) => sum + (value - xMean) ** 2, 0);
  const slope = denominator === 0
    ? 0
    : x.reduce((sum, value, index) => sum + (value - xMean) * (y[index] - yMean), 0) / denominator;
  const totalVariance = y.reduce((sum, value) => sum + (value - yMean) ** 2, 0);
  const residualVariance = x.reduce((sum, value, index) => sum + (y[index] - (yMean + slope * (value - xMean))) ** 2, 0);
  const rSquared = totalVariance === 0 ? 1 : clamp(1 - residualVariance / totalVariance, 0, 1);

  return {
    slope,
    rSquared,
    timeSpanDays: x[x.length - 1]
  };
}

export function calculateHistoricalRul({ history = [], currentHealth, currentRiskScore = 50 }) {
  const observations = normalizeHistory(Array.isArray(history) ? history : []);
  const safeCurrentHealth = clamp(finiteOr(currentHealth, observations.at(-1)?.health ?? 50), 0, 100);
  const safeCurrentRisk = clamp(finiteOr(currentRiskScore, 50), 0, 100);

  if (observations.length < MIN_HISTORY) {
    return {
      rulDays: fallbackRul(safeCurrentHealth, safeCurrentRisk),
      rulConfidence: 'LOW',
      degradationRate: 0,
      rulMethod: 'historical_health_trend_insufficient_data',
      trend: 'insufficient_data',
      observationCount: observations.length,
      timeSpanDays: 0,
      rSquared: 0
    };
  }

  const regression = calculateRegression(observations);
  if (regression.timeSpanDays < 1) {
    return {
      rulDays: fallbackRul(safeCurrentHealth, safeCurrentRisk),
      rulConfidence: 'LOW',
      degradationRate: 0,
      rulMethod: 'historical_health_trend_insufficient_time_span',
      trend: 'insufficient_time_span',
      observationCount: observations.length,
      timeSpanDays: round(regression.timeSpanDays, 3),
      rSquared: round(regression.rSquared, 3)
    };
  }

  const degradationRate = Math.max(0, -regression.slope);
  const trend = regression.slope > 0.25
    ? 'improving'
    : degradationRate < 0.25
      ? 'stable'
      : degradationRate < 2
        ? 'slowly_degrading'
        : 'rapidly_degrading';
  const confidence = observations.length >= 10 && regression.timeSpanDays >= 1 && regression.rSquared >= 0.6
    ? 'HIGH'
    : observations.length >= MIN_HISTORY && regression.timeSpanDays >= 0.25
      ? 'MEDIUM'
      : 'LOW';
  const estimatedDays = degradationRate > 0.05
    ? (safeCurrentHealth - CRITICAL_HEALTH_THRESHOLD) / degradationRate
    : fallbackRul(safeCurrentHealth, safeCurrentRisk);

  return {
    rulDays: clamp(round(estimatedDays), MIN_RUL_DAYS, MAX_RUL_DAYS),
    rulConfidence: confidence,
    degradationRate: round(degradationRate, 3),
    rulMethod: 'historical_health_trend',
    trend,
    observationCount: observations.length,
    timeSpanDays: round(regression.timeSpanDays, 3),
    rSquared: round(regression.rSquared, 3)
  };
}

export {
  CRITICAL_HEALTH_THRESHOLD,
  MAX_RUL_DAYS,
  MIN_HISTORY,
  MIN_RUL_DAYS
};