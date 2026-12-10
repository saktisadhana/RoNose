import { sensors } from './readings.mjs';
import { isPlainBread } from './sampleMeta.mjs';

const channels = sensors.map(({ key }) => key);
const seconds = 60;
const edgeCount = 10;
const scaleFloor = 50; // Prevent near-constant training channels from dominating the distance.
const median = values => {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const eligible = row => row?.device === 'ronose-usb' && row.source === 'device' && row.unit === 'mV'
  && isPlainBread(row.breadType) && Boolean(row.runId && row.sampleId);

function features(rows, anchor) {
  const window = Array(seconds).fill(null);
  for (const row of rows) {
    if (row.runId !== anchor.runId || row.phase !== 'SAMPLING' || row.elapsed >= seconds) continue;
    if (!Number.isInteger(row.elapsed) || row.elapsed < 0 || window[row.elapsed] || !eligible(row)
      || row.sampleId !== anchor.sampleId || !channels.every(key => Number.isFinite(row[key]) && row[key] >= 0)) return null;
    window[row.elapsed] = row;
  }
  if (window.includes(null)) return null;
  const start = window.slice(0, edgeCount);
  const end = window.slice(-edgeCount);
  return channels.map(key => median(end.map(row => row[key])) - median(start.map(row => row[key])));
}

function profile(vectors) {
  const center = channels.map((_, i) => median(vectors.map(vector => vector[i])));
  const scale = center.map((value, i) => Math.max(scaleFloor, 1.4826 * median(vectors.map(vector => Math.abs(vector[i] - value)))));
  return { center, scale };
}

export const distance = (vector, { center, scale }) => Math.hypot(...vector.map((value, i) => (value - center[i]) / scale[i])) / Math.sqrt(channels.length);

// The training vector of one run, or null when its first 60 sampling seconds are not usable.
export function runFeatures(rows) {
  const anchor = rows.find(row => row.phase === 'SAMPLING');
  return eligible(anchor) ? features(rows, anchor) : null;
}

export function windowFeatures(entry, rows) {
  if (!eligible(entry) || !['SAMPLING', 'PURGE'].includes(entry.phase)) return null;
  const vector = features(rows, entry);
  if (!vector) return { kind: entry.phase === 'SAMPLING' && entry.elapsed < seconds - 1 ? 'waiting' : 'incomplete' };
  return { kind: 'ready', vector };
}

export function fitReferenceModel(runs) {
  const anchors = runs.map(rows => rows.find(row => row.phase === 'SAMPLING'));
  if (anchors.length < 5 || !anchors.every(eligible) || new Set(anchors.map(row => row.sampleId)).size !== anchors.length
    || new Set(anchors.map(row => row.runId)).size !== anchors.length) {
    throw Error('Expected complete runs from at least five distinct RoNose USB plain-bread samples.');
  }
  const vectors = runs.map((rows, i) => features(rows, anchors[i]));
  if (vectors.some(vector => vector === null)) throw Error('Each reference run needs sampling seconds 0–59 with all six channels.');
  return fitVectors(vectors);
}

export function fitVectors(vectors) {
  const heldOutScores = vectors.map((vector, i) => distance(vector, profile(vectors.filter((_, index) => index !== i))));
  return {
    model: { version: 'day-zero-v1', sampleCount: vectors.length, ...profile(vectors), cutoff: Math.max(1, ...heldOutScores) },
    heldOutScores,
  };
}

export function compareWithReference(entry, rows, model) {
  if (!eligible(entry) || !['SAMPLING', 'PURGE'].includes(entry.phase)) return null;
  const vector = features(rows, entry);
  if (!vector) return { kind: entry.phase === 'SAMPLING' && entry.elapsed < seconds - 1 ? 'waiting' : 'incomplete' };
  const score = distance(vector, model);
  return { kind: score <= model.cutoff ? 'similar' : 'different', score };
}
