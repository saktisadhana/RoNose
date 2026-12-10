import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import ReadingLog from './ReadingLog.jsx';
import UsbControls from './UsbControls.jsx';
import SessionQueue from './SessionQueue.jsx';
import Background from './Background.jsx';
import { useQueue } from './useQueue.js';
import { CursorCard, PhaseCard, SourceCard, StatusCard } from './MonitoringCards.jsx';
import { CardHead, Footer, Icon, IconButton, Navigation, Pills } from './rn.jsx';
import { formatNumber, prepareComparison, prepareSignal, sensors } from './readings.mjs';
import { downloadReadings } from './dataFormat.mjs';
import { useReadings } from './useReadings.js';
import { useMotion, useSettings } from './useSettings.js';
import { useDayZeroModel } from './useDayZeroModel.js';
import { localPredict } from './localModels.mjs';
import { mlUrl } from './mlClient.mjs';
import ModelView, { ModelPill, modelState } from './ModelView.jsx';

const SignalPanel = lazy(() => import('./SignalPanel.jsx'));
const SessionView = lazy(() => import('./SessionView.jsx'));
const SettingsPage = lazy(() => import('./SettingsPage.jsx'));
const ToolsPage = lazy(() => import('./ToolsPage.jsx'));
const timeRanges = [['1', '1 jam'], ['6', '6 jam'], ['24', '24 jam']];
const deviceTimeRanges = [['0.05', '3 menit'], ...timeRanges];
const traceViews = [['compare', 'Enam kanal'], ['detail', 'Per kanal']];
const workViews = [['monitoring', 'Monitoring'], ['sessions', 'Sesi'], ['model', 'Model'], ['tools', 'Alat']];
const cloudViews = ['sessions', 'model'];
const localViews = workViews.filter(([id]) => !cloudViews.includes(id));
const hashes = { sessions: '#sesi', model: '#model', settings: '#pengaturan', tools: '#alat' };
const viewFromHash = (hash, acquisition) => {
  const view = Object.keys(hashes).find(id => hashes[id] === hash) ?? 'monitoring';
  return cloudViews.includes(view) && !acquisition ? 'monitoring' : view;
};

