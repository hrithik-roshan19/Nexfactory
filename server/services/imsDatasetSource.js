import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IMS_DATASETS } from './multiSensorRiskService.js';

const SERVICE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const DATASET_DIRECTORY = path.resolve(SERVICE_DIRECTORY, '../../IMS', 'extracted');

async function collectFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collectFiles(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

export function parseImsTimestamp(filePath) {
  const match = path.basename(filePath).match(/^(\d{4})\.(\d{2})\.(\d{2})\.(\d{2})\.(\d{2})\.(\d{2})$/);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const timestamp = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
  return Number.isNaN(timestamp.getTime()) ? null : timestamp.toISOString();
}

export async function listImsDataset(dataset) {
  if (!IMS_DATASETS.has(dataset)) {
    const error = new Error('dataset must be 1st_test, 2nd_test, or 3rd_test');
    error.code = 'INVALID_DATASET';
    throw error;
  }
  let files;
  try {
    files = await collectFiles(path.join(DATASET_DIRECTORY, dataset));
  } catch {
    const error = new Error('Selected IMS vibration dataset is unavailable');
    error.code = 'DATASET_UNAVAILABLE';
    throw error;
  }
  return files
    .map((filePath) => ({ filePath, timestamp: parseImsTimestamp(filePath) }))
    .filter((item) => item.timestamp)
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp));
}

export async function readImsVibrationSample(filePath) {
  let contents;
  try {
    contents = await fs.readFile(filePath, 'utf8');
  } catch {
    const error = new Error('IMS vibration sample could not be read');
    error.code = 'SAMPLE_UNAVAILABLE';
    throw error;
  }
  const window = contents.split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.trim().split(/[\s,]+/).map(Number));
  if (window.length < 32 || window.length > 50000 || window.some((row) => ![4, 8].includes(row.length) || row.length !== window[0].length || row.some((value) => !Number.isFinite(value)))) {
    const error = new Error('IMS vibration sample does not contain enough valid readings');
    error.code = 'INVALID_SAMPLE';
    throw error;
  }
  return window;
}
