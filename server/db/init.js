import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './connection.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function initializeDatabase() {
  try {
    const schema = await fs.readFile(path.join(__dirname, process.env.ARTIFACT_MODE === 'cloud_demo' ? 'demo.sql' : 'schema.sql'), 'utf8');
    await pool.query('BEGIN; SELECT pg_advisory_xact_lock(427112);\n' + schema + '\nCOMMIT;');
    console.log('PostgreSQL schema initialized.');
  } finally {
    await pool.end();
  }
}

initializeDatabase().catch((error) => {
  console.error('Database initialization failed:', error.message);
  process.exitCode = 1;
});