import { pool } from './connection.js';

const machines = [
  {
    deviceUuid: 'CM-03',
    name: 'Line C — Conveyor Motor',
    type: 'Conveyor Belt Drive',
    location: 'Bay 2 - Packaging',
    status: 'Critical',
    telemetry: [7.2, 78.4, 24.5, 1380],
    prediction: [31, 91, 'Critical', 2.4, 81, 'Vibration 3.4x above baseline + Bearing inner-race failure signature detected', 'Schedule drive bearing replacement within 24 hours.']
  },
  {
    deviceUuid: 'CNC-01',
    name: 'Line A — CNC Mill 1',
    type: '5-Axis CNC Milling Center',
    location: 'Machining Bay 1',
    status: 'Healthy',
    telemetry: [1.8, 48.2, 14.2, 3200],
    prediction: [98, 12, 'Healthy', 48.0, 4, 'Operating within optimal parameters. Zero anomaly flags.', 'Routine inspection scheduled in 21 days.']
  }
];

async function seed() {
  const client = await pool.connect();

  try {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
      throw new Error('Demo seeding disabled');
    }
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(427112)');

    for (const machine of machines) {
      const inserted = await client.query(
        `INSERT INTO machines (device_uuid, name, type, location, status)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (device_uuid) DO NOTHING`,
        [machine.deviceUuid, machine.name, machine.type, machine.location, machine.status]
      );

      if (!inserted.rowCount) continue;
      const telemetry = await client.query(
        'SELECT 1 FROM telemetry WHERE device_uuid = $1 LIMIT 1',
        [machine.deviceUuid]
      );
      if (telemetry.rowCount === 0) {
        await client.query(
          `INSERT INTO telemetry (device_uuid, vibration_rms, temperature_celsius, current_amps, rpm, simulation, data_source)
           VALUES ($1, $2, $3, $4, $5, TRUE, 'demo')`,
          [machine.deviceUuid, ...machine.telemetry]
        );
      }

      const predictions = await client.query(
        'SELECT 1 FROM predictions WHERE device_uuid = $1 LIMIT 1',
        [machine.deviceUuid]
      );
      if (predictions.rowCount === 0) {
        await client.query(
          `INSERT INTO predictions
            (device_uuid, health_score, risk_score, status, rul_days, failure_probability, primary_reason, recommendation, model_name)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'DemoFixture')`,
          [machine.deviceUuid, ...machine.prediction]
        );
      }
    }

    await client.query('COMMIT');
    console.log(`Seeded ${machines.length} machines into PostgreSQL.`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((error) => {
  console.error('Database seed failed:', error.message);
  process.exitCode = 1;
});