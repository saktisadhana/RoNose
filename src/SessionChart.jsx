import './session-chart.css';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatNumber, sensors } from './readings.mjs';
import { runFeatures } from './dayZeroReference.mjs';
import { laneDomain, laneSegments, nearestPoint, secondTicks, sessionPoints } from './sessionChart.mjs';

const laneHeight = 84;
const padL = 36;
const padR = 10;
const padY = 8;
const keys = sensors.map(({ key }) => key);
const signed = value => `${value > 0 ? '+' : ''}${formatNumber(Math.round(value))}`;

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(node);
    setWidth(Math.round(node.getBoundingClientRect().width));
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function Lane({ series, sensor, mode, cursor, onCursor, feature, showWindows }) {
  const [ref, width] = useWidth();
  const clipId = useId();
  const lane = useMemo(() => laneSegments(series, sensor.key, mode), [series, sensor.key, mode]);
  const domain = laneDomain(lane, mode);
  const unit = mode === 'delta' ? 'Δ mV' : 'mV';
  const point = series.points[cursor];
  const here = point?.values[sensor.key] == null ? null : mode === 'delta' ? (lane.reference == null ? null : point.values[sensor.key] - lane.reference) : point.values[sensor.key];
  const x = elapsed => padL + Math.min(elapsed, series.end) / series.end * (width - padL - padR);
  const y = value => padY + (domain[1] - value) / (domain[1] - domain[0]) * (laneHeight - 2 * padY);
  const levels = domain ? [0.25, 0.5, 0.75].map(share => domain[0] + (domain[1] - domain[0]) * share) : [];

  function pick(event) {
    const { left, width: box } = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - left - padL) / (box - padL - padR);
    onCursor(nearestPoint(series.points, Math.min(Math.max(share, 0), 1) * series.end));
  }

  const summary = lane.count
    ? `${sensor.name}: awal ${formatNumber(lane.segments[0][0].raw)} mV, minimum ${formatNumber(Math.min(...lane.segments.flat().map(item => item.raw)))}, maksimum ${formatNumber(Math.max(...lane.segments.flat().map(item => item.raw)))}.`
    : `${sensor.name}: tidak ada pembacaan.`;

  return <div className="sc-lane" style={{ '--ch': `var(--ch-${sensor.key})` }}>
    <div className="sc-name"><i aria-hidden="true" /><strong>{sensor.name}</strong><span>{sensor.sensitivity}</span></div>
    <div className="sc-plot" ref={ref}>
      {width > 0 && domain && <svg width={width} height={laneHeight} role="img" aria-label={summary} onPointerDown={pick} onPointerMove={event => event.buttons || event.pointerType === 'mouse' ? pick(event) : undefined}>
        <defs><clipPath id={clipId}><rect x={padL - 4} y={0} width={Math.max(width - padL - padR + 8, 0)} height={laneHeight} /></clipPath></defs>
        <rect className="sc-sampling" x={x(0)} y={0} width={Math.max(x(series.samplingEnd) - x(0), 0)} height={laneHeight} />
        {series.purgeAt !== null && <rect className="sc-purge" x={x(series.purgeAt)} y={0} width={Math.max(x(series.end) - x(series.purgeAt), 0)} height={laneHeight} />}
        {showWindows && [[0, 10], [50, 60]].map(([from, to]) => <rect key={from} className="sc-window" x={x(from)} y={0} width={x(to) - x(from)} height={laneHeight} />)}
        {levels.map(level => <line key={level} className="sc-grid" x1={padL} x2={width - padR} y1={y(level)} y2={y(level)} />)}
        {mode === 'delta' ? <line className="sc-ref" x1={padL} x2={width - padR} y1={y(0)} y2={y(0)} />
          : lane.reference !== null && <line className="sc-ref" x1={padL} x2={width - padR} y1={y(lane.reference)} y2={y(lane.reference)} />}
        {series.purgeAt !== null && <line className="sc-boundary" x1={x(series.purgeAt)} x2={x(series.purgeAt)} y1={0} y2={laneHeight} />}
        <g clipPath={`url(#${clipId})`}>
          {lane.segments.map((segment, index) => segment.length > 1 && <polyline key={index} className="sc-line" points={segment.map(item => `${x(item.elapsed).toFixed(1)},${y(item.value).toFixed(1)}`).join(' ')} />)}
          {lane.segments.flat().map(item => <circle key={`${item.phase}${item.elapsed}`} className="sc-dot" data-phase={item.phase} cx={x(item.elapsed)} cy={y(item.value)} r={2.6} />)}
        </g>
        <line className="sc-cursor" x1={x(point.elapsed)} x2={x(point.elapsed)} y1={0} y2={laneHeight} />
        {here !== null && <circle className="sc-here" cx={x(point.elapsed)} cy={y(here)} r={5} />}
        <text className="sc-extent" x={padL - 6} y={padY + 8} textAnchor="end">{mode === 'delta' ? signed(domain[1]) : formatNumber(Math.round(domain[1]))}</text>
        <text className="sc-extent" x={padL - 6} y={laneHeight - padY - 2} textAnchor="end">{mode === 'delta' ? signed(domain[0]) : formatNumber(Math.round(domain[0]))}</text>
      </svg>}
      {!domain && <p className="sc-empty">Tidak ada pembacaan {sensor.name}</p>}
    </div>
    <div className="sc-read numeric">
      <strong>{here === null ? '–' : mode === 'delta' ? signed(here) : formatNumber(Math.round(here))}</strong>
      <span>{unit}</span>
      <small title="Selisih 10 detik terakhir dikurangi 10 detik pertama dari 60 detik sampling: fitur yang dibaca model"><span className="sc-long">fitur </span>ML {feature == null ? '–' : signed(feature)}</small>
    </div>
  </div>;
}

