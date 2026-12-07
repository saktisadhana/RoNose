import { usbConditions, validSample } from './sampleMeta.mjs';

// Firmware V1–V4 always sample for 60 s. V5 reports its own sampling length.
export const defaultSampling = 60;
export const maxSeriesNumber = 999999999;
export const runModes = ['dataset', 'eksplorasi'];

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
  const timing = { mode, samplingSeconds };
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
  const seen = new Set(rows.filter(row => row.phase !== 'PURGE').map(row => row.elapsed));
  const ranges = [];
  for (let i = 0; i < samplingSeconds; i++) {
    if (seen.has(i)) continue;
    const start = i;
    while (i + 1 < samplingSeconds && !seen.has(i + 1)) i++;
    ranges.push(start === i ? String(i) : `${start}–${i}`);
  }
  return ranges;
}

export const purgeSeconds = rows => rows.filter(row => row.phase === 'PURGE').length;

// Peak rise of one channel over its first sampling reading: a per-run summary for trends across days.
export function peakDelta(rows, key) {
  const sampling = rows.filter(row => row.phase !== 'PURGE' && row[key] != null);
  if (!sampling.length) return null;
  return Math.max(...sampling.map(row => row[key])) - sampling[0][key];
}
