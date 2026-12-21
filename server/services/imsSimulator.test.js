import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listImsDataset, parseImsTimestamp } from './imsDatasetSource.js';
import { ImsSimulator } from './imsSimulator.js';

const items = [
  { filePath: 'sample-1', timestamp: '2026-10-04T10:00:00.000Z' },
  { filePath: 'sample-2', timestamp: '2026-10-04T10:10:00.000Z' }
];

test('parses IMS filenames as sequential UTC timestamps and rejects unknown datasets', async () => {
  assert.equal(parseImsTimestamp('2003.10.22.12.06.24'), '2003-10-22T12:06:24.000Z');
  assert.equal(parseImsTimestamp('not-a-sample'), null);
  await assert.rejects(() => listImsDataset('unknown'), { code: 'INVALID_DATASET' });
});

test('replays vibration windows through the injected ingest path with simulation metadata', async () => {
  const sent = [];
  const simulator = new ImsSimulator({
    baseIntervalMs: 1,
    loadDataset: async () => items,
    readSample: async () => Array.from({ length: 32 }, () => Array(8).fill(0.1)),
    ingest: async (payload) => {
      sent.push(payload);
      return { risk: { riskScore: 84, riskLevel: 'CRITICAL', healthIndex: 16 } };
    }
  });
  const started = await simulator.start({ dataset: '1st_test', speed: 10 });
  assert.equal(started.active, true);
  assert.equal(started.speed, 10);
  await new Promise((resolve) => {
    const deadline = Date.now() + 1000;
    const check = () => simulator.getStatus().active && Date.now() < deadline
      ? setTimeout(check, 5)
      : resolve();
    check();
  });
  const final = simulator.getStatus();
  assert.equal(final.active, false);
  assert.equal(final.processed, 2);
  assert.deepEqual(sent.map((payload) => payload.timestamp), items.map((item) => item.timestamp));
  assert.equal(sent[0].machineId, 'SIM-IMS-001');
  assert.equal(sent[0].source, 'simulator');
  assert.equal(sent[0].simulation, true);
  assert.equal(sent[0].vibration.window[0].length, 8);
  assert.equal(final.lastRisk.riskLevel, 'CRITICAL');
});

test('supports every requested speed, latest-sample mode, duplicate-start guard, and stop', async () => {
  const simulator = new ImsSimulator({ loadDataset: async () => items, ingest: async () => ({}) });
  for (const speed of [1, 10, 100]) {
    const started = await simulator.start({ dataset: '1st_test', speed });
    assert.equal(started.speed, speed);
    simulator.stop();
  }
  const latest = await simulator.start({ dataset: '2nd_test', speed: 100, startAt: 'latest' });
  assert.equal(latest.total, 1);
  await assert.rejects(() => simulator.start({ dataset: '3rd_test', speed: 1 }), { code: 'SIMULATOR_ALREADY_ACTIVE' });
  assert.equal(simulator.stop().status, 'SIMULATION STOPPED');
});
