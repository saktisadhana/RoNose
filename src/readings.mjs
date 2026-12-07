export const sensors = [
  { key: 'mq3', name: 'MQ-3', sensitivity: 'Alkohol' },
  { key: 'mq2', name: 'MQ-2', sensitivity: 'Alkohol, hidrogen & hidrokarbon' },
  { key: 'mq4', name: 'MQ-4', sensitivity: 'Metana' },
  { key: 'mq5', name: 'MQ-5', sensitivity: 'Gas alam' },
  { key: 'mq8', name: 'MQ-8', sensitivity: 'Hidrogen' },
  { key: 'mq9', name: 'MQ-9', sensitivity: 'CO & gas mudah terbakar' },
];

const number = new Intl.NumberFormat('id-ID');
const date = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' });
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
export const formatNumber = value => value == null ? '–' : number.format(value);
export const formatDate = value => date.format(new Date(value));
export const formatTime = value => clock.format(new Date(value));

export function chartSeries(rows, channel, source) {
  if (rows.some(row => row.device !== rows[0].device || (row.unit ?? 'ADC') !== (rows[0].unit ?? 'ADC'))) return null;
  const points = [];
  let previousRow;
  for (const row of rows) {
    const time = Date.parse(row.time);
    const previous = points.at(-1)?.time;
    // Only the demo fixture has a known sampling schedule.
    if (source === 'demo' && previous != null && time - previous > 15 * 60_000) {
      points.push({ time: previous + 15 * 60_000, value: null });
    }
    if (row.session != null && previousRow?.session != null && (
      row.session !== previousRow.session || row.elapsed !== previousRow.elapsed + 1
    )) points.push({ time: (previous + time) / 2, value: null });
    points.push({ time, value: row[channel] });
    previousRow = row;
  }
  return points;
}

export function prepareSignal(data, channel, requestedMode) {
  const readings = chartSeries(data.rows, channel, data.source);
  if (!readings) return null;

  const baseline = data.baseline?.[channel] ?? null;
  const mode = baseline !== null && requestedMode === 'delta' ? 'delta' : 'raw';
  const offset = mode === 'delta' ? baseline : 0;
  const baselineLine = baseline === null ? null : baseline - offset;
  const points = readings.map(({ time, value }) => ({ time, raw: value, value: value == null ? null : value - offset }));
  let min = null;
  let max = null;
  let count = 0;
  for (const { value } of points) {
    if (value == null) continue;
    min = min === null ? value : Math.min(min, value);
    max = max === null ? value : Math.max(max, value);
    count++;
  }
  const ticks = count ? signalTicks(Math.min(min, baselineLine ?? min), Math.max(max, baselineLine ?? max), mode) : [];
  return { baseline, baselineLine, mode, points, min, max, count, missing: points.length - count, ticks };
}

export function prepareComparison(data, requestedMode) {
  if (!data?.rows.length || !chartSeries(data.rows, sensors[0].key, data.source)) return null;
  const canCompare = sensors.some(({ key }) => data.baseline?.[key] != null && data.rows.some(row => row[key] != null));
  const mode = canCompare && requestedMode === 'delta' ? 'delta' : 'raw';
  const channels = sensors.map(sensor => {
    const signal = prepareSignal(data, sensor.key, mode);
    const values = signal.mode === mode ? signal : {
      ...signal, points: signal.points.map(point => ({ ...point, value: null })), min: null, max: null, count: 0,
    };
    return { ...values, sensor };
  });
  const measured = channels.filter(channel => channel.count);
  const bounds = measured.flatMap(channel => [channel.min, channel.max, channel.baselineLine].filter(value => value !== null));
  const ticks = bounds.length ? signalTicks(Math.min(...bounds), Math.max(...bounds), mode) : [];
  return {
    channels, mode, canCompare, times: channels[0].points.map(point => point.time),
    domain: ticks.length ? [ticks[0], ticks.at(-1)] : null,
  };
}

function signalTicks(min, max, mode) {
  const roughStep = Math.max(1, (max - min) / 4);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = [1, 2, 5, 10].map(unit => unit * magnitude).find(value => value >= roughStep);
  let first = Math.floor(min / step) * step;
  let last = Math.ceil(max / step) * step;
  if (first === last) { first -= step; last += step; }
  if (mode === 'raw') first = Math.max(0, first);
  return Array.from({ length: Math.round((last - first) / step) + 1 }, (_, index) => first + index * step);
}

export function describeSample(source, phase, rows) {
  const entry = rows.at(-1);
  if (phase === 'loading') return { label: 'Membaca data', note: 'Mengambil rekaman dari penyimpanan lokal.' };
  if (phase === 'error') return { label: 'Data tidak dapat dimuat', note: 'Coba muat ulang untuk membaca penyimpanan.' };
  if (!entry) return {
    label: 'Belum ada data',
    note: source === 'device' ? 'Belum ada rekaman perangkat. Pilih Simulasi untuk melihat contoh.' : 'Tidak ada rekaman simulasi pada rentang ini.',
  };
  return {
    label: entry.status ?? 'Belum diklasifikasi',
    note: source === 'demo' ? 'Klasifikasi dari data simulasi, bukan hasil pengukuran alat.' : 'Klasifikasi pada rekaman terakhir, bukan status langsung.',
    entry,
  };
}
