import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chartSeries, describeSample } from '../src/readings.mjs';

const first = { time: '2026-12-06T02:00:00Z', device: 'DEMO-01', status: 'Segar', mq3: 0 };
const second = { ...first, time: '2026-12-06T02:15:00Z', mq3: null };
const third = { ...first, time: '2026-12-06T02:30:00Z', mq3: 20 };

test('chart keeps zero and missing readings distinct and does not combine devices', () => {
  const series = chartSeries([first, second, third], 'mq3');
  assert.deepEqual(series.map(point => point.value), [0, null, 20]);
  assert.ok(series[0].time < series[1].time);
  assert.equal(chartSeries([first, { ...second, device: 'other' }], 'mq3'), null);
});

test('absent demo intervals break the trace without assuming a device cadence', () => {
  const last = { ...third, time: '2026-12-06T03:00:00Z' };
  assert.deepEqual(chartSeries([first, last], 'mq3', 'demo').map(p => p.value), [0, null, 20]);
  assert.deepEqual(chartSeries([first, last], 'mq3', 'device').map(p => p.value), [0, 20]);
});

test('recorded classifications do not imply live data or a food safety verdict', () => {
  assert.equal(describeSample('device', 'ready', [first]).label, 'Segar');
  assert.equal(describeSample('device', 'ready', [first]).note, 'Klasifikasi pada rekaman terakhir, bukan status langsung.');
  assert.equal(describeSample('demo', 'ready', [first]).note, 'Klasifikasi dari data simulasi, bukan hasil pengukuran alat.');
  assert.equal(describeSample('device', 'ready', [{ ...first, status: null }]).label, 'Belum diklasifikasi');
  assert.equal(describeSample('device', 'ready', []).label, 'Belum ada data');
  assert.equal(describeSample('device', 'error', []).label, 'Data tidak dapat dimuat');
  assert.equal(describeSample('device', 'loading', []).label, 'Membaca data');
});
