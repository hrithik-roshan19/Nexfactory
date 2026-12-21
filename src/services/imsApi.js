import { API_URL } from '../config';

function askForOperatorToken() {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'rounded-lg p-5';
    dialog.innerHTML = [
      '<form method="dialog"><label>Operator token <input type="password" required',
      ' autocomplete="off" pattern="[a-f0-9]{64}" class="border p-2" autofocus></label>',
      '<button value="submit" class="ml-3">Authorize</button>',
      '<button value="cancel" formnovalidate class="ml-3">Cancel</button></form>'
    ].join('');
    dialog.onclose = () => {
      const token = dialog.returnValue === 'submit' ? dialog.querySelector('input').value : '';
      dialog.remove();
      resolve(token);
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}

export async function requestJson(path, options) {
  try {
    if (import.meta.env.PROD && !/^https:\/\/[^/]+$/.test(API_URL)) {
      throw new Error('Set VITE_API_URL to the HTTPS backend origin and rebuild.');
    }
    const response = await fetch(API_URL + path, { redirect: 'error', signal: AbortSignal.timeout(150000), ...options,
      headers: { ...(options?.body ? { 'Content-Type': 'application/json' } : {}), ...options?.headers } });
    if (response.status === 401 && options?.method && !options.headers?.Authorization) {
      const token = await askForOperatorToken();
      if (token) return requestJson(path, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token } });
    }
    const body = await response.json();
    if (body?.database === 'disconnected') throw new Error('PostgreSQL unavailable. Check the database service.');
    if (body?.error === 'IMS risk data unavailable') throw new Error('IMS dataset missing or unreadable. Check IMS/ims_risk_analysis.csv.');
    if (body?.error === 'IMS prediction service unavailable') throw new Error('ML service unavailable. Check FastAPI and the IMS model.');
    if (!response.ok) throw new Error(body?.error || `HTTP ${response.status} from ${path}`);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new SyntaxError();
    return body;
  } catch (error) {
    if (error.name === 'TimeoutError') throw new Error('API request timed out. Try again.');
    if (error instanceof SyntaxError) throw new Error('Invalid API response from ' + path);
    if (error instanceof TypeError) throw new Error(`Cannot reach Express at ${API_URL}. Check the backend or run npm run dev:all.`);
    throw error;
  }
}

function sendJson(path, method, body) {
  return requestJson(path, {
    method,
    body: JSON.stringify(body)
  });
}

export async function fetchActiveAlerts() {
  const result = await requestJson('/api/alerts/active');
  return result.alerts;
}

export async function fetchAlerts() {
  const result = await requestJson('/api/alerts');
  return result.alerts;
}

export async function fetchMaintenanceTasks() {
  const result = await requestJson('/api/maintenance/tasks');
  return result.tasks;
}

export async function acknowledgeAlert(id) {
  const result = await sendJson(`/api/alerts/${encodeURIComponent(id)}/acknowledge`, 'PATCH', {});
  return result.alert;
}

export async function resolveAlert(id, resolutionNotes) {
  const result = await sendJson(`/api/alerts/${encodeURIComponent(id)}/resolve`, 'PATCH', { resolutionNotes });
  return result.alert;
}

export async function createMaintenanceTask(alertId) {
  const result = await sendJson('/api/maintenance/tasks', 'POST', { alertId });
  return result.task;
}

export async function updateMaintenanceTask(id, status, resolutionNotes) {
  const result = await sendJson(`/api/maintenance/tasks/${encodeURIComponent(id)}`, 'PATCH', { status, resolutionNotes });
  return result.task;
}

export function predictImsVibration(vibration) {
  return sendJson('/predict/ims', 'POST', { vibration });
}

export async function fetchImsDashboardData() {
  const warnings = new Set();
  const optional = async (path, valid) => {
    try {
      const body = await requestJson(path);
      if (!valid(body)) throw new Error('Invalid API response from ' + path);
      return body;
    } catch (error) {
      warnings.add(error.message);
      return null;
    }
  };

  // The overview already includes summaries and recent events from the same CSV snapshot.
  const [risk, health] = await Promise.all([
    requestJson('/api/ims/risk?limit=1&event_limit=20'),
    optional('/api/ims/health', body => typeof body.mlAvailable === 'boolean'),
    optional('/api/health', body => body.database === 'connected')
  ]);
  if (!Number.isFinite(risk.current?.riskScore) || !Number.isFinite(risk.current?.healthIndex)
      || !risk.current.riskLevel || !Array.isArray(risk.datasetSummary)
      || !risk.datasetSummary.length || !risk.datasetSummary.every(item => item?.dataset)) {
    throw new Error('Invalid API response from /api/ims/risk');
  }
  if (health?.mlAvailable === false) warnings.add('ML service unavailable. Check FastAPI and the IMS model.');
  const events = risk.recentAnomalyEvents;
  const eventsAvailable = Array.isArray(events) && events.every(event => event?.dataset);
  if (!eventsAvailable) warnings.add('Invalid API response for recent events.');
  const results = await Promise.all(risk.datasetSummary.map(({ dataset }) =>
    optional(`/api/ims/risk/trends?dataset=${encodeURIComponent(dataset)}&limit=1000`,
      body => Array.isArray(body.trends) && body.trends.every(point => point?.dataset === dataset))
  ));
  return {
    health,
    current: risk.current,
    datasetSummary: risk.datasetSummary,
    events: eventsAvailable ? events : [],
    eventsAvailable,
    trends: results.flatMap(result => result?.trends || []),
    warning: [...warnings].join(' ')
  };
}
