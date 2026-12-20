const MACHINE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const SOURCES = /^[a-z][a-z0-9_-]{0,31}$/i;
const DATASETS = new Set(['1st_test', '2nd_test', '3rd_test']);
const MAX_WINDOW_SAMPLES = 50000;

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function sensorValue(reading, unit, field, minimum = 0, maximum = 1e9) {
  if (!reading || typeof reading !== 'object' || !finite(reading.value)) {
    return `${field}.value must be a finite number`;
  }
  if (reading.unit !== unit) return `${field}.unit must be ${unit}`;
  if (reading.value < minimum || reading.value > maximum) {
    return `${field}.value must be between ${minimum} and ${maximum}`;
  }
  return null;
}

function normalizeWindow(window) {
  if (window === undefined) return { value: null, error: null };
  if (!Array.isArray(window) || window.length > MAX_WINDOW_SAMPLES) {
    return { value: null, error: `vibration.window must contain at most ${MAX_WINDOW_SAMPLES} samples` };
  }
  if (window.length === 0) return { value: null, error: 'vibration.window must not be empty' };
  const width = Array.isArray(window[0]) ? window[0].length : 0;
  if (![3, 4, 8].includes(width)) {
    return { value: null, error: 'Each vibration sample must contain 3, 4, or 8 channel values' };
  }
  if (window.some((row) => !Array.isArray(row) || row.length !== width || row.some((value) => !finite(value) || Math.abs(value) > 1e6))) {
    return { value: null, error: 'vibration.window must contain finite numeric samples with a consistent channel count' };
  }
  return { value: window, error: null };
}

export function normalizeTelemetryInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Telemetry body must be an object' };
  const { machineId, source, simulation, timestamp } = body;
  if (typeof machineId !== 'string' || !MACHINE_ID_PATTERN.test(machineId.trim())) {
    return { error: 'machineId must be 1 to 64 letters, numbers, dots, underscores, colons, or hyphens' };
  }
  if (typeof source !== 'string' || !SOURCES.test(source.trim())) return { error: 'source must be a short identifier' };
  if (typeof simulation !== 'boolean') return { error: 'simulation must be a boolean' };
  if (typeof timestamp !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(timestamp) || Number.isNaN(Date.parse(timestamp))) {
    return { error: 'timestamp must be an ISO 8601 timestamp with a timezone' };
  }
  if (body.dataset !== undefined && !DATASETS.has(body.dataset)) return { error: 'dataset must be 1st_test, 2nd_test, or 3rd_test' };

  const errors = [
    sensorValue(body.temperature, 'C', 'temperature', -273.15, 1500),
    sensorValue(body.current, 'A', 'current'),
    sensorValue(body.voltage, 'V', 'voltage'),
    sensorValue(body.rpm, 'RPM', 'rpm')
  ].filter(Boolean);
  if (errors.length) return { error: errors[0] };

  const vibration = body.vibration;
  if (!vibration || typeof vibration !== 'object' || Array.isArray(vibration)) return { error: 'vibration is required' };
  const axes = vibration.axes || (['x', 'y', 'z'].every((axis) => Object.hasOwn(vibration, axis))
    ? { x: vibration.x, y: vibration.y, z: vibration.z }
    : null);
  if (axes && ['x', 'y', 'z'].some((axis) => !finite(axes[axis]) || Math.abs(axes[axis]) > 1e6)) {
    return { error: 'vibration axes x, y, and z must be finite values within +/-1000000' };
  }
  const windowResult = normalizeWindow(vibration.window);
  if (windowResult.error) return { error: windowResult.error };
  if (!axes && !windowResult.value) return { error: 'vibration must include x/y/z axes or a vibration.window' };

  const rmsValues = windowResult.value?.flat() || (axes ? [axes.x, axes.y, axes.z] : []);
  const vibrationRms = rmsValues.length
    ? Math.sqrt(rmsValues.reduce((sum, value) => sum + value ** 2, 0) / rmsValues.length)
    : null;

  return {
    value: {
      machineId: machineId.trim(),
      source: source.trim(),
      simulation,
      timestamp: new Date(timestamp).toISOString(),
      dataset: body.dataset || null,
      vibration: { axes, window: windowResult.value, rms: vibrationRms },
      temperature: body.temperature.value,
      current: body.current.value,
      voltage: body.voltage.value,
      rpm: body.rpm.value
    }
  };
}

