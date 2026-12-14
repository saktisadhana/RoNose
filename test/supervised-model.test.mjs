import assert from 'node:assert/strict';
import test from 'node:test';
import { sensors } from '../src/readings.mjs';
import { predictSupervised, supervisedCandidates, supervisedProgress, trainSupervised } from '../src/supervisedModel.mjs';

const makeRows = (sampleId, runId, rise, status = 'Berjamur', length = 60) => Array.from({ length }, (_, elapsed) => ({
  device: 'ronose-usb', source: 'device', breadType: 'Roti tawar', sampleId, runId, unit: 'mV',
  phase: 'SAMPLING', status, elapsed,
  ...Object.fromEntries(sensors.map(({ key }) => [key, elapsed >= 50 ? 1000 + rise : 1000])),
}));

const makeRun = (id, sampleId, condition, time) => ({
  id, sampleId, condition, time, breadType: 'Roti tawar', mode: 'dataset', samplingSeconds: 60,
});

test('waits until at least two classes have three distinct samples each', async () => {
  const runs = [
    makeRun('s1', 'K1', 'Roti hari ke-0', 't1'),
    makeRun('s2', 'K2', 'Roti hari ke-0', 't2'),
    makeRun('s3', 'K3', 'Roti hari ke-0', 't3'),
    makeRun('m1', 'K1', 'Roti hari ke-4', 't4'),
    makeRun('m2', 'K2', 'Roti hari ke-4', 't5'),
  ];
  const notes = {
    s1: { label: 'Segar' }, s2: { label: 'Segar' }, s3: { label: 'Segar' },
    m1: { label: 'Berjamur' }, m2: { label: 'Berjamur' },
  };
  const progress = supervisedProgress(runs, notes);
  assert.equal(progress.ready, false);
  assert.deepEqual(progress.counts.Segar, { samples: 3, runs: 3 });
  assert.deepEqual(progress.counts.Berjamur, { samples: 2, runs: 2 });
  const groups = supervisedCandidates(runs, notes);
  const res = await trainSupervised(groups, notes, async id => makeRows('K1', id, id.startsWith('s') ? 100 : 700));
  assert.equal(res.outcome, 'short');
  assert.deepEqual(res.coverage.Segar, { samples: 3, runs: 3 });
});

test('a labelled session without 60 s of sampling counts as labelled but not as ready to train', async () => {
  const runs = [makeRun('s1', 'K1', 'Roti hari ke-0', 't1'), makeRun('s2', 'K2', 'Roti hari ke-0', 't2')];
  const notes = { s1: { label: 'Segar' }, s2: { label: 'Segar' } };
  assert.deepEqual(supervisedProgress(runs, notes).counts.Segar, { samples: 2, runs: 2 });
  // A session configured shorter than 60 s can never train, so progress leaves it out up front.
  const brief = [{ ...runs[0], samplingSeconds: 30 }, runs[1]];
  assert.deepEqual(supervisedProgress(brief, notes).counts.Segar, { samples: 1, runs: 1 });
  const rows = { s1: makeRows('K1', 's1', 100), s2: makeRows('K2', 's2', 100, 'Segar', 3) };
  const res = await trainSupervised(supervisedCandidates(runs, notes), notes, async id => rows[id]);
  assert.equal(res.outcome, 'short');
  assert.deepEqual(res.coverage.Segar, { samples: 1, runs: 1 });
});

test('trains logistic classifier across longitudinal loaves and evaluates leave-one-sample-out vs firmware', async () => {
  const runs = [
    makeRun('s1', 'K1', 'Roti hari ke-0', 't1'),
    makeRun('s2', 'K2', 'Roti hari ke-0', 't2'),
    makeRun('s3', 'K3', 'Roti hari ke-1', 't3'),
    makeRun('m1', 'K1', 'Roti hari ke-5', 't4'),
    makeRun('m2', 'K2', 'Roti hari ke-5', 't5'),
    makeRun('m3', 'K3', 'Roti hari ke-5', 't6'),
  ];
  const notes = {
    s1: { label: 'Segar' }, s2: { label: 'Segar' }, s3: { label: 'Segar' },
    m1: { label: 'Berjamur' }, m2: { label: 'Berjamur' }, m3: { label: 'Berjamur' },
  };
  const dataByRun = {
    s1: makeRows('K1', 's1', 90, 'Berjamur'),
    s2: makeRows('K2', 's2', 100, 'Berjamur'),
    s3: makeRows('K3', 's3', 110, 'Segar'),
    m1: makeRows('K1', 'm1', 820, 'Berjamur'),
    m2: makeRows('K2', 'm2', 850, 'Berjamur'),
    m3: makeRows('K3', 'm3', 880, 'Berjamur'),
  };
  const groups = supervisedCandidates(runs, notes);
  const trained = await trainSupervised(groups, notes, async id => dataByRun[id]);
  assert.equal(trained.outcome, 'trained');
  assert.deepEqual(trained.model.classes, ['Segar', 'Berjamur']);
  assert.equal(trained.model.sampleCount, 3);
  assert.equal(trained.model.runCount, 6);
  assert.equal(trained.model.eval.modelFreshFalseAlarm, 0);
  assert.equal(trained.model.eval.firmwareFreshFalseAlarm, 2);
  assert.equal(trained.model.eval.modelMoldMissed, 0);

  const freshProbe = makeRows('K9', 'probe1', 95, 'Berjamur');
  const moldProbe = makeRows('K9', 'probe2', 860, 'Segar');
  assert.deepEqual(predictSupervised(freshProbe.at(-1), freshProbe, trained.model), { kind: 'predicted', label: 'Segar' });
  assert.deepEqual(predictSupervised(moldProbe.at(-1), moldProbe, trained.model), { kind: 'predicted', label: 'Berjamur' });
  assert.deepEqual(predictSupervised(freshProbe[20], freshProbe.slice(0, 21), trained.model), { kind: 'waiting' });
});


test('the bundled guesser knows Segar and Berjamur from the lab workbook and is rebuilt by the script', async () => {
  const { readFileSync } = await import('node:fs');
  const { predictVector } = await import('../src/supervisedModel.mjs');
  const bundled = JSON.parse(readFileSync(new URL('../src/supervisedBundled.json', import.meta.url)));
  assert.deepEqual(bundled.classes, ['Segar', 'Berjamur']);
  assert.equal(bundled.coverage.Segar.samples, 70);
  assert.equal(bundled.coverage.Berjamur.samples, 1);
  assert.equal(bundled.check.freshFalseAlarm, 0);
  // A day-0 style vector from the workbook stays Segar; the first J4 session is the one mold run it catches.
  const vectors = JSON.parse(readFileSync(new URL('../scripts/bundled_supervised_vectors.json', import.meta.url)));
  const j4 = vectors.find(run => run.sampleId === 'J4');
  assert.equal(predictVector(j4.vector, bundled).label, 'Berjamur');
  assert.equal(predictVector(vectors.find(run => run.sampleId === 'K2').vector, bundled).label, 'Segar');
});
