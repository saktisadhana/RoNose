import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowClockwise, ArrowDown, CheckCircle, DownloadSimple, Flask, MinusCircle, Warning, WarningCircle, WaveSine } from '@phosphor-icons/react';
import ReadingLog from './ReadingLog.jsx';
import UsbControls from './UsbControls.jsx';
import SessionView from './SessionView.jsx';
import { describeSample, formatDate, formatNumber, formatTime, sensors } from './readings.mjs';
import { formatStorage } from './sampleMeta.mjs';
import { downloadReadings } from './dataFormat.mjs';
import { useReadings } from './useReadings.js';

const SignalPanel = lazy(() => import('./SignalPanel.jsx'));
const dataSources = [ ['demo', 'Simulasi'], ['device', 'Perangkat'] ];
const timeRanges = [ ['1', '1 jam'], ['6', '6 jam'], ['24', '24 jam'] ];
const deviceTimeRanges = [['0.05', '3 menit'], ...timeRanges];
const traceViews = [ ['compare', 'Enam kanal'], ['detail', 'Per kanal'] ];
const workViews = [['monitoring', 'Monitoring'], ['sessions', 'Sesi']];
const statusIcons = {
  Segar: [CheckCircle, 'fresh'],
  Waspada: [Warning, 'warning'],
  Berjamur: [WarningCircle, 'danger'],
};

function ChoiceGroup({ label, items, value, onChange }) {
  return (
    <ToggleGroup.Root type="single" className="choices" aria-label={label} value={value} onValueChange={next => next && onChange(next)}>
      {items.map(([id, name]) => <ToggleGroup.Item className="choice" key={id} value={id}>{name}</ToggleGroup.Item>)}
    </ToggleGroup.Root>
  );
}

function Header({ exportUrl, onExport, monitoring }) {
  return (
    <header className="masthead">
      <div className="wrap masthead-inner">
        <div className="brand"><WaveSine size={24} weight="bold" aria-hidden="true" /><span>RoNose</span><small>Laboratorium e-nose</small></div>
        {monitoring && <nav aria-label="Aksi dashboard" className="header-actions">
          <a className="jump" href="#riwayat">Riwayat <ArrowDown size={14} aria-hidden="true" /></a>
          {onExport
            ? <button className="button export" type="button" onClick={onExport}><DownloadSimple size={19} aria-hidden="true" /> Ekspor CSV</button>
            : exportUrl
            ? <a className="button export" href={exportUrl} download><DownloadSimple size={19} aria-hidden="true" /> Ekspor CSV</a>
            : <button className="button export" type="button" disabled><DownloadSimple size={19} aria-hidden="true" /> Ekspor CSV</button>}
        </nav>}
      </div>
    </header>
  );
}

function SampleStrip({ source, phase, rows, reload }) {
  const { label, note, entry } = describeSample(source, phase, rows);
  const [Icon, tone] = statusIcons[entry?.status] ?? [MinusCircle, 'neutral'];
  return (
    <section className="sample" aria-labelledby="sample-heading" aria-busy={phase === 'loading'}>
      <div className="sample-main">
        <h2 id="sample-heading">Status sampel</h2>
        <div className="classification" data-tone={tone}><Icon weight="regular" size={24} aria-hidden="true" /><strong key={label}>{label}</strong></div>
        <p className="sample-note">{source === 'device' && phase === 'ready' && !entry ? 'Rekaman akan muncul setelah sesi pengukuran dimulai.' : note}</p>
        {entry?.phase && <p className="sample-note">{entry.phase === 'PURGE' ? 'Purge' : 'Sampling'} · Sesi {entry.session} · {entry.condition} · Ulangan {entry.trial}</p>}
        {phase === 'error' && <button type="button" className="button retry" onClick={reload}><ArrowClockwise size={17} aria-hidden="true" /> Coba lagi</button>}
      </div>
      <div className="sample-meta">
        <dl>
          <div><dt>Rekaman terakhir</dt><dd>{entry ? <time dateTime={entry.time}>{formatDate(entry.time)} <span>{formatTime(entry.time)} WIB</span></time> : 'Belum tersedia'}</dd></div>
          <div><dt>ID perangkat</dt><dd className="numeric">{entry?.device ?? '–'}</dd></div>
          {source === 'device' && entry?.condition && <>
            <div><dt>ID sampel</dt><dd className="numeric">{entry.sampleId ?? '–'}</dd></div>
            <div><dt>Jenis roti</dt><dd>{entry.breadType ?? '–'}</dd></div>
            <div><dt>Kondisi pengamatan</dt><dd>{entry.condition}</dd></div>
            <div><dt>Lama penyimpanan</dt><dd>{formatStorage(entry.storageDays)}</dd></div>
          </>}
        </dl>
      </div>
    </section>
  );
}

