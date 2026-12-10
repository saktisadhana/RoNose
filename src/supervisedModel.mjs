import { runFeatures, windowFeatures } from './dayZeroReference.mjs';
import { isPlainBread } from './sampleMeta.mjs';

export const classOrder = ['Segar', 'Waspada', 'Berjamur'];
export const minSamplesPerClass = 3;
const featureCount = 6;
const stdFloor = 50;

const eligibleRun = (run, note) => run.mode !== 'eksplorasi' && isPlainBread(run.breadType)
  && Boolean(run.sampleId) && (run.samplingSeconds ?? 60) >= 60 && classOrder.includes(note?.label) && !note.invalid;

// Group usable plain-bread runs by (sampleId, condition), oldest first, so repeating the same
// loaf on the same observation day cannot outweigh other loaves.
export function supervisedCandidates(runs, notes) {
  const groups = new Map();
  const valid = runs.filter(run => eligibleRun(run, notes[run.id]))
    .sort((a, b) => a.time.localeCompare(b.time));
  for (const run of valid) {
    const key = `${run.sampleId}\0${run.condition}`;
    groups.set(key, [...groups.get(key) ?? [], run]);
  }
  return [...groups.values()];
}

export const supervisedCandidateKey = groups => groups.flat().map(run => run.id).sort();

export function supervisedProgress(runs = [], notes = {}) {
  const byClass = Object.fromEntries(classOrder.map(name => [name, { samples: new Set(), runs: 0 }]));
  for (const run of runs) {
    const note = notes[run.id];
    if (!eligibleRun(run, note)) continue;
    byClass[note.label].samples.add(run.sampleId);
    byClass[note.label].runs += 1;
  }
  const counts = Object.fromEntries(classOrder.map(name => [name, {
    samples: byClass[name].samples.size,
    runs: byClass[name].runs,
  }]));
  const readyClasses = classOrder.filter(name => counts[name].samples >= minSamplesPerClass);
  return { counts, readyClasses, ready: readyClasses.length >= 2 };
}

// Per-class count of sessions that actually yield 60 s features, i.e. what training can use.
export function supervisedCoverage(chosen) {
  return Object.fromEntries(classOrder.map(name => {
    const items = chosen.filter(item => item.label === name);
    return [name, { samples: new Set(items.map(item => item.run.sampleId)).size, runs: items.length }];
  }));
}

function softmax(logits) {
  const peak = Math.max(...logits);
  const exps = logits.map(value => Math.exp(value - peak));
  const total = exps.reduce((sum, value) => sum + value, 0);
  return exps.map(value => value / total);
}

function fitLogistic(examples, classes) {
  const count = examples.length;
  const mean = Array.from({ length: featureCount }, (_, j) =>
    examples.reduce((sum, item) => sum + item.vector[j], 0) / count);
  const std = mean.map((center, j) => Math.max(
    stdFloor,
    Math.hypot(...examples.map(item => item.vector[j] - center)) / Math.sqrt(count),
  ));
  const scaled = examples.map(item => ({
    z: item.vector.map((value, j) => (value - mean[j]) / std[j]),
    target: classes.indexOf(item.label),
  }));
  const classCount = classes.length;
  const weights = Array(classCount * featureCount).fill(0);
  const bias = Array(classCount).fill(0);
  const lambda = 0.5;
  const lr = 0.25;

  for (let step = 0; step < 300; step++) {
    const gradW = Array(classCount * featureCount).fill(0);
    const gradB = Array(classCount).fill(0);
    for (const { z, target } of scaled) {
      const logits = classes.map((_, c) => bias[c] + z.reduce((sum, value, j) => sum + weights[c * featureCount + j] * value, 0));
      const probs = softmax(logits);
      for (let c = 0; c < classCount; c++) {
        const diff = (probs[c] - (c === target ? 1 : 0)) / count;
        gradB[c] += diff;
        for (let j = 0; j < featureCount; j++) gradW[c * featureCount + j] += diff * z[j];
      }
    }
    for (let c = 0; c < classCount; c++) {
      bias[c] -= lr * gradB[c];
      for (let j = 0; j < featureCount; j++) {
        const idx = c * featureCount + j;
        weights[idx] -= lr * (gradW[idx] + (lambda / count) * weights[idx]);
      }
    }
  }
  return { classes, mean, std, weights, bias };
}

