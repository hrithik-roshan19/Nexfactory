import { listImsDataset, readImsVibrationSample } from './imsDatasetSource.js';

function simulatedTelemetry(dataset, item, window, index) {
  return {
    machineId: 'SIM-IMS-001',
    source: 'simulator',
    simulation: true,
    dataset,
    timestamp: item.timestamp,
    vibration: { window },
    temperature: { value: Number((42 + Math.sin(index / 11) * 2).toFixed(2)), unit: 'C' },
    current: { value: Number((2.5 + Math.cos(index / 17) * 0.25).toFixed(3)), unit: 'A' },
    voltage: { value: Number((24 + Math.sin(index / 9) * 0.2).toFixed(3)), unit: 'V' },
    rpm: { value: Math.round(1450 + Math.sin(index / 7) * 30), unit: 'RPM' }
  };
}

export class ImsSimulator {
  constructor({ ingest, loadDataset = listImsDataset, readSample = readImsVibrationSample, baseIntervalMs = 1000 }) {
    this.ingest = ingest;
    this.loadDataset = loadDataset;
    this.readSample = readSample;
    this.baseIntervalMs = baseIntervalMs;
    this.timer = null;
    this.runId = 0;
    this.state = {
      active: false,
      status: 'SIMULATION STOPPED',
      machineId: 'SIM-IMS-001',
      dataset: null,
      speed: null,
      processed: 0,
      total: 0,
      lastTimestamp: null,
      lastRisk: null,
      lastError: null
    };
  }

  getStatus() {
    return { ...this.state };
  }

  async start({ dataset, speed = 1, startAt = 'beginning' }) {
    if (this.state.active) {
      const error = new Error('Simulation is already active');
      error.code = 'SIMULATOR_ALREADY_ACTIVE';
      throw error;
    }
    if (![1, 10, 100].includes(Number(speed))) {
      const error = new Error('speed must be 1, 10, or 100');
      error.code = 'INVALID_SPEED';
      throw error;
    }
    if (!['beginning', 'latest'].includes(startAt)) {
      const error = new Error('startAt must be beginning or latest');
      error.code = 'INVALID_START_POSITION';
      throw error;
    }
    const items = await this.loadDataset(dataset);
    if (!items.length) {
      const error = new Error('Selected IMS vibration dataset has no readable samples');
      error.code = 'DATASET_EMPTY';
      throw error;
    }

    const startIndex = startAt === 'latest' ? items.length - 1 : 0;
    const runId = ++this.runId;
    this.items = items;
    this.nextIndex = startIndex;
    this.state = {
      active: true,
      status: 'SIMULATION ACTIVE',
      machineId: 'SIM-IMS-001',
      dataset,
      speed: Number(speed),
      processed: 0,
      total: items.length - startIndex,
      lastTimestamp: null,
      lastRisk: null,
      lastError: null
    };
    this.timer = setTimeout(() => this.runNext(runId), 0);
    return this.getStatus();
  }

  async runNext(runId) {
    if (runId !== this.runId || !this.state.active) return;
    const index = this.nextIndex;
    const item = this.items[index];
    try {
      const window = await this.readSample(item.filePath, this.state.dataset);
      const payload = simulatedTelemetry(this.state.dataset, item, window, index);
      const result = await this.ingest(payload);
      if (runId !== this.runId || !this.state.active) return;
      this.state = {
        ...this.state,
        processed: this.state.processed + 1,
        lastTimestamp: item.timestamp,
        lastRisk: result.risk ? {
          riskScore: result.risk.riskScore,
          riskLevel: result.risk.riskLevel,
          healthIndex: result.risk.healthIndex
        } : null,
        lastError: null
      };
      this.nextIndex += 1;
      if (this.nextIndex >= this.items.length) {
        this.state = { ...this.state, active: false, status: 'SIMULATION STOPPED' };
        return;
      }
      const delay = Math.max(1, this.baseIntervalMs / this.state.speed);
      this.timer = setTimeout(() => this.runNext(runId), delay);
    } catch (error) {
      if (runId !== this.runId) return;
      this.state = {
        ...this.state,
        active: false,
        status: 'SIMULATION STOPPED',
        lastError: error.message || 'Simulator could not process the next sample'
      };
    }
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.runId += 1;
    this.state = { ...this.state, active: false, status: 'SIMULATION STOPPED' };
    return this.getStatus();
  }
}

export { simulatedTelemetry };
