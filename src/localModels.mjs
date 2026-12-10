// In-browser stand-in for the ML service, used when the site is built without VITE_ML_URL.
// Replies have the same shape as /v1/train and /v1/predict, so the hooks do not care which one answered.
import { distance, fitVectors } from './dayZeroReference.mjs';
import { minSamples } from './dayZeroTraining.mjs';
import { predictVector, trainSupervisedExamples } from './supervisedModel.mjs';

function trainDayZeroExamples(examples) {
  if (examples.length < minSamples) return { outcome: 'short', samples: examples.length };
  const { model, heldOutScores } = fitVectors(examples.map(item => item.features));
  const runs = examples.map(({ runId, sampleId }, i) => ({ runId, sampleId, score: heldOutScores[i] }));
  return { outcome: 'trained', model: { ...model, runs } };
}

export async function localTrain({ supervised, dayzero } = {}) {
  const reply = {};
  if (supervised) reply.supervised = trainSupervisedExamples(supervised);
  if (dayzero) reply.dayzero = trainDayZeroExamples(dayzero);
  return reply;
}

export async function localPredict(features, dayZeroModel, supervisedModel) {
  const score = distance(features, dayZeroModel);
  return {
    supervised: supervisedModel ? { label: predictVector(features, supervisedModel).label } : null,
    dayzero: { kind: score <= dayZeroModel.cutoff ? 'similar' : 'different', score, cutoff: dayZeroModel.cutoff, source: dayZeroModel.trainedAt ? 'trained' : 'bundled' },
  };
}
