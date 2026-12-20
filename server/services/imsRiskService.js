import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IMS_DIRECTORY = path.resolve(__dirname, '../../IMS');
const RISK_FILE = path.join(IMS_DIRECTORY, 'ims_risk_analysis.csv');
const MODEL_FILES = [
  path.join(IMS_DIRECTORY, 'models', 'ims_isolation_forest.joblib'),
  path.join(IMS_DIRECTORY, 'models', 'ims_scaler.joblib'),
  path.join(IMS_DIRECTORY, 'models', 'ims_model_metadata.json')
];

const REQUIRED_COLUMNS = [
  'dataset',
  'timestamp',
  'anomaly_score',
  'prediction',
  'degradation_score',
  'health_index',
  'rolling_anomaly_rate',
  'risk_score',
  'risk_level',
  'recommended_action'
];

function parseCsvLine(line) {
  const values = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ',' && !quoted) {
      values.push(value);
      value = '';
    } else {
      value += character;
    }
  }
  values.push(value);
  return values;
}

function parseCsv(content) {
  const lines = content.split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? '']));
  });
}

function numberOrNull(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeRow(row) {
  return {
    dataset: row.dataset || 'unknown',
    timestamp: row.timestamp || null,
    anomalyScore: numberOrNull(row.anomaly_score),
    prediction: numberOrNull(row.prediction),
    degradationScore: numberOrNull(row.degradation_score),
    healthIndex: numberOrNull(row.health_index),
    rollingAnomalyRate: numberOrNull(row.rolling_anomaly_rate),
    riskScore: numberOrNull(row.risk_score),
    riskLevel: row.risk_level || null,
    recommendedAction: row.recommended_action || null,
    vibrationRms: numberOrNull(row.ch1_rms),
    vibrationPeak: numberOrNull(row.ch1_peak),
    kurtosis: numberOrNull(row.ch1_kurtosis),
    crestFactor: numberOrNull(row.ch1_crest_factor)
  };
}

function sortRows(rows) {
  return rows.sort((left, right) => {
    const leftTime = Date.parse(left.timestamp || '') || 0;
    const rightTime = Date.parse(right.timestamp || '') || 0;
    return leftTime - rightTime;
  });
}

async function loadRows() {
  let content;
  try {
    content = await fs.readFile(RISK_FILE, 'utf8');
  } catch (error) {
    const missing = new Error('IMS risk analysis data is unavailable');
    missing.code = error.code === 'ENOENT' ? 'IMS_RISK_DATA_MISSING' : 'IMS_RISK_DATA_READ_ERROR';
    throw missing;
  }

  const rawRows = parseCsv(content);
  const missingColumns = REQUIRED_COLUMNS.filter((column) => !(column in (rawRows[0] || {})));
  if (missingColumns.length > 0) {
    const invalid = new Error('IMS risk analysis data is invalid');
    invalid.code = 'IMS_RISK_DATA_INVALID';
    throw invalid;
  }
  return sortRows(rawRows.map(normalizeRow).filter((row) => row.timestamp));
}

function latest(rows) {
  return rows.at(-1) || null;
}

function toSummary(row, observations) {
  return {
    dataset: row.dataset,
    observations: observations.length,
    averageRisk: Number((observations.reduce((sum, item) => sum + (item.riskScore ?? 0), 0) / observations.length).toFixed(2)),
    maximumRisk: Number(Math.max(...observations.map((item) => item.riskScore ?? 0)).toFixed(2)),
    finalRisk: row.riskScore,
    finalRiskLevel: row.riskLevel,
    currentHealthIndex: row.healthIndex,
    latestTimestamp: row.timestamp,
    rollingAnomalyRate: row.rollingAnomalyRate,
    degradationScore: row.degradationScore,
    recommendedAction: row.recommendedAction
  };
}

function compactTrend(row) {
  return {
    dataset: row.dataset,
    timestamp: row.timestamp,
    healthIndex: row.healthIndex,
    riskScore: row.riskScore
  };
}

function anomalyEvent(row) {
  return {
    dataset: row.dataset,
    timestamp: row.timestamp,
    prediction: row.prediction,
    anomalyScore: row.anomalyScore,
    rollingAnomalyRate: row.rollingAnomalyRate,
    riskScore: row.riskScore,
    riskLevel: row.riskLevel,
    healthIndex: row.healthIndex,
    recommendedAction: row.recommendedAction
  };
}

export async function getRiskRows() {
  return loadRows();
}

export async function getRiskOverview({ trendLimit = 1000, eventLimit = 50 } = {}) {
  const rows = await loadRows();
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.dataset)) groups.set(row.dataset, []);
    groups.get(row.dataset).push(row);
  }
  const datasetSummary = [...groups.values()].map((observations) => toSummary(latest(observations), observations));
  const recentRows = rows.slice(-Math.max(1, trendLimit));
  const recentEvents = rows
    .filter((row) => row.prediction === -1 || (row.riskScore ?? 0) >= 50)
    .slice(-Math.max(1, eventLimit))
    .reverse()
    .map(anomalyEvent);
  const current = latest(rows);

  return {
    current: current ? {
      riskScore: current.riskScore,
      riskLevel: current.riskLevel,
      healthIndex: current.healthIndex,
      latestTimestamp: current.timestamp,
      rollingAnomalyRate: current.rollingAnomalyRate,
      degradationScore: current.degradationScore,
      recommendedAction: current.recommendedAction,
      dataset: current.dataset
    } : null,
    datasetSummary,
    historicalHealthTrend: recentRows.map((row) => ({ dataset: row.dataset, timestamp: row.timestamp, healthIndex: row.healthIndex })),
    historicalRiskTrend: recentRows.map((row) => ({ dataset: row.dataset, timestamp: row.timestamp, riskScore: row.riskScore, riskLevel: row.riskLevel })),
    recentAnomalyEvents: recentEvents
  };
}

export async function getDatasetSummary() {
  return (await getRiskOverview({ trendLimit: 1, eventLimit: 1 })).datasetSummary;
}

export async function getTrends({ dataset, limit = 1000 } = {}) {
  const rows = await loadRows();
  const filtered = dataset ? rows.filter((row) => row.dataset === dataset) : rows;
  return filtered.slice(-Math.max(1, limit)).map(compactTrend);
}

export async function getAnomalyEvents({ dataset, limit = 50 } = {}) {
  const rows = await loadRows();
  return rows
    .filter((row) => (!dataset || row.dataset === dataset) && (row.prediction === -1 || (row.riskScore ?? 0) >= 50))
    .slice(-Math.max(1, limit))
    .reverse()
    .map(anomalyEvent);
}

export async function getImsHealth() {
  const dataAvailable = await fs.access(RISK_FILE).then(() => true).catch(() => false);
  const modelAvailable = await Promise.all(MODEL_FILES.map((file) => fs.access(file).then(() => true).catch(() => false)));
  return {
    status: dataAvailable && modelAvailable.every(Boolean) ? 'ok' : 'degraded',
    riskDataAvailable: dataAvailable,
    modelLoaded: modelAvailable.every(Boolean)
  };
}