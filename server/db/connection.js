import pg from 'pg';

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required to connect to PostgreSQL');
}

const url = new URL(process.env.DATABASE_URL);
const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
const secure = !local || process.env.NODE_ENV === 'production';
if (secure) {
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Expected PostgreSQL URL');
  if (url.searchParams.has('host')) throw new Error('Specify host in the URL authority');
  // pg connection-string SSL options can override the explicit TLS object.
  for (const key of [...url.searchParams.keys()]) {
    if (/^ssl/i.test(key)) url.searchParams.delete(key);
  }
}

export const pool = new Pool({
  connectionString: url.href,
  ...(secure && { ssl: { rejectUnauthorized: true } }),
  max: 5,
  connectionTimeoutMillis: 15000,
  statement_timeout: 25000
});

pool.on('error', (error) => {
  console.error('Unexpected PostgreSQL pool error:', error);
});