export function predictVector(vector, model) {
  const z = vector.map((value, j) => (value - model.mean[j]) / model.std[j]);
  const logits = model.classes.map((_, c) => model.bias[c] + z.reduce((sum, value, j) => sum + model.weights[c * featureCount + j] * value, 0));
  const probs = softmax(logits);
  let best = 0;
  for (let i = 1; i < probs.length; i++) if (probs[i] > probs[best]) best = i;
  return { label: model.classes[best], probability: probs[best] };
}

export async function trainSupervised(groups, notes, load) {
  const chosen = (await Promise.all(groups.map(async group => {
    for (const run of group) {
      const rows = await load(run.id);
      const vector = runFeatures(rows);
      if (!vector) continue;
      let firmwareStatus = null;
      for (const row of rows) if (row.phase === 'SAMPLING' && row.status) firmwareStatus = row.status;
      return { run, label: notes[run.id].label, vector, firmwareStatus };
    }
    return null;
  }))).filter(Boolean);
  return trainChosen(chosen);
}

// The same training from ready-made feature vectors, as the ML service receives them (used when no service is set).
export const trainSupervisedExamples = examples => trainChosen(examples.map(item => ({
  run: { id: item.runId, sampleId: item.sampleId }, label: item.label, vector: item.features, firmwareStatus: item.firmwareStatus,
})));

function trainChosen(chosen) {
  const coverage = supervisedCoverage(chosen);
  const classes = classOrder.filter(name => coverage[name].samples >= minSamplesPerClass);
  const usable = chosen.filter(item => classes.includes(item.label));
  if (classes.length < 2 || usable.length < 6) {
    return { outcome: 'short', classes, usable: usable.length, coverage };
  }

  const fitted = fitLogistic(usable, classes);
  const sampleIds = [...new Set(usable.map(item => item.run.sampleId))];
  let modelCorrect = 0, firmwareCorrect = 0;
  let freshTotal = 0, modelFreshFalseAlarm = 0, firmwareFreshFalseAlarm = 0;
  let moldTotal = 0, modelMoldMissed = 0, firmwareMoldMissed = 0;

  for (const heldOutSample of sampleIds) {
    const trainSet = usable.filter(item => item.run.sampleId !== heldOutSample);
    const testSet = usable.filter(item => item.run.sampleId === heldOutSample);
    const fold = fitLogistic(trainSet, classes);
    for (const item of testSet) {
      const predicted = predictVector(item.vector, fold).label;
      if (predicted === item.label) modelCorrect += 1;
      if (item.firmwareStatus === item.label) firmwareCorrect += 1;
      if (item.label === 'Segar') {
        freshTotal += 1;
        if (predicted !== 'Segar') modelFreshFalseAlarm += 1;
        if (item.firmwareStatus && item.firmwareStatus !== 'Segar') firmwareFreshFalseAlarm += 1;
      }
      if (item.label === 'Berjamur') {
        moldTotal += 1;
        if (predicted !== 'Berjamur') modelMoldMissed += 1;
        if (item.firmwareStatus && item.firmwareStatus !== 'Berjamur') firmwareMoldMissed += 1;
      }
    }
  }

  return {
    outcome: 'trained',
    model: {
      version: 'supervised-v1',
      ...fitted,
      sampleCount: sampleIds.length,
      runCount: usable.length,
      eval: {
        total: usable.length, modelCorrect, firmwareCorrect,
        freshTotal, modelFreshFalseAlarm, firmwareFreshFalseAlarm,
        moldTotal, modelMoldMissed, firmwareMoldMissed, coverage,
      },
      runs: usable.map(({ run, label }) => ({ runId: run.id, sampleId: run.sampleId, label })),
    },
  };
}

export function predictSupervised(entry, rows, model) {
  if (!model) return null;
  const extracted = windowFeatures(entry, rows);
  if (!extracted) return null;
  if (extracted.kind !== 'ready') return extracted;
  const { label } = predictVector(extracted.vector, model);
  return { kind: 'predicted', label };
}

