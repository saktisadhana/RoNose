import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFixture } from '../scripts/make_ml_fixture.mjs';
import { localPredict, localTrain } from '../src/localModels.mjs';

test('the in-browser path trains and predicts exactly like the reference the service is checked against', async () => {
  const { supervised, dayZero } = await buildFixture();
  const reply = await localTrain({ supervised: supervised.examples, dayzero: dayZero.examples });
  assert.deepEqual(reply.supervised.model, supervised.expected);

  const { heldOutScores, ...expected } = dayZero.expected;
  const { runs, ...model } = reply.dayzero.model;
  assert.deepEqual(model, expected);
  assert.deepEqual(runs.map(run => run.score), heldOutScores);

  for (const probe of supervised.probes) {
    assert.equal((await localPredict(probe.features, model, reply.supervised.model)).supervised.label, probe.label);
  }
  for (const probe of dayZero.probes) {
    const { dayzero } = await localPredict(probe.features, model, null);
    assert.deepEqual([dayzero.kind, dayzero.score, dayzero.source], [probe.kind, probe.score, 'bundled']);
  }
});

test('too little data answers "short" instead of training', async () => {
  const reply = await localTrain({ supervised: [], dayzero: [{ runId: 'a', sampleId: 'A', features: [0, 0, 0, 0, 0, 0] }] });
  assert.equal(reply.supervised.outcome, 'short');
  assert.deepEqual(reply.dayzero, { outcome: 'short', samples: 1 });
});
