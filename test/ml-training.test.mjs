import assert from 'node:assert/strict';
import test from 'node:test';
import { sensors } from '../src/readings.mjs';
import { dayZeroExamples, featureLoader, supervisedExamples } from '../src/mlTraining.mjs';

const rowsFor = (runId, rise, length = 60, status = 'Waspada') => Array.from({ length }, (_, elapsed) => ({
  device: 'ronose-usb', source: 'device', breadType: 'Roti tawar', sampleId: 'K1', runId, unit: 'mV',
  phase: 'SAMPLING', status, elapsed,
  ...Object.fromEntries(sensors.map(({ key }) => [key, elapsed >= 50 ? 1000 + rise : 1000])),
}));

function setup(rowsById) {
  const calls = { load: [], save: [] };
  const cache = new Map();
  const featuresFor = featureLoader({
    cache,
    loadRows: async id => { calls.load.push(id); return rowsById[id]; },
    save: async (id, entry) => { calls.save.push([id, entry]); },
  });
  return { calls, cache, featuresFor };
}

test('features are computed from readings once, saved, then served from the cache', async () => {
  const { calls, featuresFor } = setup({ r1: rowsFor('r1', 120) });
  const first = await featuresFor({ id: 'r1' });
  assert.deepEqual(first.features, Array(6).fill(120));
  assert.equal(first.firmwareStatus, 'Waspada');
  await featuresFor({ id: 'r1' });
  assert.deepEqual(calls.load, ['r1']);
  assert.equal(calls.save.length, 1);
});

test('an incomplete run is neither cached nor saved, so it is checked again later', async () => {
  const { calls, cache, featuresFor } = setup({ r1: rowsFor('r1', 120, 30) });
  assert.equal(await featuresFor({ id: 'r1' }), null);
  assert.equal(await featuresFor({ id: 'r1' }), null);
  assert.deepEqual(calls.load, ['r1', 'r1']);
  assert.equal(cache.size + calls.save.length, 0);
});

test('a failed save does not fail the retrain', async () => {
  const featuresFor = featureLoader({ cache: new Map(), loadRows: async () => rowsFor('r1', 5), save: async () => { throw Error('kuota'); } });
  assert.equal((await featuresFor({ id: 'r1' })).features[0], 5);
});

test('the earliest complete run of each loaf becomes its example, with the observer label', async () => {
  const { featuresFor } = setup({ short: rowsFor('short', 10, 30), a: rowsFor('a', 100), b: rowsFor('b', 300), c: rowsFor('c', 50) });
  const groups = [
    [{ id: 'short', sampleId: 'K1' }, { id: 'a', sampleId: 'K1' }, { id: 'b', sampleId: 'K1' }],
    [{ id: 'c', sampleId: 'K2' }],
  ];
  const notes = { short: { label: 'Segar' }, a: { label: 'Waspada' }, b: { label: 'Berjamur' }, c: { label: 'Segar' } };
  const supervised = await supervisedExamples(groups, notes, featuresFor);
  assert.deepEqual(supervised.map(e => [e.runId, e.sampleId, e.label, e.features[0]]), [['a', 'K1', 'Waspada', 100], ['c', 'K2', 'Segar', 50]]);
  assert.deepEqual(await dayZeroExamples(groups, featuresFor), [
    { runId: 'a', sampleId: 'K1', features: Array(6).fill(100) },
    { runId: 'c', sampleId: 'K2', features: Array(6).fill(50) },
  ]);
});
