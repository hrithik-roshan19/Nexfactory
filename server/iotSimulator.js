const API_URL = process.env.IOT_API_URL || 'http://localhost:5000/api/v1/telemetry/ingest';
const intervalMs = Number(process.env.IOT_SIMULATOR_INTERVAL_MS || 5000);
const degradationStep = Number(process.env.IOT_SIMULATOR_DEGRADATION_STEP || 0.08);
const noiseScale = Number(process.env.IOT_SIMULATOR_NOISE_SCALE || 1);

const machines = {
  'CM-03': {
    vibration: 2.1,
    temperature: 52.0,
    current: 15.0,
    rpm: 1450,
    vibrationNoise: 0.12,
    temperatureNoise: 0.6,
    currentNoise: 0.35,
    rpmNoise: 8
  },
  'CNC-01': {
    vibration: 1.7,
    temperature: 47.0,
    current: 14.0,
    rpm: 3200,
    vibrationNoise: 0.06,
    temperatureNoise: 0.35,
    currentNoise: 0.2,
    rpmNoise: 10
  }
};

let degradation = 0;
let timer;
let stopping = false;

function gaussianNoise() {
  const first = Math.max(Math.random(), Number.EPSILON);
  const second = Math.random();
  return Math.sqrt(-2 * Math.log(first)) * Math.cos(2 * Math.PI * second);
}

function phaseFor(value) {
  if (value >= 0.7) return 'CRITICAL';
  if (value >= 0.35) return 'WARNING';
  return 'NORMAL';
}

function round(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function buildPayload(deviceUuid) {
  const profile = machines[deviceUuid];
  const isConveyor = deviceUuid === 'CM-03';
  const deviceDegradation = isConveyor ? degradation : Math.min(degradation * 0.05, 0.03);
  const rpmDeviation = isConveyor ? profile.rpm * deviceDegradation * 0.16 : profile.rpm * deviceDegradation * 0.01;

  return {
    device_uuid: deviceUuid,
    vibration_rms: round(Math.max(0, profile.vibration + gaussianNoise() * profile.vibrationNoise * noiseScale + deviceDegradation * (isConveyor ? 5.8 : 0.08))),
    temp_celsius: round(Math.max(0, profile.temperature + gaussianNoise() * profile.temperatureNoise * noiseScale + deviceDegradation * (isConveyor ? 25 : 0.4))),
    current_amps: round(Math.max(0, profile.current + gaussianNoise() * profile.currentNoise * noiseScale + deviceDegradation * (isConveyor ? 9 : 0.25))),
    rpm: Math.round(Math.max(0, profile.rpm - rpmDeviation + gaussianNoise() * profile.rpmNoise * noiseScale))
  };
}

async function sendTelemetry(deviceUuid) {
  const payload = { ...buildPayload(deviceUuid), simulation: true };
  console.log(`\n[${new Date().toISOString()}] ${deviceUuid} phase=${phaseFor(degradation)}`);
  console.log('Telemetry payload:', JSON.stringify(payload));

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const responseText = await response.text();
    let responseBody;
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      responseBody = responseText;
    }
    console.log(`API response: HTTP ${response.status}`, JSON.stringify(responseBody));
  } catch (error) {
    console.error(`API request failed for ${deviceUuid}:`, error.message);
  }
}

async function tick() {
  await sendTelemetry('CM-03');
  await sendTelemetry('CNC-01');
  degradation = Math.min(1, degradation + degradationStep);
}

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  console.log(`\nReceived ${signal}. IoT simulator stopped gracefully.`);
}

if (!Number.isFinite(intervalMs) || intervalMs < 100) {
  throw new Error('IOT_SIMULATOR_INTERVAL_MS must be a number of at least 100 milliseconds');
}
if (!Number.isFinite(degradationStep) || degradationStep <= 0) {
  throw new Error('IOT_SIMULATOR_DEGRADATION_STEP must be a positive number');
}

console.log('NexFactory synthetic IoT simulator started.');
console.log(`Endpoint: ${API_URL}`);
console.log(`Interval: ${intervalMs}ms; degradation step: ${degradationStep}`);
console.log('CM-03 progresses NORMAL -> WARNING -> CRITICAL; CNC-01 remains mostly healthy.');
console.log('This simulator generates synthetic development telemetry only.');

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

await tick();
timer = setInterval(() => {
  tick().catch((error) => console.error('Simulator tick failed:', error.message));
}, intervalMs);