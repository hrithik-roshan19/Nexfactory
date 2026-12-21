import { setTimeout as delay } from 'node:timers/promises';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { pool } from './db/connection.js';

const children = new Set();
const ml = new URL(process.env.ML_SERVICE_URL || 'http://localhost:8000');
const port = process.env.PORT || 5000;
const windows = process.platform === 'win32';
const services = [
  ['ML', ml.origin + '/predict/ims/health', body => typeof body.model_loaded === 'boolean',
    windows ? '.venv/Scripts/python.exe' : '.venv/bin/python',
    ['-B', '-m', 'uvicorn', 'app:app', '--port', ml.port || '80'], 'ml-service'],
  ['API', 'http://localhost:' + port + '/api/health', body => body.database === 'connected',
    process.execPath, ['server/index.js']],
  ['Vite', 'http://localhost:3000/', body => body.includes('NexFactory') && body.includes('/@vite/client'),
    process.execPath, ['node_modules/vite/bin/vite.js', '--strictPort']]
];

async function running([name, url, matches], starting = false) {
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(starting ? 90000 : 5000), redirect: 'manual' });
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return false;
    throw new Error(name + ' cannot probe ' + url + ' - ' + error.message);
  }
  const body = name === 'Vite' ? await response.text() : await response.json().catch(() => null);
  if (!response.ok || !body || !matches(body)) {
    throw new Error(name + ' port occupied or unhealthy at ' + url);
  }
  if (name === 'ML' && !body.model_loaded) console.warn('[ML] IMS model unavailable');
  console.log('[' + name + '] ' + (starting ? 'Ready ' : 'Reusing ') + url);
  return true;
}

async function launch(service) {
  start(service);
  for (let attempt = 0; attempt < 90; attempt++) {
    await delay(1000);
    if (await running(service, true)) return;
  }
  throw new Error(service[0] + ' startup timed out at ' + service[1]);
}

function stop(code) {
  for (const child of children) {
    if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else child.kill();
  }
  process.exit(code);
}

function start([name, , , command, args, cwd]) {
  const child = spawn(command, args, { cwd, windowsHide: true });
  child.on('error', error => {
    console.error('[' + name + ']', error.message);
    stop(1);
  });
  if (!child.pid) return;
  children.add(child);
  for (const input of [child.stdout, child.stderr]) {
    createInterface({ input }).on('line', line => console.log('[' + name + ']', line));
  }
  child.on('exit', code => {
    children.delete(child);
    console.error('[' + name + '] exited', code);
    stop(1);
  });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
try {
  await Promise.race([
    pool.query('SELECT 1'),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Connection timeout')), 5000).unref())
  ]);
  await pool.end();
  console.log('[PostgreSQL] Connected');
} catch (error) {
  console.error('[PostgreSQL] Check DATABASE_URL and database service', error.code || error.message);
  stop(1);
}

try {
  const active = await Promise.all(services.map(service => running(service)));
  await Promise.all(services.slice(0, 2).map((service, i) => active[i] || launch(service)));
  if (!active[2]) await launch(services[2]);
} catch (error) {
  console.error(error.message);
  if (children.size) stop(1);
  process.exitCode = 1;
}