function clamp(value, minimum = 0, maximum = 100) {
  return Math.max(minimum, Math.min(maximum, value));
}

function upperThresholdRisk(value, warning, critical) {
  if (!finite(warning) || !finite(critical) || warning < 0 || critical <= warning) {
    return { status: 'UNCONFIGURED', riskScore: null, reason: 'Thresholds are not configured' };
  }
  if (value >= critical) {
    return { status: 'CRITICAL', riskScore: 75 + 25 * clamp((value - critical) / Math.max(critical, 1)), reason: 'Reading reached the configured critical limit' };
  }
  if (value >= warning) {
    return { status: 'WARNING', riskScore: 25 + 50 * ((value - warning) / (critical - warning)), reason: 'Reading reached the configured warning limit' };
  }
  return { status: 'NORMAL', riskScore: 24 * clamp(value / Math.max(warning, 1)), reason: null };
}

function evaluateCurrent(value, config = {}) {
  let warning = config.warning;
  let critical = config.critical;
  if ((!finite(warning) || !finite(critical)) && finite(config.baseline) && config.baseline >= 0
      && finite(config.warningRatio) && finite(config.criticalRatio)
      && config.warningRatio > 1 && config.criticalRatio > config.warningRatio) {
    warning = config.baseline * config.warningRatio;
    critical = config.baseline * config.criticalRatio;
  }
  return upperThresholdRisk(value, warning, critical);
}

function evaluateRpm(value, config = {}) {
  const { min, max, warningMin, warningMax } = config;
  if (!finite(min) || !finite(max) || min < 0 || max <= min) {
    return { status: 'UNCONFIGURED', riskScore: null, reason: 'RPM limits are not configured' };
  }
  if (value === 0) return { status: 'CRITICAL', riskScore: 100, reason: 'Motor speed is zero; possible stall or stopped motor' };
  if (value < min) {
    return { status: 'CRITICAL', riskScore: 75 + 25 * clamp((min - value) / Math.max(min, 1)), reason: 'RPM is below the configured minimum' };
  }
  if (value > max) {
    return { status: 'CRITICAL', riskScore: 75 + 25 * clamp((value - max) / Math.max(max, 1)), reason: 'RPM is above the configured maximum' };
  }
  if (finite(warningMin) && value < warningMin) {
    return { status: 'WARNING', riskScore: 25 + 49.9 * clamp((warningMin - value) / Math.max(warningMin - min, 1)), reason: 'RPM is unusually low' };
  }
  if (finite(warningMax) && value > warningMax) {
    return { status: 'WARNING', riskScore: 25 + 49.9 * clamp((value - warningMax) / Math.max(max - warningMax, 1)), reason: 'RPM is unusually high' };
  }
  return { status: 'NORMAL', riskScore: 0, reason: null };
}

function scoreRiskLevel(score) {
  if (score >= 75) return 'CRITICAL';
  if (score >= 50) return 'HIGH';
  if (score >= 25) return 'MEDIUM';
  return 'LOW';
}

const ACTIONS = {
  vibration: 'Inspect the vibration source and bearing assembly.',
  temperature: 'Inspect motor cooling and thermal conditions.',
  current: 'Inspect motor load and electrical current draw.',
  rpm: 'Inspect motor speed, drive coupling, and stall conditions.'
};

