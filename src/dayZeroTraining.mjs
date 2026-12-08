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
