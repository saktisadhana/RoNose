import assert from 'node:assert/strict';
import test from 'node:test';
import { missingRanges, purgeSeconds } from '../src/acquisition.mjs';
import { runFeatures, windowFeatures } from '../src/dayZeroReference.mjs';
import { trainDayZero } from '../src/dayZeroTraining.mjs';
import { createFramer } from '../src/frames.mjs';
import { sensors } from '../src/readings.mjs';

const keys = sensors.map(({ key }) => key);
const second = (elapsed, phase, level, extra = {}) => ({
  time: new Date(Date.UTC(2026, 11, 9, 0, 0, elapsed)).toISOString(), device: 'ronose-usb', unit: 'mV',
  status: elapsed < 30 ? 'Segar' : 'Waspada', values: Object.fromEntries(keys.map(key => [key, level])),
  serial: { session: 7, condition: 'Roti hari ke-0', trial: 1, elapsed, phase }, sample: { id: 'K1', breadType: 'Roti tawar', storageDays: 0 },
  runId: 'run-1', ...extra,
});

function collect(timing) {
  const frames = [];
  const timers = [];
  const framer = createFramer({
    emit: (frame, settles) => { frames.push(frame); settles.forEach(settle => settle?.(true)); },
    timing: () => timing, setTimer: fn => timers.push(fn) && timers.length, clearTimer: () => {},
  });
  return { frames, framer, idle: () => timers.at(-1)?.() };
}

test('a 60 s sampling and 25 s purge become 6 + 3 frames that keep every second', () => {
  const { frames, framer, idle } = collect({ samplingSeconds: 60, mode: 'dataset' });
  let settled = 0;
  for (let t = 0; t < 85; t++) framer.push(second(t, t < 60 ? 'SAMPLING' : 'PURGE', 1000 + t), () => settled++);
  idle(); // the run ended mid-frame
  assert.deepEqual(frames.map(frame => [frame.serial.phase, frame.serial.elapsed, frame.span]), [
    ['SAMPLING', 0, 10], ['SAMPLING', 10, 10], ['SAMPLING', 20, 10], ['SAMPLING', 30, 10], ['SAMPLING', 40, 10], ['SAMPLING', 50, 10],
    ['PURGE', 60, 10], ['PURGE', 70, 10], ['PURGE', 80, 5],
  ]);
  assert.equal(settled, 85, 'each second is confirmed with its frame');
  assert.equal(frames[0].values.mq2, 1005, 'median of 1000–1009, rounded');
  assert.equal(frames[0].time, second(0, 'SAMPLING', 0).time);
  assert.equal(frames[5].status, 'Waspada', 'last status of the frame');
});

test('sampling that is not a multiple of 10 never shares a frame ID with purge', () => {
  const { frames, framer, idle } = collect({ samplingSeconds: 45, mode: 'dataset' });
  for (let t = 0; t < 70; t++) framer.push(second(t, t < 45 ? 'SAMPLING' : 'PURGE', 1000));
  idle();
  const ids = frames.map(frame => `${frame.serial.phase}:${frame.serial.elapsed}:${frame.span}`);
  assert.deepEqual(ids, ['SAMPLING:0:10', 'SAMPLING:10:10', 'SAMPLING:20:10', 'SAMPLING:30:10', 'SAMPLING:40:5', 'PURGE:45:10', 'PURGE:55:10', 'PURGE:65:5']);
  assert.equal(new Set(frames.map(frame => frame.serial.elapsed)).size, frames.length);
});

test('exploration purge starts where the board switched phase', () => {
  const { frames, framer, idle } = collect({ samplingSeconds: 60, mode: 'eksplorasi' });
  for (let t = 0; t < 52; t++) framer.push(second(t, t < 37 ? 'SAMPLING' : 'PURGE', 1000));
  idle();
  assert.deepEqual(frames.map(frame => frame.serial.elapsed), [0, 10, 20, 30, 37, 47]);
});

const frameRows = (rise, runId = 'run-1', sampleId = 'K1') => Array.from({ length: 6 }, (_, i) => ({
  device: 'ronose-usb', source: 'device', breadType: 'Roti tawar', sampleId, runId, unit: 'mV', phase: 'SAMPLING',
  elapsed: i * 10, span: 10, status: 'Segar', ...Object.fromEntries(keys.map(key => [key, i === 5 ? 1000 + rise : 1000])),
}));
const secondRows = rise => Array.from({ length: 60 }, (_, elapsed) => ({
  device: 'ronose-usb', source: 'device', breadType: 'Roti tawar', sampleId: 'K1', runId: 'run-1', unit: 'mV', phase: 'SAMPLING',
  elapsed, ...Object.fromEntries(keys.map(key => [key, elapsed >= 50 ? 1000 + rise : 1000])),
}));

test('frames give the same features as the per-second rows', () => {
  assert.deepEqual(runFeatures(frameRows(120)), runFeatures(secondRows(120)));
  assert.equal(runFeatures(frameRows(120).filter(row => row.elapsed !== 50)), null);
  assert.equal(runFeatures(frameRows(120).map(row => row.elapsed === 0 ? { ...row, span: 7 } : row)), null, 'a short first frame is not used');
  const rows = frameRows(120);
  assert.deepEqual(windowFeatures(rows[3], rows.slice(0, 4)), { kind: 'waiting' });
  assert.equal(windowFeatures(rows[5], rows).kind, 'ready');
});

test('training accepts stored summaries instead of reading frames', async () => {
  const groups = Array.from({ length: 5 }, (_, i) => [{ id: `r${i}`, sampleId: `K${i}` }]);
  const result = await trainDayZero(groups, async id => ({ vector: keys.map(() => 100 + Number(id.slice(1))), status: 'Segar' }));
  assert.equal(result.outcome, 'trained');
  assert.equal(result.model.sampleCount, 5);
});

test('completeness and purge length count seconds inside frames', () => {
  const rows = [...frameRows(0), { phase: 'PURGE', elapsed: 60, span: 10 }, { phase: 'PURGE', elapsed: 70, span: 4 }];
  assert.deepEqual(missingRanges(rows, 60), []);
  assert.deepEqual(missingRanges(rows.filter(row => row.elapsed !== 20), 60), ['20–29']);
  assert.equal(purgeSeconds(rows), 14);
});