export function calculateMultiSensorRisk(telemetry, thresholds = {}, imsPrediction = null) {
  const vibration = imsPrediction && finite(Number(imsPrediction.risk_score))
    ? {
      status: imsPrediction.risk_level,
      riskScore: clamp(Number(imsPrediction.risk_score)),
      anomalyScore: finite(Number(imsPrediction.anomaly_score)) ? Number(imsPrediction.anomaly_score) : null,
      reason: imsPrediction.is_anomaly ? 'IMS Isolation Forest detected a vibration anomaly' : null,
      recommendedAction: imsPrediction.recommended_action || null
    }
    : upperThresholdRisk(telemetry.vibration.rms ?? 0, thresholds.vibration?.warning, thresholds.vibration?.critical);

  const components = {
    vibration,
    temperature: upperThresholdRisk(telemetry.temperature, thresholds.temperature?.warning, thresholds.temperature?.critical),
    current: evaluateCurrent(telemetry.current, thresholds.current),
    rpm: evaluateRpm(telemetry.rpm, thresholds.rpm)
  };
  const knownScores = Object.values(components).map((component) => component.riskScore).filter(finite);
  if (knownScores.length === 0) {
    return {
      riskScore: null,
      healthIndex: null,
      riskLevel: 'UNCONFIGURED',
      recommendedAction: 'Configure machine sensor thresholds or provide an IMS-compatible vibration window.',
      components
    };
  }

  const riskScore = Math.round(Math.min(100, Math.sqrt(knownScores.reduce((sum, score) => sum + score ** 2, 0))));
  const riskLevel = scoreRiskLevel(riskScore);
  const contributors = Object.entries(components)
    .filter(([, component]) => finite(component.riskScore) && component.riskScore >= 25)
    .map(([name, component]) => component.recommendedAction || ACTIONS[name]);
  const modelAction = imsPrediction?.recommended_action;
  const recommendedAction = contributors.length
    ? [...new Set([...(modelAction && components.vibration.riskScore >= 25 ? [modelAction] : []), ...contributors])].join(' ')
    : 'Continue monitoring; configured sensor readings remain within their limits.';

  return { riskScore, healthIndex: 100 - riskScore, riskLevel, recommendedAction, components };
}

export function validateSensorThresholds(thresholds) {
  if (!thresholds || typeof thresholds !== 'object' || Array.isArray(thresholds)) return { error: 'Threshold configuration must be an object' };
  const allowed = new Set(['vibration', 'temperature', 'current', 'rpm']);
  if (Object.keys(thresholds).some((key) => !allowed.has(key))) return { error: 'Unknown sensor threshold group' };
  const numberKeys = {
    vibration: ['warning', 'critical'],
    temperature: ['warning', 'critical'],
    current: ['warning', 'critical', 'baseline', 'warningRatio', 'criticalRatio'],
    rpm: ['min', 'max', 'warningMin', 'warningMax']
  };
  for (const [sensor, config] of Object.entries(thresholds)) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) return { error: `${sensor} thresholds must be an object` };
    const allowedKeys = new Set(numberKeys[sensor]);
    if (Object.keys(config).some((key) => !allowedKeys.has(key))) return { error: `Unknown ${sensor} threshold field` };
    for (const [key, value] of Object.entries(config)) {
      if (!finite(value) || value < 0) return { error: `${sensor}.${key} must be a finite non-negative number` };
    }
    if (config.warning !== undefined && config.critical !== undefined && config.critical <= config.warning) {
      return { error: `${sensor}.critical must be greater than ${sensor}.warning` };
    }
    if (sensor === 'current' && (config.warning !== undefined || config.critical !== undefined)
        && (!finite(config.warning) || !finite(config.critical) || config.critical <= config.warning)) {
      return { error: 'current requires warning and critical thresholds with critical greater than warning' };
    }
    if (sensor === 'current' && (config.warningRatio !== undefined || config.criticalRatio !== undefined)
        && (!finite(config.baseline) || !finite(config.warningRatio) || !finite(config.criticalRatio)
          || config.warningRatio <= 1 || config.criticalRatio <= config.warningRatio)) {
      return { error: 'current baseline thresholds require baseline, warningRatio > 1, and criticalRatio > warningRatio' };
    }
    if (sensor === 'rpm' && (config.min !== undefined || config.max !== undefined)
        && (!finite(config.min) || !finite(config.max) || config.max <= config.min)) {
      return { error: 'rpm requires both min and max, with max greater than min' };
    }
    if (sensor === 'rpm' && ((config.warningMin !== undefined && (!finite(config.min) || config.warningMin < config.min || config.warningMin > config.max))
        || (config.warningMax !== undefined && (!finite(config.max) || config.warningMax < config.min || config.warningMax > config.max)))) {
      return { error: 'rpm warning bounds must lie within min and max' };
    }
  }
  return { value: thresholds };
}

export { DATASETS as IMS_DATASETS };
