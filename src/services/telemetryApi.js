import { requestJson as request } from './imsApi';

export async function fetchSimulatorStatus() {
  const result = await request('/api/simulator/status');
  return result.simulation;
}

export async function startImsSimulation(options) {
  const result = await request('/api/simulator/start', { method: 'POST', body: JSON.stringify(options) });
  return result.simulation;
}

export async function stopImsSimulation() {
  const result = await request('/api/simulator/stop', { method: 'POST', body: '{}' });
  return result.simulation;
}

export async function fetchLatestMachineTelemetry(machineId) {
  const result = await request(`/api/telemetry/latest?machineId=${encodeURIComponent(machineId)}`);
  return result.telemetry;
}

export async function fetchSensorThresholds(machineId) {
  const result = await request(`/api/machines/${encodeURIComponent(machineId)}/sensor-thresholds`);
  return result.thresholds;
}

export async function saveSensorThresholds(machineId, thresholds) {
  const result = await request(`/api/machines/${encodeURIComponent(machineId)}/sensor-thresholds`, {
    method: 'PUT',
    body: JSON.stringify({ thresholds })
  });
  return result.thresholds;
}
