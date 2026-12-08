import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadSampleTrendRows, sampleTrend, trendRunSignature } from '../src/sampleTrend.mjs';

const run = (id, day, extra) => ({ id, mode: 'dataset', samplingSeconds: 3, condition: `Roti hari ke-${day}`, storageDays: 71, ...extra });
const readings = (id, points) => points.map((mq5, elapsed) => ({ runId: id, phase: 'SAMPLING', elapsed, mq5, unit: 'mV' }));

test('plots one MQ-5 peak per complete valid dataset run and takes the median by observation day', () => {
  const runs = [run('c', 3), run('a', 1), run('b', 1), run('explore', 1, { mode: 'eksplorasi' }),
    run('invalid', 2), run('partial', 2), run('missing-second', 4), run('missing-mq5', 5), run('adc', 6), run('unknown-day', 8)];
  const rows = [
    ...readings('a', [10, 30, 15]).reverse(), { runId: 'a', phase: 'PURGE', elapsed: 3, mq5: 500, unit: 'mV' },
    ...readings('b', [15, 20, 55]), ...readings('c', [70, 50, 0]), ...readings('explore', [1, 2, 3]),
    ...readings('invalid', [1, 2, 3]), ...readings('partial', [5, 4]),
    ...readings('missing-second', [1, 2, 3]).map(row => ({ ...row, elapsed: row.elapsed === 2 ? 1 : row.elapsed })),
    ...readings('missing-mq5', [null, null, null]), ...readings('adc', [1, 2, 3]).map(row => ({ ...row, unit: 'ADC' })),
    ...readings('unknown-day', [1, 2, 3]), ...readings('unlisted', [1, 2, 3]), ...readings(null, [1, 2, 3]),
  ];
  const result = sampleTrend(runs, { invalid: { invalid: true } }, rows);
  assert.deepEqual(result.points.map(({ runId, day, delta }) => [runId, day, delta]), [['a', 1, 20], ['b', 1, 40], ['c', 3, 0]]);
  assert.deepEqual(result.medians, [{ day: 1, delta: 30 }, { day: 3, delta: 0 }]);
});

test('shares a single sample request across runs and refreshes when a run completes', async () => {
  const calls = [];
  const backend = { sampleReadings: async id => { calls.push(id); return { rows: [], capped: false }; } };
  const completed = [{ ...run('a', 0), count: { sampling: 3 } }];
  const partial = { ...run('b', 7), count: { sampling: 2 } };
  const load = (sample, runs) => loadSampleTrendRows(backend, sample, trendRunSignature(runs));
  const first = load('H1', completed);
  assert.equal(load('H1', [partial, ...completed]), first);
  await first;
  await load('H2', []);
  await load('H1', [...completed, { ...partial, count: { sampling: 3 } }]);
  assert.deepEqual(calls, ['H1', 'H2', 'H1']);
});

test('lets a failed sample request be retried', async () => {
  const results = [Error('offline'), { rows: [], capped: false }];
  const backend = { async sampleReadings() { const next = results.shift(); if (next instanceof Error) throw next; return next; } };
  await assert.rejects(loadSampleTrendRows(backend, 'H1', trendRunSignature([])), /offline/);
  assert.deepEqual(await loadSampleTrendRows(backend, 'H1', trendRunSignature([])), { rows: [], capped: false });
});
