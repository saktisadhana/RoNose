import { defaultSampling, missingRanges, peakDelta, runState } from './acquisition.mjs';
import { usbConditions } from './sampleMeta.mjs';

const requests = new WeakMap();
const datasetRun = run => (run.mode ?? 'dataset') === 'dataset';

export function trendRunSignature(runs) {
  return JSON.stringify(runs.filter(run => datasetRun(run) && run.count && runState(run.count.sampling, run) === 'complete')
    .map(run => run.id).sort());
}

export function loadSampleTrendRows(backend, sampleId, signature) {
  let samples = requests.get(backend);
  if (!samples) requests.set(backend, samples = new Map());
  const cached = samples.get(sampleId);
  if (cached?.signature === signature) return cached.promise;

  const promise = Promise.resolve().then(() => backend.sampleReadings(sampleId)).catch(error => {
    if (samples.get(sampleId)?.promise === promise) samples.delete(sampleId);
    throw error;
  });
  samples.set(sampleId, { signature, promise });
  return promise;
}

export function sampleTrend(runs, notes, rows) {
  const byRun = new Map();
  for (const row of rows) {
    if (!row.runId || row.phase !== 'SAMPLING' || row.unit !== 'mV' || !Number.isInteger(row.elapsed)) continue;
    if (!byRun.has(row.runId)) byRun.set(row.runId, []);
    byRun.get(row.runId).push(row);
  }

  const points = runs.flatMap(run => {
    const day = usbConditions.indexOf(run.condition) - 1;
    if (day < 0 || !datasetRun(run) || notes[run.id]?.invalid) return [];
    const expected = run.samplingSeconds ?? defaultSampling;
    const sampling = byRun.get(run.id)?.filter(row => row.elapsed >= 0 && row.elapsed < expected);
    if (!sampling?.length || missingRanges(sampling, expected).length) return [];
    const delta = peakDelta(sampling.filter(row => Number.isFinite(row.mq5)).sort((a, b) => a.elapsed - b.elapsed), 'mq5');
    return Number.isFinite(delta) ? [{ runId: run.id, day, trial: run.trial, delta }] : [];
  }).sort((a, b) => a.day - b.day);

  const medians = usbConditions.slice(1).flatMap((_, day) => {
    const values = points.filter(point => point.day === day).map(point => point.delta).sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    if (!values.length) return [];
    return [{ day, delta: values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2 }];
  });
  return { points, medians };
}
