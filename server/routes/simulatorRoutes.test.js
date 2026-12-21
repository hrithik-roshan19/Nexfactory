import assert from 'node:assert/strict';
import express from 'express';
import { after, before, test } from 'node:test';
import { createSimulatorRouter } from './simulatorRoutes.js';

const simulator = {
  state: { active: false, status: 'SIMULATION STOPPED', speed: null, dataset: null },
  getStatus() { return { ...this.state }; },
  async start(options) {
    if (this.state.active) {
      const error = new Error('Simulation is already active');
      error.code = 'SIMULATOR_ALREADY_ACTIVE';
      throw error;
    }
    this.state = { active: true, status: 'SIMULATION ACTIVE', ...options };
    return this.getStatus();
  },
  stop() {
    this.state = { ...this.state, active: false, status: 'SIMULATION STOPPED' };
    return this.getStatus();
  }
};

let server;
let baseUrl;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', createSimulatorRouter({ simulator }));
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/simulator`;
});

after(async () => new Promise((resolve) => server.close(resolve)));

test('simulator reports status and starts at 1x, 10x, and 100x before stopping', async () => {
  const status = await fetch(`${baseUrl}/status`).then((response) => response.json());
  assert.equal(status.simulation.status, 'SIMULATION STOPPED');
  for (const speed of [1, 10, 100]) {
    const started = await fetch(`${baseUrl}/start`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataset: '1st_test', speed })
    });
    const startedBody = await started.json();
    assert.equal(started.status, 202);
    assert.equal(startedBody.simulation.speed, speed);
    assert.equal(startedBody.simulation.active, true);
    const stopped = await fetch(`${baseUrl}/stop`, { method: 'POST' });
    assert.equal(stopped.status, 200);
    assert.equal((await stopped.json()).simulation.status, 'SIMULATION STOPPED');
  }
});

test('simulator rejects duplicate starts and invalid datasets or speeds', async () => {
  await fetch(`${baseUrl}/start`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataset: '3rd_test', speed: 10 })
  });
  const duplicate = await fetch(`${baseUrl}/start`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataset: '1st_test', speed: 1 })
  });
  assert.equal(duplicate.status, 409);

  const invalidDataset = await fetch(`${baseUrl}/start`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataset: 'unknown', speed: 1 })
  });
  assert.equal(invalidDataset.status, 400);
  const invalidSpeed = await fetch(`${baseUrl}/start`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataset: '2nd_test', speed: 5 })
  });
  assert.equal(invalidSpeed.status, 400);
  await fetch(`${baseUrl}/stop`, { method: 'POST' });
});

test('simulator can start from the latest sequential timestamp in a selected dataset', async () => {
  const response = await fetch(`${baseUrl}/start`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataset: '2nd_test', speed: 100, startAt: 'latest' })
  });
  const result = await response.json();
  assert.equal(response.status, 202);
  assert.equal(result.simulation.startAt, 'latest');
  assert.equal(result.simulation.dataset, '2nd_test');
  await fetch(`${baseUrl}/stop`, { method: 'POST' });
});
