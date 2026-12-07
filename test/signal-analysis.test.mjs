import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as readings from '../src/readings.mjs';
const { prepareSignal } = readings;

const rows = [0, null, 9, 24].map((mq3, index) => ({
  mq3, device: 'fixture-01', time: `2026-12-06T02:${String(index * 15).padStart(2, '0')}:00Z`,
}));
const dataset = { source: 'device', rows, baseline: { mq3: 9 } };

test('baseline subtraction preserves negative, zero, positive and missing readings', () => {
  const signal = prepareSignal(dataset, 'mq3', 'delta');
  assert.deepEqual(signal.points.map(p => p.value), [-9, null, 0, 15]);
  assert.deepEqual(signal.points.map(p => p.raw), [0, null, 9, 24]);
  assert.equal(signal.baselineLine, 0);
  assert.equal(signal.count, 3);
  assert.equal(signal.missing, 1);
  assert.deepEqual([signal.min, signal.max], [-9, 15]);
});

test('raw mode retains an actual zero and uses the stored reference as a separate series', () => {
  const signal = prepareSignal(dataset, 'mq3', 'raw');
  assert.deepEqual(signal.points.map(p => p.value), [0, null, 9, 24]);
  assert.equal(signal.baselineLine, 9);
  assert.ok(signal.ticks.includes(0));
  assert.ok(signal.ticks.at(-1) >= 24);
});

test('missing baseline does not turn raw readings into a zero-referenced delta', () => {
  const signal = prepareSignal({ ...dataset, baseline: null }, 'mq3', 'delta');
  assert.equal(signal.mode, 'raw');
  assert.equal(signal.baselineLine, null);
  assert.deepEqual(signal.points.map(p => p.value), [0, null, 9, 24]);
});

test('null-only signals keep missing markers and no measured span', () => {
  const signal = prepareSignal({ ...dataset, rows: [{ ...rows[0], mq3: null }] }, 'mq3', 'raw');
  assert.equal(signal.count, 0);
  assert.equal(signal.missing, 1);
  assert.equal(signal.min, null);
  assert.equal(signal.max, null);
});

test('six-channel comparison uses one delta scale and one timestamp index without inventing a baseline', () => {
  assert.equal(typeof readings.prepareComparison, 'function', 'The dashboard needs a six-channel comparison model');
  const dataset = {
    source: 'demo', start: '2026-12-06T02:00:00Z', end: '2026-12-06T02:45:00Z',
    rows: [{ ...rows[0], mq2: 15 }, { ...rows[2], mq2: null }, { ...rows[3], mq2: 27 }],
    baseline: { mq3: 9, mq2: 0 },
  };
  const comparison = readings.prepareComparison(dataset, 'delta');
  assert.equal(comparison.channels.length, 6);
  assert.equal(comparison.mode, 'delta');
  assert.ok(comparison.domain[0] <= -9 && comparison.domain[1] >= 27);
  assert.deepEqual(comparison.channels[0].points.map(p => p.value), [-9, null, 0, 15]);
  assert.deepEqual(comparison.channels[1].points.map(p => p.value), [15, null, null, 27]);
  assert.ok(comparison.channels[2].points.every(p => p.value === null));
  assert.equal(comparison.channels[2].baselineLine, null);
  assert.deepEqual(comparison.times, comparison.channels[0].points.map(p => p.time));
});

test('comparison falls back to raw without baselines and does not mix devices', () => {
  assert.equal(typeof readings.prepareComparison, 'function');
  const data = { ...dataset, baseline: null };
  assert.equal(readings.prepareComparison(data, 'delta').mode, 'raw');
  assert.equal(readings.prepareComparison({ ...data, rows: [rows[0], { ...rows[1], device: 'other' }] }, 'raw'), null);
});
