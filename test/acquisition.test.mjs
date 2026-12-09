import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missingRanges, planReservation, runState } from '../src/acquisition.mjs';
import { exportCsv } from '../src/dataFormat.mjs';

const draft = { sampleId: '', breadType: 'Roti tawar', storageDays: 2, condition: 'Roti hari ke-2', trial: 1 };

test('new samples reserve the next ID, existing samples retain their ID and type', () => {
  const { run, newSample, next } = planReservation(draft, { series: { prefix: 'H', next: 201 } });
  assert.equal(run.sampleId, 'H201');
  assert.deepEqual(newSample, { breadType: 'Roti tawar' });
  assert.equal(next, 202);
  const existing = planReservation({ ...draft, condition: 'Roti hari ke-3', storageDays: 3, sampleId: 'H201', breadType: null }, { sample: newSample });
  assert.equal(existing.run.sampleId, 'H201');
  assert.equal(existing.run.breadType, 'Roti tawar');
  assert.equal(existing.run.storageDays, 3);
  assert.equal(existing.newSample, undefined);
  assert.throws(() => planReservation({ ...draft, sampleId: 'H201' }, {}), /tidak ditemukan/);
  assert.throws(() => planReservation(draft, {}), /seri/i);
});

test('controls have no bread ID, and a retry reuses its committed run', () => {
  const result = planReservation({ ...draft, condition: 'Udara bersih (kontrol)' }, {});
  assert.deepEqual(result.run, { sampleId: null, condition: 'Udara bersih (kontrol)', trial: 1, breadType: null, storageDays: null,
    mode: 'dataset', samplingSeconds: 60, frameSeconds: 10 });
  assert.equal(planReservation({}, { run: result.run }).run, result.run);
  const baseline = { mq2: 200, mq3: 310, mq4: 150, mq5: 180, mq8: 410, mq9: 290 };
  const withAudit = planReservation({ ...draft, baseline, fwBuild: 'v5-freshmax-1' }, { series: { prefix: 'H', next: 1 } });
  assert.deepEqual(withAudit.run.baseline, baseline);
  assert.equal(withAudit.run.fwBuild, 'v5-freshmax-1');
  assert.throws(() => planReservation({ ...draft, baseline: { mq2: -1 } }, { series: { prefix: 'H', next: 1 } }), /baseline/i);
  assert.throws(() => planReservation({ ...draft, fwBuild: 'bad build!' }, { series: { prefix: 'H', next: 1 } }), /build/i);
});

test('review states and missing elapsed ranges use confirmed positions', () => {
  assert.deepEqual([0, 59, 60].map(count => runState(count)), ['none', 'partial', 'complete'], 'purge length does not decide completeness');
  assert.equal(runState(90, { samplingSeconds: 120 }), 'partial');
  assert.equal(runState(5, { mode: 'eksplorasi' }), 'explore');
  const rows = [0, 3, 3, 59].map(elapsed => ({ elapsed, phase: 'SAMPLING' })).concat({ elapsed: 60, phase: 'PURGE' });
  assert.deepEqual(missingRanges(rows), ['1–2', '4–58']);
  assert.deepEqual(missingRanges(rows, 62), ['1–2', '4–58', '60–61'], 'a purge row never fills a sampling second');
});

test('CSV preserves zero, nulls and run identity without evaluating text as a formula', () => {
  const csv = exportCsv([{ breadType: '=HYPERLINK("a")', runId: 'run', mq3: 0, mq2: null }]);
  const [header, row] = csv.split('\r\n');
  assert.match(header, /storageDays,runId,span$/);
  assert.match(row, /^,,,,0,,/);
  assert.match(row, /"'=HYPERLINK\(""a""\)"/, 'dangerous text is prefixed before CSV quoting');
  assert.match(row, /,run,$/);
});