function ChannelList({ channel, onChange, onPointerSelect, data }) {
  const rows = data?.rows ?? [];
  const latest = rows.at(-1);
  const sharedDevice = latest && rows.every(row => row.device === latest.device);
  const unit = data?.unit === undefined ? (latest?.unit ?? 'ADC') : data.unit;
  return (
    <section className="channels" aria-labelledby="channels-heading">
      <div className="channel-head"><h2 id="channels-heading">Kanal sensor</h2><p>Pilih satu kanal untuk diplot.</p></div>
      <div className="channel-columns" aria-hidden="true"><span>Sensor</span><span>Acuan</span><span>{unit ? `${unit} akhir` : 'Terakhir'}</span></div>
      <ToggleGroup.Root type="single" orientation="vertical" className="channel-list" aria-label="Kanal untuk grafik" value={channel} onValueChange={next => next && onChange(next)}>
        {sensors.map(sensor => {
          const baseline = sharedDevice ? data.baseline?.[sensor.key] : null;
          const value = sharedDevice && unit ? latest[sensor.key] : null;
          return (
            <ToggleGroup.Item key={sensor.key} value={sensor.key} className="channel" onClick={event => {
              if (event.detail > 0 && sensor.key !== channel) onPointerSelect();
            }} aria-label={`${sensor.name}, ${sensor.sensitivity}. Acuan ${formatNumber(baseline)}, terakhir ${formatNumber(value)}${unit ? ` ${unit}` : ''}`}>
              <span className="channel-info"><strong>{sensor.name}</strong><span>{sensor.sensitivity}</span></span>
              <span className="channel-baseline numeric">{formatNumber(baseline)}</span>
              <span className="channel-value numeric">{formatNumber(value)}</span>
            </ToggleGroup.Item>
          );
        })}
      </ToggleGroup.Root>
    </section>
  );
}

