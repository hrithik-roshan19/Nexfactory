const production = process.env.NODE_ENV === 'production';
export const mode = process.env.ARTIFACT_MODE ?? (production ? 'reduced' : 'local_research');
if (!['reduced', 'local_research', 'cloud_demo'].includes(mode)) throw Error('Invalid ARTIFACT_MODE');
export const reduced = mode === 'reduced';
const ML_SERVICE_URL = (process.env.ML_SERVICE_URL || (production ? '' : 'http://localhost:8000')).replace(/\/+$/, '');
const token = process.env.ML_API_TOKEN;
if (production && (!/^https:\/\/[^/]+$/.test(ML_SERVICE_URL) || !/^[a-f0-9]{64}$/.test(token))) {
  throw new Error('Configure HTTPS ML_SERVICE_URL and ML_API_TOKEN');
}
const headers = { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) };

export async function mlReady() {
  if (reduced) return false;
  const response = await fetch(ML_SERVICE_URL + '/ready', {
    signal: AbortSignal.timeout(75000), redirect: 'error'
  });
  if (!response.ok) return false;
  const body = await response.json();
  return body.mode === mode && body.ready === true;
}

export async function predictTelemetry(telemetry, simulate = false) {
  if (reduced) throw Error('Reduced mode: inference disabled');
  const response = await fetch(`${ML_SERVICE_URL}/${simulate ? 'demo/simulate' : 'predict'}`, {
    method: 'POST',
    headers, redirect: 'error',
    body: JSON.stringify(telemetry),
    signal: AbortSignal.timeout(75000)
  });

  if (!response.ok) {
    throw new Error(`ML service returned HTTP ${response.status}`);
  }

  const body = await response.json();
  if (!Number.isFinite(body.anomaly_score) || typeof body.is_anomaly !== 'boolean') {
    throw new Error('Invalid ML prediction');
  }
  return body;
}

export async function predictImsWindow(vibration) {
  if (mode !== 'local_research') throw Error('IMS requires local research mode');
  const response = await fetch(`${ML_SERVICE_URL}/predict/ims`, {
    method: 'POST',
    headers, redirect: 'error',
    body: JSON.stringify({ vibration }),
    signal: AbortSignal.timeout(75000)
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.detail || `ML service returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }

  const body = await response.json();
  if (!Number.isFinite(body.anomaly_score) || typeof body.is_anomaly !== 'boolean') {
    throw new Error('Invalid ML prediction');
  }
  return body;
}

export { ML_SERVICE_URL };