function ChannelList({ channel, onChange, data }) {
  const rows = data?.rows ?? [];
  const latest = rows.at(-1);
  const sharedDevice = latest && rows.every(row => row.device === latest.device);
  const unit = data?.unit === undefined ? (latest?.unit ?? 'ADC') : data.unit;
  return (
    <section className="channels" aria-labelledby="channels-heading">
      <div className="channel-head"><h3 id="channels-heading">Kanal sensor</h3><p>Pilih satu kanal untuk diplot.</p></div>
      <div className="channel-columns" aria-hidden="true"><span>Sensor</span><span>Acuan</span><span>{unit ? `${unit} akhir` : 'Terakhir'}</span></div>
      <ToggleGroup.Root type="single" orientation="vertical" className="channel-list" aria-label="Kanal untuk grafik" value={channel} onValueChange={next => next && onChange(next)}>
        {sensors.map(sensor => {
          const baseline = sharedDevice ? data.baseline?.[sensor.key] : null;
          const value = sharedDevice && unit ? latest[sensor.key] : null;
          return (
            <ToggleGroup.Item key={sensor.key} value={sensor.key} className="channel" aria-label={`${sensor.name}, ${sensor.sensitivity}. Acuan ${formatNumber(baseline)}, terakhir ${formatNumber(value)}${unit ? ` ${unit}` : ''}`}>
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
  const base = cloud?.acquisition;
  const dayZero = useDayZeroModel(base);
  const { schedule, rememberNote, forgetNote } = dayZero;
  const acquisition = useMemo(() => base && {
    ...base,
    saveNote: async (runId, note) => { const saved = await base.saveNote(runId, note); rememberNote(runId, note); schedule(); return saved; },
    saveLabel: async (runId, label) => { const next = await base.saveLabel(runId, label); rememberNote(runId, next); schedule(); return next; },
    deleteRun: async id => { await base.deleteRun(id); forgetNote(id); schedule(); },
  }, [base, schedule, rememberNote, forgetNote]);
  // With no ML service configured, the stored models answer here in the browser.
  const predict = useMemo(() => mlUrl && acquisition ? acquisition.mlPredict
    : values => localPredict(values, dayZero.model, dayZero.supervised), [acquisition, dayZero.model, dayZero.supervised]);
  const { settings, save: saveSettings, status: settingsStatus } = useSettings(cloud);
  const motion = useMotion(settings.motion);
  const [workView, setWorkView] = useState(() => viewFromHash(location.hash, acquisition));
  const [captureState, setCaptureState] = useState({ id: null, revision: 0 });
  const monitoring = workView === 'monitoring';
  const [source, setSource] = useState(() => settings.defaultSource);
  const [rangeBySource, setRangeBySource] = useState(() => ({ demo: '6', device: settings.defaultRange }));
  const hours = rangeBySource[source];
  const [channel, setChannel] = useState(sensors[0].key);
  const [view, setView] = useState(() => settings.defaultView);
  const [requestedMode, setMode] = useState('delta');
  const [picked, setPicked] = useState(null);
  const [device, setDevice] = useState(null);
  const [runs, setRuns] = useState(null);
  const [openedSessions, setOpenedSessions] = useState(false);
  const [openedTools, setOpenedTools] = useState(false);
  const [fill, setFill] = useState(null);
  const queue = useQueue(acquisition);
  const trendHeading = useRef(null);
  const { phase, data, exportUrl, reload, refreshFailed } = useReadings(source, hours, cloud);
  const rows = data?.rows ?? [];
  const sensor = sensors.find(item => item.key === channel);
  const overview = view === 'compare';
  const signal = useMemo(() => data && prepareSignal(data, sensor.key, requestedMode), [data, sensor.key, requestedMode]);
  const comparison = useMemo(() => overview && data ? prepareComparison(data, requestedMode) : null, [data, overview, requestedMode]);
  const canCompare = overview ? comparison?.canCompare : signal?.baseline != null && signal.count > 0;
  const mode = (overview ? comparison?.mode : signal?.mode) ?? 'raw';
  const unit = data?.unit ?? 'ADC';
  const windowKey = data && `${data.source}:${data.hours}`;
  const retained = picked?.windowKey === windowKey ? signal?.points.findIndex(point => point.time === picked.time) : -1;
  const index = retained >= 0 ? retained : (signal?.points.length ?? 1) - 1;
  const deviceLive = source === 'device' && device && device.link !== 'closed';
  const select = next => signal && setPicked({ windowKey, time: signal.points[next].time });

  useEffect(() => {
    function syncView() { setWorkView(viewFromHash(location.hash, acquisition)); }
    window.addEventListener('hashchange', syncView);
    return () => window.removeEventListener('hashchange', syncView);
  }, [acquisition]);

  useEffect(() => {
    if (workView === 'sessions') setOpenedSessions(true);
    if (workView === 'tools') setOpenedTools(true);
  }, [workView]);

  function downloadCsv() {
    downloadReadings(rows, `ronose-${source}-${hours === '0.05' ? '3menit' : `${hours}jam`}.csv`, settings.csvSeparator);
  }

  function changeWorkView(next) {
    setWorkView(next);
    history.replaceState(null, '', `${location.pathname}${location.search}${hashes[next] ?? ''}`);
    if (next === 'settings') requestAnimationFrame(() => document.getElementById('settings-title')?.focus());
  }

  function openSensor(next) {
    setChannel(next);
    setView('detail');
    requestAnimationFrame(() => trendHeading.current?.focus());
  }

  const exportHref = !cloud && rows.length && monitoring ? exportUrl : null;
  const actions = <>
    <IconButton icon="pengaturan-nav" size={18} label={workView === 'settings' ? 'Tutup pengaturan' : 'Pengaturan'} onClick={() => changeWorkView(workView === 'settings' ? 'monitoring' : 'settings')} />
    <IconButton icon="unduh-nav" size={18} label="Ekspor CSV" href={exportHref} download onClick={cloud ? downloadCsv : undefined} disabled={!monitoring || !rows.length} />
  </>;

  return (
    <>
      <Background settings={settings} motion={motion} />
      <a className="skip-link" href="#utama">Ke konten utama</a>
      <Navigation actions={actions} />
      <main id="utama" className="rn-page">
        <div className="rn-top-row">
          {workView !== 'settings' && <Pills label="Ruang kerja" className="rn-work-nav" items={acquisition ? workViews : localViews} value={workView} onChange={changeWorkView} />}
          {workView === 'settings' && <button type="button" className="rn-button" onClick={() => changeWorkView('monitoring')}><Icon name="chevron" className="rn-back" />Kembali ke Monitoring</button>}
          {account && <div className="rn-account">
            <p><span className="rn-label">Riwayat akun</span> <b className="rn-data">{account.label}</b></p>
            <button type="button" className="rn-account-out" onClick={account.signOut}>Keluar</button>
            {account.error && <p role="alert">Tidak bisa keluar. Coba lagi.</p>}
          </div>}
        </div>

        {monitoring && <div className="rn-heading">
          <h1><span>Pemantauan</span><span className="rn-title-chip" aria-hidden="true"><Icon name="grafik-judul" size={26} /></span><span>sampel roti</span></h1>
          <p>{source === 'device' ? 'Sesi dari RoNose USB. Fase dikonfirmasi alat, jumlah dikonfirmasi server.' : 'Enam sensor MQ terhadap acuan udara bersih.'}</p>
        </div>}
        {workView === 'sessions' && <div className="rn-heading"><h1>Lembar Akuisisi</h1><p>Catat sampel, beri label pengamat, periksa kelengkapan sesi, dan ekspor bacaan sensor.</p>
          <a className="rn-model-chip" data-tone={modelState(dayZero).tone} href={hashes.model} onClick={event => { event.preventDefault(); changeWorkView('model'); }}>
            <span aria-hidden="true" />{modelState(dayZero).text} · lihat alur pelatihan</a></div>}
        {workView === 'model' && <div className="rn-heading"><h1>Model ML</h1><p>Dari label pengamat ke tebakan otomatis: apa yang sudah dipelajari dan apa yang masih kurang.</p></div>}
        {workView === 'model' && acquisition && <ModelView dayZero={dayZero} />}

        {workView === 'settings' && <Suspense fallback={<p className="rn-note" role="status">Memuat pengaturan…</p>}>
          <SettingsPage settings={settings} save={saveSettings} status={settingsStatus} cloud={Boolean(cloud)} account={account} acquisition={acquisition}
            device={device} onOpenDevice={() => { setSource('device'); changeWorkView(acquisition ? 'sessions' : 'monitoring'); }} />
        </Suspense>}
        {(openedTools || workView === 'tools') && <div hidden={workView !== 'tools'}><Suspense fallback={<p className="rn-note" role="status">Memuat halaman alat…</p>}>
          <ToolsPage local={!cloud} deviceConnected={device != null && device.link !== 'closed'} />
        </Suspense></div>}

        <div hidden={!monitoring} className="rn-stack">
          <p className="visually-hidden" role="status">{phase === 'loading' ? 'Memuat rekaman.' : phase === 'error' ? 'Rekaman gagal dimuat.' : source === 'demo' ? `${rows.length} rekaman simulasi dimuat.` : 'Tampilan perangkat.'}</p>
          <div className="rn-now">
            <StatusCard source={source} phase={phase} rows={rows} reload={reload} model={dayZero.model}
              supervised={dayZero.supervised} notes={dayZero.notes}
              onSaveLabel={acquisition ? acquisition.saveLabel : null}
              predict={predict} resync={acquisition ? () => dayZero.train('resync') : null} />
            {deviceLive ? <PhaseCard device={device} /> : <CursorCard points={signal?.count ? signal.points : null} index={index} onSelect={select} />}
            <SourceCard source={source} onSource={setSource} count={phase === 'ready' ? rows.length : null} hours={hours} cloud={Boolean(cloud)} device={device} />
          </div>
          {refreshFailed && <div className="history-notice">
            <p className="rn-note" role="status">Riwayat belum diperbarui. Rekaman terakhir masih ditampilkan.</p>
            {cloud && <button type="button" className="rn-button" onClick={reload}>Muat ulang riwayat</button>}
          </div>}
          {data?.truncated && <p className="rn-note" role="status">Batas jumlah rekaman tercapai. Tampilan dan CSV hanya berisi rekaman terbaru pada rentang ini.</p>}
        </div>

        {queue.enabled && <SessionQueue hidden={workView !== 'sessions'} queue={queue} runs={runs} controlEvery={settings.controlEvery}
          breadTypes={settings.breadTypes} defaultBreadType={settings.breadType} canFill={!device?.row}
          onFill={item => { setFill({ item }); requestAnimationFrame(() => document.getElementById('usb-heading')?.scrollIntoView({ behavior: motion ? 'smooth' : 'auto', block: 'start' })); }} />}
        <UsbControls hidden={workView !== 'sessions' && !(monitoring && source === 'device')} saveReading={cloud?.save} acquisition={acquisition} outbox={cloud?.outbox}
          defaultBreadType={settings.breadType} onDeviceChange={setDevice} settings={settings} queue={queue.enabled ? queue : null} fill={fill}
          onCaptureChange={id => setCaptureState(state => ({ id, revision: state.revision + 1 }))} />
        {acquisition && (openedSessions || workView === 'sessions') && <Suspense fallback={<p className="rn-note" role="status">Memuat daftar sesi…</p>}>
          <SessionView hidden={workView !== 'sessions'} backend={acquisition} captureState={captureState} separator={settings.csvSeparator}
            exportInvalid={settings.exportInvalid} onRuns={setRuns} dayZero={dayZero} />
        </Suspense>}

        <div hidden={!monitoring} className="rn-stack">
          <section className="rn-card rn-trend measurements" data-view={view} aria-labelledby="trend-heading" aria-busy={phase === 'loading'}>
            <div className="rn-card-row rn-trend-head">
              <div className="rn-card-head">
                <span className="rn-card-head-id"><Icon name="grafik" /><h2 id="trend-heading" ref={trendHeading} tabIndex={-1} className="rn-card-title">{overview ? 'Enam kanal MQ' : `Jejak ${sensor.name}`}</h2></span>
              </div>
              <Pills label="Tampilan jejak" items={traceViews} value={view} onChange={setView} />
              <Pills label="Skala grafik" items={[['raw', unit === 'mV' ? 'Tegangan (mV)' : 'ADC mentah'], ...(unit === 'mV' ? [] : [['delta', 'Δ dari acuan']])]}
                value={mode} onChange={setMode} disabled={canCompare ? [] : ['delta']} />
              <Pills label="Rentang waktu" items={source === 'device' ? deviceTimeRanges : timeRanges} value={hours} onChange={next => setRangeBySource(values => ({ ...values, [source]: next }))} />
            </div>
            <div className="rn-trend-body">
              <Suspense fallback={<p className="chart-message">Memuat grafik…</p>}>
                <SignalPanel data={data} phase={phase} sensor={sensor} view={view} signal={signal} comparison={comparison} index={index} onSelect={select} onOpenSensor={openSensor} />
              </Suspense>
              {view === 'detail' && <ChannelList channel={channel} onChange={setChannel} data={data} />}
            </div>
          </section>
          <ReadingLog key={`${source}:${hours}`} rows={rows} source={source} phase={phase} reload={reload} notes={dayZero.notes} />
        </div>
      </main>
      {acquisition && workView !== 'model' && <ModelPill dayZero={dayZero} onOpen={() => changeWorkView('model')} />}
      <Footer />
    </>
  );
}
