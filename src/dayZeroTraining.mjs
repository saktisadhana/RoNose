import { fitReferenceModel, runFeatures } from './dayZeroReference.mjs';
import { isPlainBread } from './sampleMeta.mjs';

export const minSamples = 5;

// Training data is what the observer confirmed: day-0 plain bread labelled Segar and not marked invalid.
const freshDayZero = (run, note) => run.mode !== 'eksplorasi' && run.condition === 'Roti hari ke-0' && isPlainBread(run.breadType)
  && Boolean(run.sampleId) && note?.label === 'Segar' && !note.invalid;

// Labelled runs grouped by sample, oldest first.
export function trainingCandidates(runs, notes) {
  const groups = new Map();
  for (const run of runs.filter(run => freshDayZero(run, notes[run.id])).sort((a, b) => a.time.localeCompare(b.time))) {
    groups.set(run.sampleId, [...groups.get(run.sampleId) ?? [], run]);
  }
  return [...groups.values()];
}

// The labelled run IDs a model was trained from; an unchanged list means nothing new to learn.
export const candidateKey = groups => groups.flat().map(run => run.id).sort();

// Uses the earliest complete run of each sample, so a sample measured many times cannot outweigh the others.
export async function trainDayZero(groups, load) {
  const chosen = (await Promise.all(groups.map(async group => {
    for (const run of group) {
      const rows = await load(run.id);
      if (runFeatures(rows)) return { run, rows };
    }
    return null;
  }))).filter(Boolean);
  if (chosen.length < minSamples) return { outcome: 'short', samples: chosen.length, labelled: groups.length };
  const { model, heldOutScores } = fitReferenceModel(chosen.map(({ rows }) => rows));
  return { outcome: 'trained', model: { ...model, runs: chosen.map(({ run }, i) => ({ runId: run.id, sampleId: run.sampleId, score: heldOutScores[i] })) } };
}

// One short line per labelled session: is it used by a model, waiting, or skipped and why.
// Model names follow the question each answers: "penebak label" (3 classes) and "pemeriksa kemiripan" (day 0).
export function explainRunTraining(run, note, { dayZeroModel, supervisedModel, coverage } = {}) {
  if (!run?.sampleId) return null;
  if (note?.invalid) return { tone: 'muted', text: 'Tidak dipakai ML · ditandai tidak valid' };
  if (!note?.label) return null;
  if (run.mode === 'eksplorasi') return { tone: 'muted', text: 'Tidak dipakai ML · sesi eksplorasi' };
  if (!isPlainBread(run.breadType)) return { tone: 'muted', text: 'Tidak dipakai ML · bukan roti tawar' };
  if ((run.samplingSeconds ?? 60) < 60 || (run.count && run.count.sampling < 60)) {
    return { tone: 'warn', text: 'Tidak dipakai ML · sampling kurang dari 60 dtk' };
  }
  const inDayZero = Boolean(dayZeroModel?.runs?.some(item => item.runId === run.id));
  const inSupervised = Boolean(supervisedModel?.runs?.some(item => item.runId === run.id));
  if (inDayZero && inSupervised) return { tone: 'ok', text: 'Dipakai kedua model' };
  if (inSupervised) return { tone: 'ok', text: 'Dipakai penebak label' };
  if (inDayZero) return { tone: 'ok', text: 'Dipakai pemeriksa kemiripan' };
  const ready = coverage?.[note.label]?.samples ?? 0;
  if (ready < 3) return { tone: 'info', text: `Menunggu · label ${note.label} perlu ${3 - ready} roti lagi` };
  return { tone: 'info', text: 'Ulangan · sesi pertama roti ini di hari yang sama yang dipakai' };
}
