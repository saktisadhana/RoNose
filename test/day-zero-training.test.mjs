import assert from 'node:assert/strict';
import test from 'node:test';
import { sensors } from '../src/readings.mjs';
import { candidateKey, explainRunTraining, trainDayZero, trainingCandidates } from '../src/dayZeroTraining.mjs';

const rows = (sampleId, runId, rise = 100, length = 60) => Array.from({ length }, (_, elapsed) => ({
  device: 'ronose-usb', source: 'device', breadType: 'Roti tawar', sampleId, runId, unit: 'mV', phase: 'SAMPLING', elapsed,
  ...Object.fromEntries(sensors.map(({ key }) => [key, elapsed >= 50 ? 1000 + rise : 1000])),
}));
const run = (id, sampleId, time, extra = {}) => ({ id, sampleId, time, condition: 'Roti hari ke-0', breadType: 'Roti tawar', mode: 'dataset', ...extra });

test('trains only from day-0 plain bread the observer labelled Segar and kept valid', () => {
  const runs = [run('a', 'K1', '2026-12-08T01:00'), run('b', 'K1', '2026-12-08T00:00'), run('c', 'K2', '2026-12-08T02:00'),
    run('d', 'K3', '2026-12-08T03:00'), run('e', 'K4', '2026-12-08T04:00', { condition: 'Roti hari ke-1' }),
    run('f', 'K5', '2026-12-08T05:00', { breadType: 'Roti gandum' }), run('g', 'K6', '2026-12-08T06:00', { mode: 'eksplorasi' })];
  const notes = { a: { label: 'Segar' }, b: { label: 'Segar' }, c: { label: 'Waspada' }, d: { label: 'Segar', invalid: true },
    e: { label: 'Segar' }, f: { label: 'Segar' }, g: { label: 'Segar' } };
  const groups = trainingCandidates(runs, notes);
  assert.deepEqual(groups.map(group => group.map(item => item.id)), [['b', 'a']]);
  assert.deepEqual(candidateKey(groups), ['a', 'b']);
});

test('uses the earliest complete run per sample and reports a held-out score for each', async () => {
  const groups = Array.from({ length: 5 }, (_, i) => [run(`r${i}a`, `K${i}`, `t${i}a`), run(`r${i}b`, `K${i}`, `t${i}b`)]);
  const loaded = [];
  const result = await trainDayZero(groups, async id => {
    loaded.push(id);
    const [, i, which] = id.match(/r(\d)(\w)/);
    return which === 'a' && i === '0' ? rows(`K${i}`, id, 100, 59) : rows(`K${i}`, id, 98 + Number(i));
  });
  assert.equal(result.outcome, 'trained');
  assert.deepEqual(result.model.runs.map(item => item.runId), ['r0b', 'r1a', 'r2a', 'r3a', 'r4a']);
  assert.ok(result.model.runs.every(item => Number.isFinite(item.score) && item.score <= result.model.cutoff));
  assert.ok(!loaded.includes('r1b'));
});

test('keeps the current model when fewer than five samples are usable', async () => {
  const groups = Array.from({ length: 4 }, (_, i) => [run(`r${i}`, `K${i}`, `t${i}`)]);
  assert.deepEqual(await trainDayZero(groups, async id => rows(`K${id.slice(1)}`, id)), { outcome: 'short', samples: 4, labelled: 4 });
});

test('explains in plain words why a session is used, waiting, or skipped', () => {
  const dayZeroModel = { runs: [{ runId: 'r1', sampleId: 'K1', score: 0.8 }] };
  const supervisedModel = { runs: [{ runId: 'r1', sampleId: 'K1', label: 'Segar' }, { runId: 'r3', sampleId: 'K2', label: 'Waspada' }] };
  const coverage = { Segar: { samples: 4, runs: 4 }, Waspada: { samples: 1, runs: 1 }, Berjamur: { samples: 0, runs: 0 } };
  assert.equal(explainRunTraining(run('c', null, 't'), { label: 'Segar' }), null);
  assert.equal(explainRunTraining(run('r1', 'K1', 't'), { label: 'Segar' }, { dayZeroModel, supervisedModel }).text, 'Dipakai kedua model');
  assert.equal(explainRunTraining(run('r3', 'K2', 't3', { condition: 'Roti hari ke-2' }), { label: 'Waspada' }, { supervisedModel }).text, 'Dipakai penebak label');
  assert.match(explainRunTraining(run('r7', 'K7', 't7'), { label: 'Waspada' }, { coverage }).text, /Waspada perlu 2 roti lagi/);
  assert.match(explainRunTraining(run('r2', 'K1', 't2'), { label: 'Segar' }, { dayZeroModel, coverage }).text, /^Ulangan/);
  assert.match(explainRunTraining(run('r5', 'K4', 't5', { count: { sampling: 42 } }), { label: 'Segar' }).text, /60 dtk/);
  assert.match(explainRunTraining(run('r8', 'K8', 't8', { breadType: ' roti TAWAR ' }), { label: 'Segar' }, { coverage }).text, /^Ulangan/);
  assert.match(explainRunTraining(run('r9', 'K9', 't9', { breadType: 'Roti manis' }), { label: 'Segar' }).text, /bukan roti tawar/);
  assert.match(explainRunTraining(run('r6', 'K5', 't6'), { label: 'Segar', invalid: true }).text, /tidak valid/);
});
