import { useId, useMemo } from 'react';
import { formatDate, formatNumber, formatTime } from './readings.mjs';

const viewWidth = 1000;
const viewHeight = 60;
const pad = 4;

function tracePath(points, x, y) {
  let path = '';
  let last = null;
  for (const point of points) {
    if (point.value == null) {
      last = null;
      continue;
    }
    const position = `${x(point.time).toFixed(2)},${y(point.value).toFixed(2)}`;
    path += last === null ? `M${position}l0,0` : `L${position}`;
    last = point;
  }
  return path;
}

// Joins every reading to the next one, across gaps too; drawn thin and dashed so a bridge never reads as a measurement.
function bridgePath(points, x, y) {
  return points.filter(point => point.value != null)
    .map((point, index) => `${index ? 'L' : 'M'}${x(point.time).toFixed(2)},${y(point.value).toFixed(2)}`).join('');
}

// One zero-length round-capped stroke per reading: a dot that stays circular under the stretched viewBox.
function dotPath(points, x, y) {
  return points.filter(point => point.value != null).map(point => `M${x(point.time).toFixed(2)},${y(point.value).toFixed(2)}l0,0`).join('');
}

function TraceLane({ channel, start, end, domain, cursor, onPick }) {
  const sweepId = useId();
  const [min, max] = domain;
  const x = time => pad + (time - start) / (end - start) * (viewWidth - 2 * pad);
  const y = value => pad + (max - value) / (max - min) * (viewHeight - 2 * pad);
  const path = useMemo(() => tracePath(channel.points, x, y), [channel.points, start, end, min, max]);
  const bridge = useMemo(() => channel.count > 1 ? bridgePath(channel.points, x, y) : '', [channel.points, channel.count, start, end, min, max]);
  const dots = useMemo(() => channel.count <= 150 ? dotPath(channel.points, x, y) : '', [channel.points, channel.count, start, end, min, max]);
  const reference = channel.baselineLine;
  const plotX = x(cursor.time);

  function inspect(event) {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const relative = ((event.clientX - left) / width * viewWidth - pad) / (viewWidth - 2 * pad);
    onPick(start + relative * (end - start));
  }

  return (
    // unslop-anything-ignore clickable-div: the same action is available through the shared native sample slider.
    <svg className="lane-plot" aria-hidden="true" viewBox={`0 0 ${viewWidth} ${viewHeight}`} preserveAspectRatio="none" onClick={inspect}>
      <defs><clipPath id={sweepId}><rect className="lane-sweep" x={0} y={0} width={viewWidth} height={viewHeight} /></clipPath></defs>
      {reference !== null && <line className="lane-reference" x1={pad} x2={viewWidth - pad} y1={y(reference)} y2={y(reference)} vectorEffect="non-scaling-stroke" />}
      {bridge && <path className="lane-bridge" d={bridge} clipPath={`url(#${sweepId})`} vectorEffect="non-scaling-stroke" />}
      <path className="lane-curve" d={path} clipPath={`url(#${sweepId})`} vectorEffect="non-scaling-stroke" />
      {dots && <path className="lane-dots" d={dots} clipPath={`url(#${sweepId})`} vectorEffect="non-scaling-stroke" />}
      <line className="lane-cursor" x1={plotX} x2={plotX} y1={0} y2={viewHeight} vectorEffect="non-scaling-stroke" />
      {cursor.value !== null && <line className="lane-marker" x1={plotX} x2={plotX} y1={y(cursor.value)} y2={y(cursor.value)} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

export default function ComparisonTimeline({ data, comparison, index, onSelect, onOpenSensor }) {
  const { channels, domain, mode, times } = comparison;
  const start = Date.parse(data.start);
  const end = Date.parse(data.end);
  const dated = formatDate(start) !== formatDate(end);
  const timeLabel = time => dated ? `${formatDate(time).split(' ').slice(0, 2).join(' ')} ${formatTime(time)}` : formatTime(time);
  const units = mode === 'delta' ? 'ΔADC' : data.unit ?? 'ADC';
  const valueLabel = value => `${mode === 'delta' && value > 0 ? '+' : ''}${formatNumber(value)}`;

  function pickNearest(time) {
    let nearest = 0;
    for (let i = 1; i < times.length; i++) {
      if (Math.abs(times[i] - time) < Math.abs(times[nearest] - time)) nearest = i;
    }
    onSelect(nearest);
  }

  const ticks = [0, 1, 2, 3, 4].map(step => start + (end - start) * step / 4);
  const hasReference = channels.some(channel => channel.count && channel.baselineLine !== null);

  return (
    <figure className="comparison" aria-labelledby="comparison-caption">
      <figcaption id="comparison-caption" className="compare-caption">
        <span className="numeric">Skala tiap jejak: {valueLabel(domain[0])} sampai {valueLabel(domain[1])} {units}</span>
        <span>{hasReference ? <><i className="ref-key" aria-hidden="true" />Acuan udara bersih</> : data.unit === 'mV' ? 'USB tidak mengirim acuan' : 'Acuan belum tersedia'}</span>
      </figcaption>
      <div className="compare-scope">
        <div className="compare-header" aria-hidden="true"><span>Kanal</span><span>Jejak terhadap waktu</span><span>{units} di kursor</span></div>
        <div className="compare-lanes" key={`${mode}:${data.source}:${data.hours}`}>
          {channels.map(channel => {
            const { sensor, points, baseline, count } = channel;
            const cursor = points[index];
            const noReference = mode === 'delta' && baseline === null;
            return (
              <div className="compare-lane" key={sensor.key}>
                <button type="button" className="lane-label" onClick={() => onOpenSensor(sensor.key)} aria-label={`Buka detail ${sensor.name}`}>
                  <strong>{sensor.name}</strong><span>{sensor.sensitivity}</span>
                </button>
                {count ? <TraceLane channel={channel} start={start} end={end} cursor={cursor} domain={domain} onPick={pickNearest} /> : (
                  <p className="lane-empty">{noReference ? 'Acuan belum tersedia' : 'Tidak ada pembacaan'}</p>
                )}
                <div className="lane-value">
                  <span className="visually-hidden">{sensor.name}: </span><strong>{valueLabel(cursor.value)}</strong>
                  <span className={cursor.value == null ? undefined : 'visually-hidden'}>{cursor.value != null ? units : noReference ? 'Tanpa acuan' : 'Hilang'}</span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="compare-axis numeric"><span aria-hidden="true" /><div>{ticks.map((tick, i) => <span key={i}>{i === 0 && <span className="visually-hidden">Dari </span>}{i === 4 && <span className="visually-hidden">sampai </span>}{timeLabel(tick)}</span>)}</div><span>WIB</span></div>
      </div>
      <p className="compare-note">Kursor memilih waktu yang sama di semua kanal. Jeda pada garis menandai data yang tidak berurutan. {data.unit ?? 'ADC'} bukan konsentrasi gas.</p>
    </figure>
  );
}
