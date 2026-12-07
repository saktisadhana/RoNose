import { ArrowRight } from '@phosphor-icons/react';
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

function TraceLane({ channel, start, end, domain, cursor, onPick }) {
  const sweepId = useId();
  const [min, max] = domain;
  const x = time => pad + (time - start) / (end - start) * (viewWidth - 2 * pad);
  const y = value => pad + (max - value) / (max - min) * (viewHeight - 2 * pad);
  const path = useMemo(() => tracePath(channel.points, x, y), [channel.points, start, end, min, max]);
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
      <path className="lane-curve" d={path} clipPath={`url(#${sweepId})`} vectorEffect="non-scaling-stroke" />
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

  return (
    <figure className="comparison" aria-labelledby="comparison-caption">
      <figcaption id="comparison-caption" className="compare-caption">
        <span>Skala tiap jejak: <b className="numeric">{valueLabel(domain[0])} sampai {valueLabel(domain[1])} {units}</b></span>
        <span>{channels.some(channel => channel.count && channel.baselineLine !== null) ? <><i className="ref-key" aria-hidden="true" />Acuan udara bersih</> : data.unit === 'mV' ? 'USB tidak mengirim acuan' : 'Acuan belum tersedia'}</span>
      </figcaption>
      <div className="compare-header" aria-hidden="true"><span>Kanal</span><span>Jejak terhadap waktu</span><span>{units} di kursor</span></div>
      <div className="compare-lanes" key={`${mode}:${data.source}:${data.hours}`}>
        {channels.map(channel => {
          const { sensor, points, baseline, count } = channel;
          const cursor = points[index];
          const noReference = mode === 'delta' && baseline === null;
          return (
            <div className="compare-lane" key={sensor.key}>
              <button type="button" className="lane-label" onClick={() => onOpenSensor(sensor.key)} aria-label={`Buka detail ${sensor.name}`}>
                <strong className="numeric">{sensor.name}<ArrowRight size={13} aria-hidden="true" /></strong>
                <span>{sensor.sensitivity}</span>
              </button>
              {count ? <TraceLane channel={channel} start={start} end={end} cursor={cursor} domain={domain} onPick={pickNearest} /> : (
                <p className="lane-empty">{noReference ? 'Acuan belum tersedia' : 'Tidak ada pembacaan'}</p>
              )}
              <div className="lane-value">
                <span className="visually-hidden">{sensor.name}: </span><strong className="numeric">{valueLabel(cursor.value)}</strong>
                <span className={cursor.value == null ? undefined : 'visually-hidden'}>{cursor.value != null ? units : noReference ? 'Tanpa acuan' : 'Hilang'}</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className="compare-axis"><div className="numeric"><span><span className="visually-hidden">Dari </span>{timeLabel(start)}</span><span><span className="visually-hidden">sampai </span>{timeLabel(end)}</span></div><span>WIB</span></div>
      <p className="compare-note">Kursor memilih waktu yang sama di semua kanal. Jeda pada garis menandai data yang tidak berurutan. {data.unit ?? 'ADC'} bukan konsentrasi gas.</p>
    </figure>
  );
}