function Axis({ series }) {
  const [ref, width] = useWidth();
  const ticks = secondTicks(series.end);
  const x = elapsed => padL + Math.min(elapsed, series.end) / series.end * (width - padL - padR);
  return <div className="sc-axis">
    <span aria-hidden="true" />
    <div ref={ref} className="sc-axis-plot">
      {width > 0 && <svg width={width} height={26} aria-hidden="true">
        <line className="sc-axisline" x1={padL} x2={width - padR} y1={1} y2={1} />
        {ticks.map(tick => <g key={tick}><line className="sc-tick" x1={x(tick)} x2={x(tick)} y1={1} y2={6} />
          <text className="sc-ticklabel" x={x(tick)} y={19} textAnchor={tick === 0 ? 'start' : tick >= series.end ? 'end' : 'middle'}>{tick}</text></g>)}
      </svg>}
    </div>
    <span className="sc-unit numeric">detik</span>
  </div>;
}

export default function SessionChart({ rows, run }) {
  const series = useMemo(() => sessionPoints(rows, keys), [rows]);
  const features = useMemo(() => runFeatures(rows), [rows]);
  const [mode, setMode] = useState('raw');
  const [cursor, setCursor] = useState(0);
  const index = Math.min(cursor, Math.max(series.points.length - 1, 0));
  const point = series.points[index];
  const sliderId = useId();
  if (!series.points.length) return <p className="rn-note">Grafik muncul setelah sesi ini punya bacaan.</p>;
  const frame = series.step > 1 ? `titik = median ${series.step} detik, diplot di awal frame` : 'titik = bacaan per detik';
  const readout = `detik ke-${point.elapsed} · ${point.phase === 'PURGE' ? 'purge' : 'sampling'}${point.status ? ` · status alat ${point.status}` : ''}`;
  return <figure className="sc" aria-labelledby="sc-title">
    <div className="sc-head">
      <div><h4 id="sc-title">Grafik enam kanal</h4>
        <p>mV mentah terhadap detik sesi, skala tiap kanal sendiri. {frame}.</p></div>
      <div className="sc-modes" role="group" aria-label="Skala grafik">
        <button type="button" aria-pressed={mode === 'raw'} onClick={() => setMode('raw')}>mV</button>
        <button type="button" aria-pressed={mode === 'delta'} onClick={() => setMode('delta')}>Δ dari detik 0</button>
      </div>
    </div>
    <div className="sc-key" aria-hidden="true">
      <span><i className="sc-swatch sc-swatch-sampling" />Sampling</span>
      {series.purgeAt !== null && <span><i className="sc-swatch sc-swatch-purge" />Purge</span>}
      {series.samplingEnd >= 60 && <span><i className="sc-swatch sc-swatch-window" />Jendela fitur ML (10 dtk awal dan akhir)</span>}
      <span><i className="sc-swatch sc-swatch-ref" />{mode === 'delta' ? 'Nol = detik 0' : 'Nilai detik 0'}</span>
    </div>
    <div className="sc-slider">
      <label htmlFor={sliderId}>Titik <b className="numeric" aria-hidden="true">{index + 1}/{series.points.length}</b></label>
      <input id={sliderId} type="range" min="0" max={series.points.length - 1} value={index} aria-valuetext={readout} disabled={series.points.length < 2} onChange={event => setCursor(Number(event.target.value))} />
      <output className="numeric" aria-live="off">{readout}</output>
    </div>
    <div className="sc-lanes">
      {sensors.map((sensor, i) => <Lane key={sensor.key} series={series} sensor={sensor} mode={mode} cursor={index} onCursor={setCursor}
        feature={features?.[i]} showWindows={series.samplingEnd >= 60} />)}
      <Axis series={series} />
    </div>
    <figcaption>Kursor memilih detik yang sama di semua kanal. Garis putus tidak menjembatani frame yang hilang. mV bukan konsentrasi gas.
      {!features && ' Fitur ML tidak tersedia: sesi bukan roti tawar, belum lengkap 60 detik, atau tanpa ID sampel.'}{run?.mode === 'eksplorasi' ? ' Sesi eksplorasi tidak dipakai melatih model.' : ''}</figcaption>
  </figure>;
}
