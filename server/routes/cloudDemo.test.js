import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { demoRouter, estimate, validReading } from './cloudDemo.js';

test('synthetic sensors require bounded finite numbers', () => {
  const example = { rpm: 1600, current_amps: 10, temperature_celsius: 53, vibration_rms: 2 };
  assert.ok(validReading(example));
  for (const rpm of [0, Infinity, null, '12', 20001]) assert.ok(!validReading({ ...example, rpm }));
  assert.ok(!validReading({}));
});

test('RUL suppresses short, flat or poorly fitted histories', () => {
  const rows = Array.from({length: 10}, (_, i) => ({ recorded_at: new Date(2026,1,i+1), risk: 10 + i * 2 }));
  assert.equal(estimate(rows.slice(0, 3)), null);
  assert.equal(estimate(rows.map(r => ({ ...r, risk: 22 }))), null);
  assert.equal(estimate(rows.map((r, i) => ({ ...r, recorded_at: new Date(i * 1000) }))), null);
  assert.ok(estimate(rows) > 0);
});

test('invalid scenarios, research requests and ML failures cannot write data', async t => {
  const app = express();
  let predictions = 0;
  app.use(express.json(), demoRouter({}, async () => { predictions++; throw Error('offline'); }, async () => false));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  const post = (path, body) => fetch('http://127.0.0.1:' + server.address().port + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const reading = { device_uuid: 'DEMO-01', scenario: 'combined', step: 1 };
  for (const bad of [{ device_uuid: 'CM-03' }, { scenario: 'fake' }, { step: -1 }]) {
    assert.equal((await post('/api/demo/simulate', { ...reading, ...bad })).status, 400);
  }
  assert.equal((await post('/api/v1/telemetry/ingest', reading)).status, 400);
  assert.equal((await post('/predict/ims', {})).status, 503);
  assert.equal((await post('/api/demo/simulate', reading)).status, 503);
  assert.equal(predictions, 1);
});
