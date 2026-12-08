import { useEffect, useId, useMemo, useState } from 'react';
import { Notice } from './rn.jsx';
import { loadSampleTrendRows, sampleTrend, trendRunSignature } from './sampleTrend.mjs';

const formatMv = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });
const days = Array.from({ length: 8 }, (_, day) => day);
const x = day => (day + .5) * 100 / days.length;
const pct = value => `${value}%`;

function TrendPlot({ groups }) {
  const high = Math.max(2, Math.ceil(Math.max(...groups.flatMap(group => group.points.map(point => point.delta))) / 2) * 2);
  const y = value => 95 - 90 * value / high;
  const ticks = [high, high / 2, 0];
  return <figure className="rn-sample-plot" aria-hidden="true">
    <div className="rn-sample-plot-key"><span>mV</span><span><i /> Sesi</span><span><i /> Median harian</span></div>
    <div className="rn-sample-plot-body">
      <div className="rn-sample-plot-y" data-max={formatMv.format(high)}>
        {ticks.map(tick => <span key={tick} style={{ top: pct(y(tick)) }}>{formatMv.format(tick)}</span>)}
      </div>
      <svg className="rn-sample-plot-svg">
        {ticks.map(tick => <line className="rn-sample-plot-guide" key={tick} x1="0" x2="100%" y1={pct(y(tick))} y2={pct(y(tick))} />)}
        {groups.map(({ day, delta }, i) => {
          const next = groups[i + 1];
          return <g key={day} className="rn-sample-plot-median">
            <line x1={pct(x(day) - 2.75)} y1={pct(y(delta))} x2={pct(x(day) + 2.75)} y2={pct(y(delta))} />
            {next?.day === day + 1 && <line x1={pct(x(day))} y1={pct(y(delta))} x2={pct(x(next.day))} y2={pct(y(next.delta))} />}
          </g>;
        })}
        {groups.flatMap(({ day, points }) => points.map(({ runId, delta }, index) => <circle key={runId} r="4"
          cx={pct(x(day) + (points.length === 1 ? 0 : -3.5 + 7 * index / (points.length - 1)))} cy={pct(y(delta))} />))}
      </svg>
      <div className="rn-sample-plot-x">{days.map(day => <span key={day}>{day}</span>)}</div>
    </div>
    <figcaption>Hari pengamatan</figcaption>
  </figure>;
}

function TrendValues({ groups }) {
  return <table className="rn-sample-trend-values">
    <caption className="visually-hidden">Puncak perubahan MQ-5 per sesi dan median harian</caption>
    <thead><tr><th scope="col">Hari</th><th scope="col">Sesi (mV)</th><th scope="col">Median (mV)</th></tr></thead>
    <tbody>{groups.map(({ day, delta, points }) => <tr key={day}>
      <th scope="row">{day}</th>
      <td><ul>{points.map(point => <li key={point.runId}>
        {point.trial == null ? '' : `Ulangan ${point.trial}: `}<span>{formatMv.format(point.delta)}</span>
      </li>)}</ul></td>
      <td>{formatMv.format(delta)}</td>
    </tr>)}</tbody>
  </table>;
}

export default function SampleTrend({ backend, sampleId, runs, notes }) {
  const title = useId();
  const [loaded, setLoaded] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const signature = trendRunSignature(runs);
  const result = loaded?.sampleId === sampleId && loaded.backend === backend && loaded.signature === signature && loaded.attempt === attempt ? loaded : null;

  useEffect(() => {
    let ignore = false;
    const key = { backend, sampleId, signature, attempt };
    loadSampleTrendRows(backend, sampleId, signature).then(data => {
      if (!ignore) setLoaded({ ...key, ...data });
    }).catch(() => {
      if (!ignore) setLoaded({ ...key, error: true });
    });
    return () => { ignore = true; };
  }, [backend, sampleId, signature, attempt]);

  const groups = useMemo(() => {
    if (!result?.rows) return [];
    const { points, medians } = sampleTrend(runs, notes, result.rows);
    return medians.map(median => ({ ...median, points: points.filter(point => point.day === median.day).sort((a, b) => a.trial - b.trial) }));
  }, [runs, notes, result]);

  return <section className="rn-sample-trend" aria-labelledby={title}>
    <h4 id={title}>Tren MQ-5 per hari</h4>
    <p className="rn-note">Puncak kenaikan terhadap bacaan MQ-5 pertama saat sampling. Hanya sesi dataset yang lengkap dan valid.</p>
    {!result ? <p className="rn-note" role="status">Memuat tren sampel…</p>
      : result.error ? <div className="rn-sample-trend-retry">
        <Notice tone="error" role="alert">Tren sampel gagal dimuat. Periksa koneksi lalu coba lagi.</Notice>
        <button className="rn-button" data-tone="outline" type="button" onClick={() => setAttempt(value => value + 1)}>Muat ulang tren</button>
      </div> : <>
        {result.capped && <Notice tone="warn">Batas 5.000 bacaan tercapai. Sebagian sesi mungkin tidak tampil.</Notice>}
        {groups.length ? <div className="rn-sample-trend-data"><TrendPlot groups={groups} /><TrendValues groups={groups} /></div>
          : <p className="rn-note">Belum ada sesi dataset lengkap dan valid dengan bacaan MQ-5.</p>}
      </>}
  </section>;
}
