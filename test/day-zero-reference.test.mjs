import assert from 'node:assert/strict';
import test from 'node:test';
import * as readings from '../src/readings.mjs';

const makeRun = (sampleId, rise = 100, runId = sampleId, overrides = {}) => Array.from({ length: 60 }, (_, elapsed) => ({
  device: 'ronose-usb', source: 'device', breadType: 'Roti tawar', sampleId, runId, unit: 'mV',
  phase: 'SAMPLING', status: 'Berjamur', elapsed, ...Object.fromEntries(readings.sensors.map(({ key }) => [key, elapsed >= 50 ? 1000 + rise : 1000])),
  ...overrides,
}));

test('a learned reference matches similar responses and flags a shifted response without changing device labels', async () => {
  const { fitReferenceModel, compareWithReference } = await import('../src/dayZeroReference.mjs');
  const { model } = fitReferenceModel([98, 99, 100, 101, 102].map((rise, i) => makeRun(`K${i}`, rise)));
  const match = makeRun('M1', 100);
  const shifted = makeRun('M2', 900).map(row => ({ ...row, status: 'Segar' }));
  assert.equal(compareWithReference(match.at(-1), match, model).kind, 'similar');
  assert.equal(compareWithReference(shifted.at(-1), shifted, model).kind, 'different');
  assert.equal(match.at(-1).status, 'Berjamur');
  assert.equal(shifted.at(-1).status, 'Segar');
});

test('awaits a complete 60-second window, never using purge or borrowing a row from another run', async () => {
  const { fitReferenceModel, compareWithReference } = await import('../src/dayZeroReference.mjs');
  const { model } = fitReferenceModel(Array.from({ length: 5 }, (_, i) => makeRun(`K${i}`)));
  const rows = makeRun('K7');
  assert.equal(compareWithReference(rows[58], rows.slice(0, 59), model).kind, 'waiting');
  const missing = rows.filter(row => row.elapsed !== 12);
  assert.equal(compareWithReference(rows.at(-1), [...missing, makeRun('K8')[12]], model).kind, 'incomplete');
  assert.equal(compareWithReference(rows.at(-1), [...missing, { ...rows[12], phase: 'PURGE' }], model).kind, 'incomplete');
  assert.equal(compareWithReference(rows.at(-1), [...rows, rows[12]], model).kind, 'incomplete');
  const purge = { ...rows.at(-1), phase: 'PURGE', elapsed: 60, mq3: 6000 };
  assert.deepEqual(compareWithReference(purge, [...rows, purge], model), compareWithReference(rows.at(-1), rows, model));
  assert.equal(compareWithReference(purge, [purge], model).kind, 'incomplete');
});

test('does not score demo, controls, other bread/device/units, or a window with a missing channel', async () => {
  const { fitReferenceModel, compareWithReference } = await import('../src/dayZeroReference.mjs');
  const { model } = fitReferenceModel(Array.from({ length: 5 }, (_, i) => makeRun(`K${i}`)));
  for (const overrides of [{ source: 'demo' }, { sampleId: null }, { runId: null }, { breadType: 'Roti gandum' }, { device: 'ronose-blynk-usb' }, { unit: 'ADC' }]) {
    const rows = makeRun('X1', 100, 'x-run', overrides);
    assert.equal(compareWithReference(rows.at(-1), rows, model), null);
  }
  const rows = makeRun('X1');
  rows[29].mq3 = null;
  assert.equal(compareWithReference(rows.at(-1), rows, model).kind, 'incomplete');
});

test('rejects repeated sample IDs and insufficient reference samples', async () => {
  const { fitReferenceModel } = await import('../src/dayZeroReference.mjs');
  assert.throws(() => fitReferenceModel([makeRun('K1')]), /distinct/);
  assert.throws(() => fitReferenceModel(Array.from({ length: 5 }, (_, i) => makeRun('K1', 100, `run${i}`))), /distinct/);
});
