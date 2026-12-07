import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import ComparisonTimeline from './ComparisonTimeline.jsx';
import { formatDate, formatNumber, formatTime, prepareComparison, prepareSignal } from './readings.mjs';

const preciseTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const stamp = time => `${formatDate(time)} ${preciseTime.format(time)} WIB`;
const signed = value => `${value > 0 ? '+' : ''}${formatNumber(value)}`;
const axisTick = { fill: 'var(--scope-muted)', style: { fontFamily: 'var(--mono)', fontSize: 12 } };

function SignalPlot({ data, signal, cursor, onSelect, sensor }) {
  const [start, end] = [Date.parse(data.start), Date.parse(data.end)];
  const ticks = [0, 1, 2, 3, 4].map(step => start + (end - start) * step / 4);
  const showTime = time => data.hours < 1 ? preciseTime.format(time)
    : data.hours === 24 && (time === start || time === end)
      ? `${formatDate(time).split(' ').slice(0, 2).join(' ')} ${formatTime(time)}` : formatTime(time);
  const gaps = signal.points.filter(point => point.value == null);
  const yDomain = [signal.ticks[0], signal.ticks.at(-1)];
  const dots = signal.count < 40 ? { r: 2.1, fill: 'var(--signal)', stroke: 'none' } : false;

  function inspectPlot(event) {
    if (event?.activeLabel == null) return;
    const index = signal.points.findIndex(point => point.time === Number(event.activeLabel));
    if (index >= 0) onSelect(index);
  }

  return (
    <div className="plot" data-mode={signal.mode}>
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 300, height: 260 }}>
        <LineChart data={signal.points} margin={{ top: 13, right: data.hours === 24 ? 45 : 28, bottom: 0, left: 6 }} onClick={inspectPlot} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="time" type="number" domain={[start, end]} ticks={ticks} tick={axisTick} interval="preserveStartEnd" minTickGap={16} tickSize={5} tickMargin={7} tickLine={{ stroke: 'var(--axis)' }} axisLine={{ stroke: 'var(--axis)' }} tickFormatter={showTime} />
          <YAxis domain={yDomain} ticks={signal.ticks} tick={axisTick} width="auto" tickSize={5} tickMargin={7} tickLine={{ stroke: 'var(--axis)' }} axisLine={{ stroke: 'var(--axis)' }} tickFormatter={formatNumber} />
          {signal.baselineLine !== null && <ReferenceLine y={signal.baselineLine} stroke="var(--reference)" strokeWidth={1.2} strokeDasharray="7 4" />}
          {gaps.length <= 8 && gaps.map(point => <ReferenceLine key={point.time} x={point.time} stroke="var(--missing)" strokeDasharray="2 5" />)}
          <Line dataKey="value" name={sensor.name} type="linear" stroke="var(--signal)" strokeWidth={2} connectNulls={false} dot={dots} activeDot={false} isAnimationActive={false} />
          <ReferenceLine x={cursor.time} stroke="var(--cursor)" strokeDasharray="3 4" />
          {cursor.value !== null && <ReferenceDot x={cursor.time} y={cursor.value} r={4} fill="var(--scope)" stroke="var(--signal)" strokeWidth={2} />}
          <Tooltip trigger="click" content={() => null} cursor={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function Inspection({ signal, cursor, index, onSelect, unit, overview = false }) {
  const [sliderFocused, setSliderFocused] = useState(false);
  const delta = cursor.raw == null || signal.baseline == null ? null : cursor.raw - signal.baseline;
  const reading = cursor.raw == null ? 'Pembacaan hilang' : `${formatNumber(cursor.raw)} ${unit}`;
  const sampleValue = overview ? stamp(cursor.time) : `${stamp(cursor.time)}, ${reading}`;
  return (
    <div className={`inspection${overview ? ' inspection-overview' : ''}`}>
      <div className="inspection-slider">
        <label htmlFor="sample-cursor">Titik sampel <b className="numeric" aria-hidden="true">{index + 1}/{signal.points.length}</b></label>
        <input id="sample-cursor" type="range" min="0" max={signal.points.length - 1} value={index} disabled={signal.points.length < 2} aria-valuetext={sampleValue} aria-describedby="sample-announcement" onFocus={() => setSliderFocused(true)} onBlur={() => setSliderFocused(false)} onChange={event => onSelect(Number(event.target.value))} />
        <p id="sample-announcement" className="visually-hidden" aria-live={sliderFocused ? 'polite' : 'off'} aria-atomic="true">{sampleValue}{overview || delta == null ? '' : `, selisih ${signed(delta)} ΔADC`}</p>
      </div>
      <dl className="inspection-values">
        <div><dt>Waktu (WIB)</dt><dd id="cursor-time" className="numeric"><time dateTime={new Date(cursor.time).toISOString()}>{preciseTime.format(cursor.time)}<small>{formatDate(cursor.time)}</small></time></dd></div>
        {!overview && <>
          <div><dt>{unit === 'mV' ? 'Tegangan (mV)' : 'ADC mentah'}</dt><dd id="cursor-raw" className="numeric">{formatNumber(cursor.raw)}</dd></div>
          {unit === 'ADC' && <div><dt>Selisih (ΔADC)</dt><dd id="cursor-delta" className="numeric">{delta == null ? '–' : signed(delta)}</dd></div>}
        </>}
      </dl>
    </div>
  );
}

function SignalFigure({ data, signal, sensor, index, onSelect }) {
  const cursor = signal.points[index];
  const unit = data.unit ?? 'ADC';
  const units = signal.mode === 'delta' ? 'ΔADC (ADC − acuan)' : unit === 'mV' ? 'Tegangan (mV)' : 'ADC mentah';

  return (
    <figure className="chart" aria-label={`Plot ${sensor.name}: ${units} terhadap waktu dalam WIB`}>
      <div className="chart-meta">
        <span>{units}</span>
        <span className="chart-span numeric">Min {formatNumber(signal.min)} <i aria-hidden="true">/</i> Maks {formatNumber(signal.max)}</span>
      </div>
      <SignalPlot key={`${sensor.key}:${signal.mode}:${data.source}:${data.hours}`} data={data} signal={signal} cursor={cursor} onSelect={onSelect} sensor={sensor} />
      <figcaption className="chart-caption">
        <span>{unit === 'mV' ? 'USB tidak mengirim acuan' : signal.baseline == null ? 'Acuan belum tersedia' : <><i className="ref-key" aria-hidden="true" />Acuan {formatNumber(signal.baseline)} ADC</>}</span>
        <span>{signal.missing > 0 && signal.missing <= 8 && <i className="gap-key" aria-hidden="true" />}{signal.count} valid · {signal.missing} hilang</span><span>Waktu (WIB)</span>
      </figcaption>
      <Inspection signal={signal} cursor={cursor} index={index} onSelect={onSelect} unit={unit} />
    </figure>
  );
}

export default function SignalPanel({ data, phase, sensor, view, viewControl, onOpenSensor }) {
  const [requestedMode, setMode] = useState('delta');
  const [picked, setPicked] = useState(null);
  const signal = useMemo(() => data && prepareSignal(data, sensor.key, requestedMode), [data, sensor.key, requestedMode]);
  const overview = view === 'compare';
  const comparison = useMemo(() => overview && prepareComparison(data, requestedMode), [data, overview, requestedMode]);
  const canCompare = overview ? comparison?.canCompare : signal?.baseline != null && signal.count > 0;
  const mode = (overview ? comparison?.mode : signal?.mode) ?? 'raw';
  const windowKey = data && `${data.source}:${data.hours}`;
  const retained = picked?.windowKey === windowKey ? signal?.points.findIndex(point => point.time === picked.time) : -1;
  const index = retained >= 0 ? retained : (signal?.points.length ?? 1) - 1;
  const select = index => setPicked({ windowKey, time: signal.points[index].time });
  const unit = data?.unit ?? 'ADC';
  let message;
  if (phase === 'loading') message = 'Membaca rekaman untuk grafik…';
  else if (phase === 'error') message = 'Grafik tidak tersedia. Muat ulang untuk mencoba lagi.';
  else if (!data.rows.length) message = 'Grafik akan muncul setelah ada rekaman.';
  else if (!signal) message = 'Rentang ini memuat beberapa perangkat atau satuan. Lihat pembacaan terpisah di riwayat.';
  else if (overview && !comparison?.domain) message = 'Tidak ada pembacaan dalam rentang ini. Ubah rentang untuk mencari rekaman lain.';
  else if (!overview && !signal.count) message = `Tidak ada nilai ${sensor.name} dalam rentang ini. Pilih kanal lain atau ubah rentang.`;

  return (
    <>
      <div className="instrument-controls">
        {viewControl}
        <div className="signal-controls">
          <span>Skala</span>
          <ToggleGroup.Root type="single" value={mode} onValueChange={value => value && setMode(value)} className="choices scale-choices" aria-label="Skala grafik">
            <ToggleGroup.Item value="raw" className="choice">{unit === 'mV' ? 'Tegangan (mV)' : 'ADC mentah'}</ToggleGroup.Item>
            {unit !== 'mV' && <ToggleGroup.Item value="delta" className="choice" disabled={!canCompare}>Δ dari acuan</ToggleGroup.Item>}
          </ToggleGroup.Root>
        </div>
      </div>
      {message ? <p className="chart-message">{message}</p> : overview ? (
        <>
          <Inspection signal={signal} cursor={signal.points[index]} index={index} onSelect={select} unit={unit} overview />
          <ComparisonTimeline data={data} comparison={comparison} index={index} onSelect={select} onOpenSensor={onOpenSensor} />
        </>
      ) : <SignalFigure data={data} signal={signal} sensor={sensor} index={index} onSelect={select} />}
    </>
  );
}