export default function App({ cloud, account }) {
  const acquisition = cloud?.acquisition;
  const [workView, setWorkView] = useState(() => acquisition && location.hash === '#sesi' ? 'sessions' : 'monitoring');
  const [captureState, setCaptureState] = useState({ id: null, revision: 0 });
  const monitoring = workView === 'monitoring';
  const [source, setSource] = useState(cloud ? 'device' : 'demo');
  const [rangeBySource, setRangeBySource] = useState({ demo: '6', device: '0.05' });
  const hours = rangeBySource[source];
  const [channel, setChannel] = useState(sensors[0].key);
  const [view, setView] = useState('compare');
  const trendHeading = useRef(null);
  const { phase, data, exportUrl, reload, refreshFailed } = useReadings(source, hours, cloud);
  const rows = data?.rows ?? [];
  const sensor = sensors.find(item => item.key === channel);

  useEffect(() => {
    if (!acquisition) return;
    function syncView() {
      if (location.hash === '#sesi') setWorkView('sessions');
      else if (location.hash === '') setWorkView('monitoring');
    }
    window.addEventListener('hashchange', syncView);
    return () => window.removeEventListener('hashchange', syncView);
  }, [acquisition]);

  function downloadCsv() {
    downloadReadings(rows, `ronose-${source}-${hours === '0.05' ? '3menit' : `${hours}jam`}.csv`);
  }

  function changeWorkView(next) {
    setWorkView(next);
    history.replaceState(null, '', `${location.pathname}${location.search}${next === 'sessions' ? '#sesi' : ''}`);
  }

  function revealPlot() {
    const heading = trendHeading.current;
    if (!heading || !window.matchMedia('(width < 62rem)').matches) return;
    requestAnimationFrame(() => {
      const { top, bottom } = heading.getBoundingClientRect();
      if (top >= 0 && bottom <= window.innerHeight) return;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start' });
    });
  }

  function openSensor(next) {
    setChannel(next);
    setView('detail');
    requestAnimationFrame(() => trendHeading.current?.focus());
  }

  return (
    <>
      <a className="skip-link" href="#utama">Ke konten utama</a>
      <Header monitoring={monitoring} exportUrl={!cloud && rows.length ? exportUrl : null} onExport={cloud && rows.length ? downloadCsv : null} />
      <main id="utama" className="wrap">
        {account && <div className="account-line">
          <p><span>Riwayat akun</span> <b>{account.label}</b></p>
          <button type="button" className="button quiet" onClick={account.signOut}>Keluar</button>
          {account.error && <p role="alert">Tidak bisa keluar. Coba lagi.</p>}
        </div>}
        {acquisition && <div className="work-nav"><ChoiceGroup label="Ruang kerja" items={workViews} value={workView} onChange={changeWorkView} /></div>}
        <div className="page-heading" hidden={!monitoring}>
          <div><h1>Pemantauan sampel roti</h1><p>Jejak sensor MQ dan acuan udara bersih.</p></div>
          <div className="source-filter"><span>Sumber data</span><ChoiceGroup label="Sumber data" items={dataSources} value={source} onChange={setSource} /></div>
        </div>
        {!monitoring && <div className="page-heading"><div><h1>Lembar Akuisisi</h1><p>Catat sampel, periksa kelengkapan sesi, dan ekspor bacaan sensor.</p></div></div>}
        <UsbControls hidden={monitoring && source !== 'device'} saveReading={cloud?.save} acquisition={acquisition}
          onCaptureChange={id => setCaptureState(state => ({ id, revision: state.revision + 1 }))} />
        {acquisition && <SessionView hidden={monitoring} backend={acquisition} captureState={captureState} />}
        <div hidden={!monitoring}>
        <p className="visually-hidden" role="status">{phase === 'loading' ? 'Memuat rekaman.' : phase === 'error' ? 'Rekaman gagal dimuat.' : source === 'demo' ? `${rows.length} rekaman simulasi dimuat.` : 'Tampilan perangkat.'}</p>
        <SampleStrip source={source} phase={phase} rows={rows} reload={reload} />
        {refreshFailed && <div className="history-notice">
          <p className="sample-note" role="status">Riwayat belum diperbarui. Rekaman terakhir masih ditampilkan.</p>
          {cloud && <button type="button" className="button quiet" onClick={reload}>Muat ulang riwayat</button>}
        </div>}
        {data?.truncated && <p className="sample-note" role="status">Batas jumlah rekaman tercapai. Tampilan dan CSV hanya berisi rekaman terbaru pada rentang ini.</p>}
        <div className="measurements" data-view={view}>
          <section className="trend" aria-labelledby="trend-heading" aria-busy={phase === 'loading'}>
            <div className="section-title chart-title">
              <h2 id="trend-heading" ref={trendHeading} tabIndex={-1}>{view === 'compare' ? 'Enam kanal MQ' : `Jejak ${sensor.name}`}</h2>
              <ChoiceGroup label="Rentang waktu" items={source === 'device' ? deviceTimeRanges : timeRanges} value={hours} onChange={next => setRangeBySource(values => ({ ...values, [source]: next }))} />
            </div>
            <Suspense fallback={<p className="chart-message">Memuat grafik…</p>}>
              <SignalPanel data={data} phase={phase} sensor={sensor} view={view} viewControl={<ChoiceGroup label="Tampilan jejak" items={traceViews} value={view} onChange={setView} />} onOpenSensor={openSensor} />
            </Suspense>
          </section>
          {view === 'detail' && <ChannelList channel={channel} onChange={setChannel} onPointerSelect={revealPlot} data={data} />}
        </div>
        <ReadingLog key={`${source}:${hours}`} rows={rows} source={source} phase={phase} reload={reload} />
        </div>
      </main>
      <footer className="wrap footer"><span><Flask size={17} aria-hidden="true" /> RoNose · Prototipe e-nose</span><p>ADC dan mV bukan konsentrasi gas. Klasifikasi bukan penilaian keamanan pangan.</p></footer>
    </>
  );
}
