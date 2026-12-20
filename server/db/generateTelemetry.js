import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(__dirname, '../..');
const syntheticSource = 'synthetic_demo';
const recordsPerMachine = 500;
const historicalDays = 90;
const anomalyRate = 0.08;

// This utility creates synthetic development/demo data only. It must not be presented as real industrial sensor data.
const machineProfiles = [
  {
    deviceUuid: 'CM-03',
    vibration: 2.1,
    temperature: 52.0,
    current: 15.0,
    rpm: 1450,
    variation: { vibration: 0.18, temperature: 1.4, current: 0.8, rpm: 18 }
  },
  {
    deviceUuid: 'CNC-01',
    vibration: 1.7,
    temperature: 47.0,
    current: 14.0,
    rpm: 3200,
    variation: { vibration: 0.12, temperature: 1.0, current: 0.5, rpm: 24 }
  }
];

function loadEnvironment() {
  const envPath = path.join(rootDirectory, '.env');
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
  }
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function gaussian(random) {
  const first = Math.max(random(), Number.EPSILON);
  const second = random();
  return Math.sqrt(-2 * Math.log(first)) * Math.cos(2 * Math.PI * second);
}

function round(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function buildTelemetry(profile, index, random, startTime, intervalMs) {
  const isAnomaly = random() < anomalyRate;
  const severity = 1.8 + random() * 1.4;
  const timestamp = new Date(startTime.getTime() + index * intervalMs);
  const vibration = profile.vibration + gaussian(random) * profile.variation.vibration;
  const temperature = profile.temperature + gaussian(random) * profile.variation.temperature;
  const current = profile.current + gaussian(random) * profile.variation.current;
  const rpm = profile.rpm + gaussian(random) * profile.variation.rpm;

  if (!isAnomaly) {
    return {
      deviceUuid: profile.deviceUuid,
      vibration: round(Math.max(0.1, vibration)),
      temperature: round(Math.max(0, temperature)),
      current: round(Math.max(0, current)),
      rpm: round(Math.max(0, rpm), 0),
      timestamp,
      isAnomaly
    };
  }

  const anomalyType = Math.floor(random() * 4);
  return {
    deviceUuid: profile.deviceUuid,
    vibration: round(Math.max(0.1, vibration + (anomalyType === 0 || anomalyType === 3 ? profile.variation.vibration * 7 * severity : 0))),
    temperature: round(Math.max(0, temperature + (anomalyType === 1 || anomalyType === 3 ? profile.variation.temperature * 8 * severity : 0))),
    current: round(Math.max(0, current + (anomalyType === 2 || anomalyType === 3 ? profile.variation.current * 7 * severity : 0))),
    rpm: round(Math.max(0, rpm + (anomalyType === 0 || anomalyType === 2 || anomalyType === 3 ? -profile.variation.rpm * 5 * severity : profile.variation.rpm * 3 * severity)), 0),
    timestamp,
    isAnomaly
  };
}

async function generateTelemetry() {
  loadEnvironment();
  const { pool } = await import('./connection.js');
  const client = await pool.connect();
  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - historicalDays * 24 * 60 * 60 * 1000);
  const intervalMs = (historicalDays * 24 * 60 * 60 * 1000) / (recordsPerMachine - 1);
  const random = seededRandom(20261003);
  const generated = machineProfiles.flatMap((profile) => (
    Array.from({ length: recordsPerMachine }, (_, index) => buildTelemetry(profile, index, random, startTime, intervalMs))
  ));

  try {
    await client.query('BEGIN');
    await client.query(
      `DELETE FROM telemetry
       WHERE data_source = $1 AND device_uuid = ANY($2::text[])`,
      [syntheticSource, machineProfiles.map((profile) => profile.deviceUuid)]
    );

    for (const record of generated) {
      await client.query(
        `INSERT INTO telemetry
          (device_uuid, vibration_rms, temperature_celsius, current_amps, rpm, data_source, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [record.deviceUuid, record.vibration, record.temperature, record.current, record.rpm, syntheticSource, record.timestamp]
      );
    }
    await client.query('COMMIT');

    const normalRows = generated.filter((record) => !record.isAnomaly).length;
    const anomalousRows = generated.length - normalRows;
    console.log('Synthetic telemetry generated for development/demo ML training only.');
    console.log('This data must not be represented as real industrial sensor data.');
    console.log(`Total rows inserted: ${generated.length}`);
    for (const profile of machineProfiles) {
      console.log(`${profile.deviceUuid} rows: ${recordsPerMachine}`);
    }
    console.log(`Normal rows: ${normalRows}`);
    console.log(`Anomalous rows: ${anomalousRows}`);
    console.log(`Timestamp range: ${startTime.toISOString()} to ${endTime.toISOString()}`);
    console.log('Model training was not started. Run it separately when ready.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

generateTelemetry().catch((error) => {
  console.error('Synthetic telemetry generation failed:', error.message);
  process.exitCode = 1;
});