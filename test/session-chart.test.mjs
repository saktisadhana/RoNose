import assert from 'node:assert/strict';
import { test } from 'node:test';
import { laneDomain, laneSegments, nearestPoint, secondTicks, sessionPoints } from '../src/sessionChart.mjs';

const keys = ['mq3', 'mq2'];
const frame = (elapsed, phase, mq3, extra = {}) => ({ elapsed, phase, span: 10, status: 'Segar', mq3, mq2: mq3 + 100, ...extra });

test('frames become ordered points with the sampling/purge boundary where purge frames begin', () => {
  const rows = [frame(60, 'PURGE', 2300), frame(0, 'SAMPLING', 2400), frame(10, 'SAMPLING', 2450), frame(50, 'SAMPLING', 2500), frame(20, 'SAMPLING', 2460)];
  const series = sessionPoints(rows, keys);
  assert.deepEqual(series.points.map(point => point.elapsed), [0, 10, 20, 50, 60]);
  assert.equal(series.purgeAt, 60);
  assert.equal(series.samplingEnd, 60);
  assert.equal(series.end, 60);
  assert.equal(series.step, 10);
});

test('a missing frame breaks the line instead of being bridged, and a missing reading is not a zero', () => {
  const rows = [frame(0, 'SAMPLING', 2400), frame(10, 'SAMPLING', 2410), frame(40, 'SAMPLING', 2420), frame(50, 'SAMPLING', null)];
  const lane = laneSegments(sessionPoints(rows, keys), 'mq3', 'raw');
  assert.deepEqual(lane.segments.map(segment => segment.map(point => point.elapsed)), [[0, 10], [40]]);
  assert.equal(lane.count, 3);
  assert.equal(lane.missing, 1);
});

test('delta mode subtracts the first sampling reading, which is what the ML feature measures', () => {
  const rows = [frame(0, 'SAMPLING', 2400), frame(10, 'SAMPLING', 2450), frame(20, 'SAMPLING', 2500), frame(30, 'SAMPLING', 2550), frame(40, 'SAMPLING', 2600), frame(50, 'SAMPLING', 2650), frame(60, 'PURGE', 2500)];
  const lane = laneSegments(sessionPoints(rows, keys), 'mq3', 'delta');
  assert.deepEqual(lane.segments[0].map(point => point.value), [0, 50, 100, 150, 200, 250, 100]);
  assert.equal(lane.reference, 2400);
  const [min, max] = laneDomain(lane, 'delta');
  assert.ok(min < 0 && max > 250, 'delta lanes always show the zero line');
});

test('a flat trace keeps a minimum span so noise is not magnified', () => {
  const lane = laneSegments(sessionPoints([frame(0, 'SAMPLING', 2000), frame(10, 'SAMPLING', 2001)], keys), 'mq3', 'raw');
  const [min, max] = laneDomain(lane, 'raw');
  assert.ok(max - min >= 40);
  assert.equal(laneDomain({ low: null, high: null }, 'raw'), null);
});

test('cursor picks the nearest frame and ticks stay round', () => {
  const series = sessionPoints([frame(0, 'SAMPLING', 1), frame(10, 'SAMPLING', 1), frame(20, 'SAMPLING', 1)], keys);
  assert.equal(nearestPoint(series.points, 14), 1);
  assert.equal(nearestPoint(series.points, 16), 2);
  assert.deepEqual(secondTicks(130), [0, 30, 60, 90, 120]);
  assert.deepEqual(secondTicks(60), [0, 20, 40, 60]);
});
