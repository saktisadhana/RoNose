import { fitReferenceModel, runFeatures } from './dayZeroReference.mjs';

export const minSamples = 5;

// Training data is what the observer confirmed: day-0 plain bread labelled Segar and not marked invalid.
const freshDayZero = (run, note) => run.mode !== 'eksplorasi' && run.condition === 'Roti hari ke-0' && run.breadType === 'Roti tawar'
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

// Explains how a session's manual observer label feeds into ML training, or why it was skipped.
export function explainRunTraining(run, note, { dayZeroModel, supervisedModel } = {}) {
  if (!run?.sampleId) return null;
  if (note?.invalid) return { tone: 'muted', text: 'Dilewati ML: ditandai tidak valid' };
  if (!note?.label) return null;
  if (run.mode === 'eksplorasi') return { tone: 'muted', text: 'Dilewati ML: sesi eksplorasi' };
  if (run.breadType !== 'Roti tawar') return { tone: 'muted', text: 'Dilewati ML: khusus roti tawar' };
  const expected = run.samplingSeconds ?? 60;
  if (expected < 60 || (run.count && run.count.sampling < 60)) {
    return { tone: 'warn', text: 'Dilewati ML: butuh 60 dtk sampling' };
  }
  const inDayZero = Boolean(dayZeroModel?.runs?.some(item => item.runId === run.id));
  const inSupervised = Boolean(supervisedModel?.runs?.some(item => item.runId === run.id));
  if (inDayZero && inSupervised) return { tone: 'ok', text: 'Dipakai acuan hari ke-0 & model 3-kelas' };
  if (inDayZero) return { tone: 'ok', text: 'Dipakai acuan hari ke-0 (antrean 3-kelas)' };
  if (inSupervised) {
    if (note.label === 'Segar' && run.condition === 'Roti hari ke-0' && dayZeroModel?.runs?.some(item => item.sampleId === run.sampleId)) {
      return { tone: 'ok', text: `Dipakai model 3-kelas (ulangan ${run.sampleId})` };
    }
    return { tone: 'ok', text: 'Dipakai model 3-kelas' };
  }
  if (note.label === 'Segar' && run.condition === 'Roti hari ke-0') {
    if (dayZeroModel?.runs?.some(item => item.sampleId === run.sampleId)) {
      return { tone: 'muted', text: `Ulangan ${run.sampleId} (sesi awal sudah dipakai)` };
    }
    return { tone: 'info', text: 'Siap dilatih (butuh minimal 5 sampel hari ke-0)' };
  }
  if (note.label === 'Segar') return { tone: 'info', text: 'Antrean model 3-kelas (bukan hari ke-0)' };
  return { tone: 'info', text: `Antrean model 3-kelas (${note.label})` };
}
