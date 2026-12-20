const ML_SERVICE_URL = process.env.ML_SERVICE_URL || 'http://localhost:8000';

export async function predictTelemetry(telemetry) {
  const response = await fetch(`${ML_SERVICE_URL}/predict`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(telemetry),
    signal: AbortSignal.timeout(3000)
  });

  if (!response.ok) {
    throw new Error(`ML service returned HTTP ${response.status}`);
  }

  return response.json();
}

export async function predictImsWindow(vibration) {
  const response = await fetch(`${ML_SERVICE_URL}/predict/ims`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vibration }),
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.detail || `ML service returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }

  return response.json();
}

export { ML_SERVICE_URL };