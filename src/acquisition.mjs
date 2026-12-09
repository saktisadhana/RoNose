import { usbConditions, validSample } from './sampleMeta.mjs';

// Firmware V1–V4 always sample for 60 s. V5 reports its own sampling length.
export const defaultSampling = 60;
export const maxSeriesNumber = 999999999;
export const runModes = ['dataset', 'eksplorasi'];
// The board still measures every second; Firestore stores one frame (median) per 10 seconds.
export const frameSeconds = 10;
// Seconds a stored row covers: older per-second rows have no span.
export const rowSeconds = row => (Number.isInteger(row?.span) && row.span > 0 ? row.span : 1);

const baselineKeys = ['mq2', 'mq3', 'mq4', 'mq5', 'mq8', 'mq9'];
const validBaseline = value => Boolean(value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === baselineKeys.length
  && baselineKeys.every(key => Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= 6144));
const validFwBuild = value => typeof value === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(value);

export function planReservation(draft, { series, sample, run }) {
  if (run) return { run };
  const { condition, trial } = draft;
  const mode = draft.mode ?? 'dataset';
  const samplingSeconds = draft.samplingSeconds ?? defaultSampling;
  if (!usbConditions.includes(condition) || !Number.isInteger(trial) || trial < 1 || trial > 999) {
    throw Error('Periksa kondisi pengamatan dan ulangan.');
  }
  if (!runModes.includes(mode) || !Number.isInteger(samplingSeconds) || samplingSeconds < 10 || samplingSeconds > 600) {
    throw Error('Periksa mode sesi dan durasi sampling.');
  }
  const extra = {};
  if (draft.baseline != null) {
    if (!validBaseline(draft.baseline)) throw Error('Periksa nilai baseline.');
    extra.baseline = { ...draft.baseline };
  }
  if (draft.fwBuild != null) {
    if (!validFwBuild(draft.fwBuild)) throw Error('Periksa penanda build firmware.');
    extra.fwBuild = draft.fwBuild;
  }
  const timing = { mode, samplingSeconds, frameSeconds, ...extra };
  if (condition === usbConditions[0]) {
    return { run: { sampleId: null, condition, trial, breadType: null, storageDays: null, ...timing } };
  }
  if (draft.sampleId && !sample) throw Error('Sampel tidak ditemukan.');
  if (!draft.sampleId && (!series || series.next > maxSeriesNumber)) throw Error('Atur seri ID sampel sebelum memulai.');
  const sampleId = draft.sampleId || `${series.prefix}${series.next}`;
  const breadType = sample ? sample.breadType : draft.breadType;
  const { storageDays } = draft;
  if (!validSample({ id: sampleId, breadType, storageDays }, condition)) throw Error('Periksa jenis roti dan lama penyimpanan.');
  const metadata = { sampleId, condition, trial, breadType, storageDays, ...timing };
  return sample ? { run: metadata } : { run: metadata, newSample: { breadType }, next: series.next + 1 };
}

// Completeness counts sampling frames only: purge length varies when it ends on sensor recovery.
export function runState(samplingCount, run = {}) {
  if (run.mode === 'eksplorasi') return samplingCount ? 'explore' : 'none';
  const expected = run.samplingSeconds ?? defaultSampling;
  return samplingCount === 0 ? 'none' : samplingCount >= expected ? 'complete' : 'partial';
}

export function missingRanges(rows, samplingSeconds = defaultSampling) {
  const seen = new Set(rows.filter(row => row.phase !== 'PURGE')
    .flatMap(row => Array.from({ length: rowSeconds(row) }, (_, i) => row.elapsed + i)));
  const ranges = [];
  for (let i = 0; i < samplingSeconds; i++) {
    if (seen.has(i)) continue;
    const start = i;
    while (i + 1 < samplingSeconds && !seen.has(i + 1)) i++;
    ranges.push(start === i ? String(i) : `${start}–${i}`);
  }
  return ranges;
}

export const purgeSeconds = rows => rows.filter(row => row.phase === 'PURGE').reduce((sum, row) => sum + rowSeconds(row), 0);

// Peak rise of one channel over its first sampling reading: a per-run summary for trends across days.
export function peakDelta(rows, key) {
  const sampling = rows.filter(row => row.phase !== 'PURGE' && row[key] != null);
  if (!sampling.length) return null;
  return Math.max(...sampling.map(row => row[key])) - sampling[0][key];
}
