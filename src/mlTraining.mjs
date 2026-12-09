import { runFeatures } from './dayZeroReference.mjs';
import { minSamples } from './dayZeroTraining.mjs';
import { classOrder, minSamplesPerClass, supervisedCoverage } from './supervisedModel.mjs';

// The same "enough data?" checks the service makes, so a collection that cannot train yet never wakes it.
export const dayZeroReady = examples => examples.length >= minSamples;

export function supervisedReadiness(examples) {
  const coverage = supervisedCoverage(examples.map(e => ({ label: e.label, run: { sampleId: e.sampleId } })));
  const classes = classOrder.filter(name => coverage[name].samples >= minSamplesPerClass);
  return { coverage, ready: classes.length >= 2 && examples.filter(e => classes.includes(e.label)).length >= 6 };
}

// Features of one finished run: from the cache, else computed once from its readings and saved,
// so no later retrain (or page load) has to read that run's frames again.
export function featureLoader({ cache, loadRows, save }) {
  return async run => {
    if (cache.has(run.id)) return cache.get(run.id);
    const rows = await loadRows(run.id);
    const features = runFeatures(rows);
    if (!features) return null; // not complete: left uncached so a later retrain checks again
    let firmwareStatus = null;
    for (const row of rows) if (row.phase === 'SAMPLING' && row.status) firmwareStatus = row.status;
    const entry = { features, firmwareStatus };
    cache.set(run.id, entry);
    void Promise.resolve(save(run.id, entry)).catch(() => {});
    return entry;
  };
}

// The earliest run of a group that has complete features, so one loaf measured repeatedly cannot outweigh the others.
async function firstComplete(group, featuresFor) {
  for (const run of group) {
    const entry = await featuresFor(run);
    if (entry) return { run, ...entry };
  }
  return null;
}

export async function supervisedExamples(groups, notes, featuresFor) {
  const chosen = (await Promise.all(groups.map(group => firstComplete(group, featuresFor)))).filter(Boolean);
  return chosen.map(({ run, features, firmwareStatus }) => ({
    runId: run.id, sampleId: run.sampleId, label: notes[run.id].label, features, firmwareStatus,
  }));
}

export async function dayZeroExamples(groups, featuresFor) {
  const chosen = (await Promise.all(groups.map(group => firstComplete(group, featuresFor)))).filter(Boolean);
  return chosen.map(({ run, features }) => ({ runId: run.id, sampleId: run.sampleId, features }));
}
