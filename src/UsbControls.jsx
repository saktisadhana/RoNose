import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { CardHead, Icon, Notice, PhaseChip } from './rn.jsx';
import { sensors, formatNumber } from './readings.mjs';
import { currentFwBuild, openUsbSession } from './webSerial.mjs';
import { formatStorage, isPlainBread, legacyUsbMaxCondition, nextSampleId, usbConditions, validSample } from './sampleMeta.mjs';
import UsbWifiSettings from './UsbWifiSettings.jsx';
import DeviceConfig from './DeviceConfig.jsx';
import SampleSeries from './SampleSeries.jsx';
import { defaultSampling, maxSeriesNumber } from './acquisition.mjs';
import { beep, notify } from './alerts.mjs';
import ObserverLabel from './ObserverLabel.jsx';
import { explainFirestoreError } from './firestoreErrors.mjs';
import { queueTitle } from './SessionQueue.jsx';

let operatorModule;
async function loadOperator() {
  if (!operatorModule && navigator.onLine) operatorModule = await import('./OperatorMode.jsx').catch(() => null);
  return operatorModule ?? { default: OperatorUnavailable };
}

function OperatorUnavailable({ onClose }) {
  return <Notice tone="warn" role="alert" action={<button type="button" className="rn-button" onClick={onClose}>Tutup pesan</button>}>
    Mode operator belum bisa dimuat. Coba lagi saat internet tersambung.
  </Notice>;
}

const phases = {
  PEMANASAN: ['Pemanasan', 'Kosongkan ruang uji untuk kalibrasi awal.'],
  KALIBRASI: ['Kalibrasi', 'Alat sedang mengukur acuan udara bersih.'],
  SIAP: ['Siap', 'Masukkan sampel saat siap, lalu tekan Mulai sesi.'],
  SAMPLING: ['Sampling', 'Biarkan sampel di ruang uji.'],
  PURGE: ['Purge', 'Keluarkan sampel dan buka ruang uji.'],
  TAHAN: ['Tahan', 'Sampling selesai. Keluarkan sampel, lalu tekan Mulai purge.'],
  GALAT_ADC: ['Galat ADC', 'ADS1115 tidak terdeteksi. Periksa sambungan PCB dan nyalakan ulang.'],
};
const wifiLabels = { UNSET: 'Belum diatur', CONNECTING: 'Menyambungkan', CONNECTED: 'Tersambung', OFFLINE: 'Tidak tersambung' };
const signalTimeout = 5_000;
const emptyOutbox = { waiting: 0, sent: 0 };

function Field({ label, children, className = '' }) {
  return <label className={`rn-field ${className}`.trim()}><span>{label}</span>{children}</label>;
}

function Select({ children, ...props }) {
  return <span className="rn-select"><select {...props}>{children}</select><Icon name="chevron" /></span>;
}

export default function UsbControls({ hidden, saveReading, outbox, acquisition, onCaptureChange, onDeviceChange, settings, queue, fill, defaultBreadType = 'Roti tawar' }) {
  const prefs = useRef(settings);
  prefs.current = settings;
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const queued = useRef(null);
  const operatorOpener = useRef(null);
  const [OperatorMode, setOperator] = useState(null);
  const lastPhase = useRef(null);
  const session = useRef(null);
  const connection = useRef(0);
  const lastSignal = useRef(0);
  const mounted = useRef(false);
  const capture = useRef(null);
  const reservation = useRef(null);
  const form = useRef(null);
  const [link, setLink] = useState('closed');
  const [phase, setPhase] = useState(null);
  const [warmup, setWarmup] = useState(null);
  const warming = useRef(false);
  const [version, setVersion] = useState(null);
  const [legacy, setLegacy] = useState(false);
  const [mode, setMode] = useState(settings?.usbMode ?? 'roonose');
  const [blynkSaved, setBlynkSaved] = useState(0);
  const [deviceStatus, setDeviceStatus] = useState(null);
  const [savingWifi, setSavingWifi] = useState(false);
  const [live, setLive] = useState(null);
  const [baselineValues, setBaselineValues] = useState(null);
  const [fwBuild, setFwBuild] = useState(null);
  const [holdSupported, setHoldSupported] = useState(false);
  const [holdBefore, setHoldBefore] = useState(true);
  const [ticksAfterConfig, setTicksAfterConfig] = useState(0);
  const hasConfig = useRef(false);
  const [deviceConfig, setDeviceConfig] = useState(null);
  const [sampleId, setSampleId] = useState('');
  const [sampleMode, setSampleMode] = useState('new');
  const [series, setSeries] = useState(null);
  const [sampleOptions, setSampleOptions] = useState([]);
  const [catalogRevision, refreshCatalog] = useState(0);
  const [breadType, setBreadType] = useState(defaultBreadType);
  const [storage, setStorage] = useState('');
  const [condition, setCondition] = useState('');
  const [trial, setTrial] = useState('1');
  const [runMode, setRunMode] = useState('dataset');
  const [samplingInput, setSamplingInput] = useState(String(defaultSampling));
  const samplingEdited = useRef(false);
  const purgeStart = useRef(null);
  const [pending, setPending] = useState(null);
  const [reading, setReading] = useState(null);
  const [sampleStatus, setSampleStatus] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [outboxState, setOutboxState] = useState(emptyOutbox);
  const [, refreshCounts] = useState(0);
  const [fault, setFault] = useState('');
  const [lostRows, setLostRows] = useState(0);
  const supported = Boolean(navigator.serial);
  const control = condition === '0';
  const oldFirmware = version !== null && version < 3;
  const needsUpgrade = oldFirmware && Number(condition) > legacyUsbMaxCondition;
  const existing = Boolean(acquisition && sampleMode === 'existing');
  const needsSeries = Boolean(acquisition && !control && !existing && !(series?.next <= maxSeriesNumber));
  // Session length and exploration need V5 and a cloud run that records them.
  const timed = Boolean(acquisition && version === 5);
  const exploring = timed && runMode === 'eksplorasi';
  const chosenBread = existing ? sampleOptions.find(item => item.id === sampleId)?.breadType : breadType;
  const mlBlock = exploring ? 'sesi eksplorasi' : chosenBread && !isPlainBread(chosenBread) ? `jenis roti "${chosenBread}"`
    : timed && Number(samplingInput) < 60 ? 'sampling kurang dari 60 detik' : null;

  function showReceipt(current) {
    const complete = current.ended && !current.waiting && (current.mode === 'eksplorasi' ? current.sampled > 0 : current.sampled === current.samplingSeconds);
    const nextId = complete && !acquisition ? nextSampleId(current.sample.id) : '';
    setReceipt({ ...current, complete, nextId });
    if (complete && prefs.current?.notifyDone) notify('Sesi selesai', `${current.sample.id ?? 'Kontrol'} · ${current.sampled}${current.mode === 'eksplorasi' ? '' : `/${current.samplingSeconds}`} detik sampling tersimpan.`);
    if (complete && current.queueId) queueRef.current?.markDone(current.queueId);
    if (complete) {
      setSampleId(nextId);
      setSampleMode('new');
      setTrial('1');
    }
  }

  function finishCapture(current, ended = false) {
    capture.current = null;
    current.ended = ended;
    showReceipt(current);
    if (current.runId) onCaptureChange?.(null);
  }

  useEffect(() => {
    if (outbox) return outbox.subscribe(setOutboxState);
    setOutboxState(emptyOutbox);
  }, [outbox]);

  const preferredMode = settings?.usbMode;
  useEffect(() => {
    if (preferredMode && !session.current) setMode(preferredMode);
  }, [preferredMode]);

  useEffect(() => {
    mounted.current = true;
    const timer = setInterval(() => {
      if (!session.current || Date.now() - lastSignal.current < signalTimeout) return;
      setPhase(null);
      warming.current = false;
      setWarmup(null);
      setLive(null);
    }, 1_000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      void session.current?.close();
    };
  }, []);

  async function receive(event, connectionId) {
    if (!mounted.current) return;
    if (event.type === 'legacy') { setLegacy(true); return; }
    if (event.type === 'nativeDetected') {
      setPhase(null);
      setFault('Firmware RoNose USB terdeteksi. Putuskan USB, lalu pilih mode RoNose USB.');
      return;
    }
    if (event.type === 'warmup' && !warming.current) return;
    lastSignal.current = Date.now();
    if (event.type === 'state') {
      const current = capture.current;
      if (event.unconfirmed) {
        if (current?.runId) finishCapture(current);
        else capture.current = null;
        setFault('Alat tidak mengonfirmasi perintah. Periksa status sebelum mencoba lagi.');
      } else if (current?.armed && event.phase === 'SIAP') {
        finishCapture(current, true);
      } else if (current?.armed && ['PEMANASAN', 'GALAT_ADC'].includes(event.phase)) {
        if (current.runId) finishCapture(current);
        else capture.current = null;
      }
      if (lastPhase.current && lastPhase.current !== event.phase) {
        if (prefs.current?.operatorSound) beep();
        if (event.phase === 'PURGE' && prefs.current?.notifyPurge) notify('Purge dimulai', 'Keluarkan sampel dan buka ruang uji.');
        if (event.phase === 'TAHAN' && prefs.current?.notifyPurge) notify('Sampling selesai', 'Keluarkan sampel, lalu tekan Mulai purge.');
      }
      lastPhase.current = event.phase;
      setPhase(event.phase);
      warming.current = event.version === 5 && event.phase === 'PEMANASAN';
      if (!warming.current) setWarmup(null);
      if (event.phase === 'PEMANASAN' || event.phase === 'KALIBRASI') setBaselineValues(null);
      if (event.version === 5 && hasConfig.current) setTicksAfterConfig(count => Math.min(count + 1, 5));
      setVersion(event.version);
      setLegacy(false);
      if (event.version >= 4) setDeviceStatus(previous => previous?.pump === event.pump && previous.wifi === event.wifi
        ? previous : { pump: event.pump, wifi: event.wifi });
      if (!current || current.armed) setPending(null);
      if (event.phase !== 'SIAP') setLive(null);
      if (!['SAMPLING', 'PURGE'].includes(event.phase)) setReading(null);
      if (!['SAMPLING', 'PURGE', 'TAHAN'].includes(event.phase)) setSampleStatus(null);
    } else if (event.type === 'warmup') {
      setWarmup(event.seconds);
    } else if (event.type === 'live') {
      setLive(event.values);
    } else if (event.type === 'baseline') {
      setBaselineValues(event.values);
    } else if (event.type === 'hold') {
      setHoldSupported(true);
    } else if (event.type === 'build') {
      setFwBuild(event.build);
    } else if (event.type === 'config') {
      hasConfig.current = true;
      setDeviceConfig(event.config);
      if (!samplingEdited.current) setSamplingInput(String(event.config.sampling));
    } else if (event.type === 'reading') {
      const { unit, status, values, serial } = event;
      if (mode === 'blynk') setPhase(serial.phase);
      const current = capture.current;
      const sameSelection = current?.armed && current.condition === serial.condition && current.trial === serial.trial;
      if (sameSelection && current.session === null && serial.elapsed === 0 && serial.phase === 'SAMPLING') current.session = serial.session;
      const active = sameSelection && current.session === serial.session ? current : null;
      if (current?.armed && !active) {
        finishCapture(current);
        setFault('Rekaman dari alat tidak cocok dengan sesi yang diminta. Data masuk tanpa ID sampel.');
      }
      if (active && serial.elapsed <= active.lastElapsed) return;
      if (active) active.lastElapsed = serial.elapsed;
      if (serial.phase === 'PURGE' && purgeStart.current?.session !== serial.session) purgeStart.current = { session: serial.session, elapsed: serial.elapsed };
      if (serial.phase === 'SAMPLING') setSampleStatus(serial.condition === usbConditions[0] ? null : status);
      setReading(serial);
      function record(saved) {
        if (!mounted.current) return;
        if (connection.current === connectionId) {
          if (!saved) setLostRows(count => count + 1);
          else if (mode === 'blynk') setBlynkSaved(count => count + 1);
        }
        if (!active) return;
        if (saved) {
          active.saved += 1;
          if (serial.phase === 'SAMPLING') active.sampled += 1;
        }
        if (capture.current === active) refreshCounts(count => count + 1);
        else if (active.ended !== undefined) {
          showReceipt(active);
          if (!active.waiting && active.runId) onCaptureChange?.(null);
        }
      }
      try {
        const payload = { time: new Date().toISOString(), device: mode === 'blynk' ? 'ronose-blynk-usb' : 'ronose-usb', unit, status, values, serial, sample: active?.sample };
        if (saveReading) {
          let settle;
          const confirmation = new Promise(resolve => { settle = resolve; });
          if (await saveReading({ ...payload, runId: active?.runId }, settle) === 'queued') {
            if (active) {
              active.waiting += 1;
              if (active.ended !== undefined) showReceipt(active);
              else refreshCounts(count => count + 1);
            }
            void confirmation.then(saved => {
              if (active) active.waiting -= 1;
              record(saved);
            });
            return;
          }
        } else {
          const response = await fetch('/api/readings', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(3_000),
            body: JSON.stringify(payload),
          });
          if (response.status !== 201) throw Error('Reading was not saved');
        }
        record(true);
      } catch {
        record(false);
      }
    }
  }

  async function connect() {
    const connectionId = ++connection.current;
    setLink('opening');
    setFault('');
    setLegacy(false);
    setLostRows(0);
    setBlynkSaved(0);
    try {
      const port = await navigator.serial.requestPort();
      lastSignal.current = Date.now();
      let ended = false;
      const handle = await openUsbSession(port, event => receive(event, connectionId), intentional => {
        ended = true;
        session.current = null;
        if (!mounted.current) return;
        setLink('closed');
        lastPhase.current = null;
        setPhase(null);
        warming.current = false;
        setWarmup(null);
        setVersion(null);
        setLegacy(false);
        setDeviceStatus(null);
        setLive(null);
        setBaselineValues(null);
        setFwBuild(null);
        setHoldSupported(false);
        setTicksAfterConfig(0);
        hasConfig.current = false;
        setReading(null);
        setSampleStatus(null);
        setPending(null);
        const interrupted = capture.current;
        capture.current = null;
        if (interrupted?.armed) finishCapture(interrupted);
        if (!intentional) setFault('USB terputus. Sambungkan kembali sebelum memulai sesi baru.');
      }, { mode });
      if (!mounted.current) { await handle.close(); return; }
      if (ended) return;
      session.current = handle;
      setLink('open');
    } catch (error) {
      setLink('closed');
      if (error.name !== 'NotFoundError') setFault('Port USB tidak bisa dibuka. Tutup Serial Monitor atau bridge Python, lalu coba lagi.');
    }
  }

  async function start() {
    const handle = session.current;
    if (!handle || !canStart || capture.current || !form.current.reportValidity()) return;
    const sample = { id: sampleId.trim(), breadType: breadType.trim() || null, storageDays: storage === '' ? null : Number(storage) };
    const selected = usbConditions[condition];
    const runKind = exploring ? 'eksplorasi' : 'dataset';
    const samplingSeconds = timed && !exploring ? Number(samplingInput) : defaultSampling;
    if (!acquisition && !validSample(sample, selected)) {
      setFault('Periksa ID sampel, jenis roti, dan lama penyimpanan.');
      return;
    }
    const current = { sample, condition: selected, trial: Number(trial), session: null, lastElapsed: -1, saved: 0, sampled: 0, waiting: 0, mode: runKind, samplingSeconds, armed: !acquisition, queueId: queued.current };
    queued.current = null;
    capture.current = current;
    setReceipt(null);
    setLostRows(0);
    setPending(acquisition ? 'reserve' : 'start');
    setFault('');
    if (acquisition) {
      const draft = { sampleId: existing && !control ? sample.id : null, breadType: control || existing ? null : sample.breadType,
        storageDays: control ? null : sample.storageDays, condition: selected, trial: current.trial, mode: runKind, samplingSeconds,
        ...(baselineValues ? { baseline: baselineValues } : {}), ...(fwBuild ? { fwBuild } : {}) };
      const key = JSON.stringify(draft);
      const intent = reservation.current?.key === key ? reservation.current : { key, id: crypto.randomUUID() };
      reservation.current = intent;
      try {
        const run = await acquisition.reserveRun(intent.id, draft);
        reservation.current = null;
        if (!mounted.current) return;
        current.runId = intent.id;
        current.sample = { id: run.sampleId, breadType: run.breadType, storageDays: run.storageDays };
        refreshCatalog(value => value + 1);
        if (capture.current !== current || session.current !== handle) {
          if (!capture.current) {
            setFault('Sesi tersimpan, tetapi USB terputus sebelum alat dimulai.');
            onCaptureChange?.(null);
          }
          return;
        }
        if (Date.now() - lastSignal.current >= signalTimeout) {
          finishCapture(current);
          setPending(null);
          setFault('Sesi tersimpan, tetapi status alat tidak lagi diterima. Periksa USB sebelum mencoba lagi.');
          return;
        }
        current.armed = true;
        onCaptureChange?.(current.runId);
        setPending('start');
      } catch (error) {
        if (!mounted.current || capture.current !== current) return;
        capture.current = null;
        setPending(null);
        setFault(explainFirestoreError(error, 'Sesi'));
        return;
      }
    }
    try {
      if (runKind === 'eksplorasi') await handle.explore(Number(condition), current.trial);
      else {
        // Sent just before START so the board applies it to this run; it only answers while idle.
        if (handle.holdSupported) await handle.setHold(holdBefore);
        await handle.start(Number(condition), current.trial, samplingSeconds);
      }
    }
    catch {
      if (!mounted.current || capture.current !== current) return;
      if (current.runId) finishCapture(current);
      else capture.current = null;
      setPending(null);
      setFault('Sesi belum dimulai. Periksa koneksi USB dan pastikan alat siap.');
    }
  }

  async function stopExploration() {
    const handle = session.current;
    if (!handle || pending === 'stop') return;
    setPending('stop');
    setFault('');
    try { await handle.stop(); }
    catch (error) { if (mounted.current) { setPending(null); setFault(error.message); } }
  }

  async function startPurgeNow() {
    const handle = session.current;
    if (!handle || pending === 'purge') return;
    setPending('purge');
    setFault('');
    try { await handle.startPurge(); }
    catch (error) { if (mounted.current) { setPending(null); setFault(error.message); } }
  }

  async function calibrate() {
    if (!session.current || !ready || version < 2) return;
    setPending('calibrate');
    setFault('');
    try { await session.current.calibrate(); }
    catch { setPending(null); setFault('Kalibrasi belum dimulai. Pastikan alat masih siap.'); }
  }

  function fillFrom(item) {
    if (receipt?.waiting) return;
    const index = usbConditions.indexOf(item.condition);
    if (index < 0) return;
    setCondition(String(index));
    setSampleMode(item.sampleId ? 'existing' : 'new');
    setSampleId(item.sampleId ?? '');
    setBreadType(index === 0 ? '' : item.breadType ?? defaultBreadType);
    const day = /hari ke-(\d+)/.exec(item.condition)?.[1];
    setStorage(item.storageDays?.toString() ?? day ?? '');
    setTrial(String(item.trial));
    if (item.sampleId) refreshCatalog(value => value + 1);
    queued.current = item.id;
    setReceipt(null);
    setFault('');
  }

  // Each request from the queue card is a new object.
  useEffect(() => { if (fill?.item && !capture.current) fillFrom(fill.item); }, [fill]);

  function openOperator(event) {
    operatorOpener.current = event.currentTarget;
    setOperator(lazy(loadOperator));
  }

  function closeOperator() {
    setOperator(null);
    requestAnimationFrame(() => operatorOpener.current?.focus());
  }

  function prepareRepeat() {
    setSampleId(receipt.sample.id);
    if (acquisition) setSampleMode('existing');
    setBreadType(receipt.sample.breadType ?? '');
    setStorage(receipt.sample.storageDays?.toString() ?? '');
    setCondition(String(usbConditions.indexOf(receipt.condition)));
    setTrial(String(receipt.trial + Number(receipt.complete)));
    if (timed) {
      setRunMode(receipt.mode);
      if (receipt.mode === 'dataset') { samplingEdited.current = true; setSamplingInput(String(receipt.samplingSeconds)); }
    }
    setReceipt(null);
    form.current.elements.namedItem('trial').focus();
  }

  async function configureWifi(ssid, password) {
    const handle = session.current;
    if (!handle || !ready) throw Error('Tunggu sampai fase alat Siap.');
    setSavingWifi(true);
    try { return await handle.configureWifi(ssid, password); }
    finally { if (mounted.current) setSavingWifi(false); }
  }

  const isV4 = version >= 4;
  const wifi = phase && isV4 ? deviceStatus?.wifi : null;
  const busy = Boolean(pending || capture.current || savingWifi) || wifi === 'CONNECTING' || ['SAMPLING', 'PURGE', 'KALIBRASI', 'TAHAN'].includes(phase);
  const ready = link === 'open' && phase === 'SIAP' && !busy;
  const canStart = ready && !needsUpgrade && !needsSeries && !receipt?.waiting;
  const isBlynk = mode === 'blynk';
  const disconnectLocked = !isBlynk && busy && phase !== null;
  const activeRow = ['SAMPLING', 'PURGE'].includes(phase) && reading?.phase === phase ? reading : null;
  const activeCapture = capture.current;
  const runSampling = activeCapture?.armed ? activeCapture.mode === 'eksplorasi' ? null : activeCapture.samplingSeconds : version < 5 ? defaultSampling : null;
  const runPurgeStart = activeRow && purgeStart.current?.session === activeRow.session ? purgeStart.current.elapsed : version < 5 ? defaultSampling : null;
  const progress = !activeRow ? null : activeRow.phase === 'SAMPLING'
    ? `${activeRow.elapsed + 1}${runSampling ? ` / ${runSampling}` : ''}`
    : runPurgeStart === null ? '–' : `${activeRow.elapsed - runPurgeStart + 1}${version < 5 ? ' / 60' : ''}`;
  const canPurge = Boolean(link === 'open' && phase === 'TAHAN' && session.current);
  const canStop = Boolean(activeCapture?.armed && activeCapture.mode === 'eksplorasi' && phase === 'SAMPLING');
  const phaseLabel = link === 'closed' ? 'Terputus' : link === 'opening' ? 'Membuka port…' : phases[phase]?.[0] ?? 'Menunggu alat';
  const instruction = !supported ? 'Buka di Chrome atau Edge desktop untuk mengontrol ESP32 lewat USB.' : link === 'closed'
    ? 'Sambungkan alat untuk memulai. Form bisa diisi sebelum USB terhubung.' : link === 'opening'
      ? 'Pilih port ESP32 pada dialog browser.' : isBlynk
        ? phase ? 'Menerima data CSV dari alat.' : 'Menunggu data CSV. Mulai sesi dari aplikasi Blynk.'
        : !phase ? legacy ? 'Firmware Blynk terdeteksi. Pilih mode CSV Blynk lewat USB untuk merekam.' : 'Menunggu firmware RoNose USB.' : pending === 'reserve'
          ? 'Menyiapkan sesi di Firestore…' : pending
        ? 'Menunggu konfirmasi alat…' : phase === 'SIAP' && control
          ? 'Biarkan ruang uji kosong untuk sesi kontrol.' : phases[phase][1];
  const chipLabel = isBlynk && link === 'open' ? phase ? 'Menerima CSV' : 'Menunggu CSV' : phaseLabel;
  const baselineLabel = phase === 'KALIBRASI' ? 'Sedang diukur' : ['SIAP', 'SAMPLING', 'PURGE'].includes(phase) ? (baselineValues ? 'Terekam (6 kanal)' : 'Siap') : '–';
  const driftedChannels = ready && live && baselineValues
    ? sensors.filter(({ key }) => Math.abs(live[key] - baselineValues[key]) >= 40
      && (live[key] > baselineValues[key] * 1.12 || live[key] < baselineValues[key] * 0.85)).map(({ name }) => name)
    : [];
  const outdatedV5 = link === 'open' && !isBlynk && version === 5 && ticksAfterConfig >= 2 && fwBuild !== currentFwBuild;
  const pumpLabel = !phase || !deviceStatus ? 'Tidak diketahui' : deviceStatus.pump ? 'Menyala' : 'Mati';
  const device = {
    link, phase, warmup, label: chipLabel, version, blynk: isBlynk, baseline: isBlynk ? null : baselineLabel,
    pump: isV4 ? pumpLabel : null, wifi: isV4 ? wifiLabels[wifi] ?? 'Tidak diketahui' : null, locked: disconnectLocked,
    row: activeRow && { phase: activeRow.phase, elapsed: activeRow.phase === 'SAMPLING' ? activeRow.elapsed + 1 : runPurgeStart === null ? null : activeRow.elapsed - runPurgeStart + 1 },
    sampling: runSampling, purge: version < 5 ? defaultSampling : null, saved: activeCapture?.armed ? activeCapture.saved : null,
    waiting: outboxState.waiting, lost: lostRows, sample: activeCapture?.armed ? activeCapture.sample.id ?? 'Kontrol' : null, instruction,
  };
  const deviceKey = JSON.stringify(device);
  useEffect(() => { onDeviceChange?.(JSON.parse(deviceKey)); }, [deviceKey, onDeviceChange]);

  const connectButton = supported && (link === 'open'
    ? <button type="button" className="rn-button" data-tone="outline" aria-disabled={disconnectLocked} onClick={() => !disconnectLocked && void session.current?.close()}>Putuskan USB</button>
    : <button type="button" className="rn-button" data-tone="ink" disabled={link === 'opening'} onClick={connect}><Icon name="usb" />Sambungkan USB</button>);
  const headButton = link === 'open' && !isBlynk;
  const side = !isBlynk && supported && (live && phase === 'SIAP' || isV4 || (version && !isV4));

  return (
    <section className="rn-card rn-usb" aria-labelledby="usb-heading" hidden={hidden}>
      <div className="rn-card-row rn-usb-head">
        <CardHead icon="usb" title="Kontrol akuisisi" id="usb-heading" />
        <PhaseChip phase={phase} link={link} label={chipLabel} blynk={isBlynk} />
        {link === 'open' && !isBlynk && <button type="button" className="rn-button" onClick={openOperator}>Mode operator</button>}
        {headButton && connectButton}
      </div>
      <p className="rn-usb-instruction" role="status">{instruction}</p>
      {canPurge && <Notice tone="warn" className="rn-usb-purge" action={<button type="button" className="rn-button" data-tone="signal" disabled={pending === 'purge'} onClick={startPurgeNow}>{pending === 'purge' ? 'Memulai purge…' : 'Mulai purge'}</button>}>
        Sampling selesai dan pompa mati. Alat menunggu: keluarkan sampel, lalu tekan Mulai purge; pompa menyala selama purge. Purge mulai sendiri setelah 10 menit.</Notice>}
      {supported && !headButton && <div className="rn-usb-mode">
        <Field label="Mode USB"><Select value={mode} disabled={link !== 'closed'} onChange={event => {
          setMode(event.target.value);
          setFault('');
          setReceipt(previous => previous?.waiting ? previous : null);
        }}>
          <option value="roonose">RoNose USB (kontrol dari web)</option>
          <option value="blynk">CSV Blynk lewat USB</option>
        </Select></Field>
        {connectButton}
      </div>}
      {!supported && <Notice>Buka di Chrome atau Edge desktop untuk mengontrol ESP32 lewat USB.</Notice>}
      {link !== 'closed' && !isBlynk && <dl className="usb-status rn-usb-status">
        <div><dt>Fase alat</dt><dd>{phaseLabel}</dd></div>
        {warmup !== null && <div><dt>Sisa pemanasan</dt><dd><span className="numeric">{warmup}</span> detik</dd></div>}
        <div><dt>{phase === 'PURGE' || phase === 'TAHAN' ? 'Status akhir sampling' : 'Status roti'}</dt><dd>{['SAMPLING', 'PURGE', 'TAHAN'].includes(phase) ? sampleStatus ?? '–' : '–'}</dd></div>
        <div><dt>Baseline udara bersih</dt><dd>{baselineLabel}</dd></div>
        {fwBuild && <div><dt>Build firmware</dt><dd className="numeric">{fwBuild}</dd></div>}
        {isV4 && <>
          <div><dt>Pompa (relay)</dt><dd>{pumpLabel}</dd></div>
          <div><dt>Wi-Fi alat</dt><dd>{wifiLabels[wifi] ?? 'Tidak diketahui'}</dd></div>
        </>}
        {activeRow && <div><dt>Detik {phase === 'PURGE' ? 'purge' : 'sampling'}</dt><dd className="numeric">{progress}</dd></div>}
      </dl>}
      {fault && <Notice tone="error" role="alert">{fault}</Notice>}
      {outbox && <div role="status" className={outboxState.waiting ? undefined : 'visually-hidden'}>
        {outboxState.waiting > 0 ? <Notice tone="warn">{outboxState.waiting} bacaan menunggu internet. Dikirim otomatis; biarkan tab ini terbuka.</Notice>
          : outboxState.sent > 0 ? `${outboxState.sent} bacaan dari antrean tersimpan.` : null}
      </div>}
      {lostRows > 0 && <Notice tone="warn" role="status">{lostRows} pembacaan belum dikonfirmasi. {saveReading ? 'Periksa internet dan riwayat sebelum mengulang sesi.' : 'Biarkan situs dan server tetap terbuka selama sesi.'}</Notice>}
      {link === 'open' && !phase && !isBlynk && <Notice tone={legacy ? 'warn' : 'info'}>{legacy
        ? 'Putuskan USB untuk mengganti mode. Untuk kontrol dari web, buka halaman Alat dan gunakan firmware RoNose USB V5.'
        : 'Port USB terbuka, tetapi alat belum mengirim status. Cek port ESP32, firmware RoNose USB, dan USB CDC On Boot.'}</Notice>}
      {isBlynk && <>
        <p className="rn-usb-count"><b className="numeric">{blynkSaved}</b> <span>pembacaan tersimpan lewat USB pada sambungan terakhir.</span></p>
        <Notice>Mode ini tidak mengontrol alat atau menetapkan ID sampel.</Notice>
      </>}
      {supported && !isBlynk && <div className="rn-usb-body" data-side={side ? 'true' : undefined}>
        <div className="rn-usb-main">
          {activeCapture?.armed && <p className="rn-usb-active"><b className="numeric">{activeCapture.sample.id ?? 'Kontrol'}</b> · {activeCapture.condition} · Ulangan {activeCapture.trial}{activeCapture.sample.storageDays != null && ` · ${formatStorage(activeCapture.sample.storageDays)}`}{activeRow && ` · ${activeCapture.saved} tersimpan`}</p>}
          {activeRow && !activeCapture?.armed && <Notice>Sesi {activeRow.session} · Ulangan {activeRow.trial} · Tanpa ID sampel dari tab ini</Notice>}
          {receipt && <Notice tone={receipt.waiting ? 'info' : receipt.complete || receipt.mode === 'eksplorasi' ? 'ok' : 'warn'} role="status" className="rn-usb-receipt"
            action={(acquisition ? receipt.sample.id && (!receipt.complete || receipt.trial < 999) : receipt.complete && receipt.trial < 999)
              && <button type="button" className="rn-button" disabled={busy || receipt.waiting > 0} onClick={prepareRepeat}>{acquisition ? 'Ulangi sampel' : `Siapkan ulangan ${receipt.trial + 1}`}</button>}>
            <b className="numeric">{receipt.sample.id ?? 'Kontrol'}</b> · Ulangan {receipt.trial} · {receipt.waiting ? 'Menunggu konfirmasi' : receipt.mode === 'eksplorasi' ? 'Sesi eksplorasi selesai' : receipt.complete ? 'Sesi selesai' : 'Rekaman tidak lengkap'}: {receipt.sampled}{receipt.mode === 'eksplorasi' ? '' : `/${receipt.samplingSeconds}`} detik sampling dan {receipt.saved - receipt.sampled} detik purge tersimpan.{receipt.complete && !acquisition && (receipt.nextId ? ` ID berikutnya: ${receipt.nextId}.` : ' Isi ID sampel berikutnya.')}
          </Notice>}
          {receipt?.runId && receipt.sample.id && receipt.saved > 0 && acquisition?.saveLabel && <ObserverLabel key={receipt.runId} backend={acquisition} run={receipt} />}
          {queue?.next && !activeCapture && !busy && !receipt?.waiting && <div className="rn-usb-queue">
            <p><span className="rn-label">Berikutnya dari antrean</span> <b>{queueTitle(queue.next)}</b> · Ulangan {queue.next.trial}</p>
            <button type="button" className="rn-button" onClick={() => fillFrom(queue.next)}>Isi form</button>
          </div>}
          {acquisition && <SampleSeries backend={acquisition} revision={catalogRevision} show={!control && !existing} busy={busy}
            setSeries={setSeries} setSamples={setSampleOptions} />}
          <form ref={form} onSubmit={event => event.preventDefault()}>
            <fieldset className="rn-usb-form" disabled={busy || receipt?.waiting > 0} aria-label="Data sampel untuk sesi berikutnya">
              {!acquisition && <Field label="ID sampel"><input required value={sampleId} maxLength={40} placeholder="H201" autoComplete="off" spellCheck={false} onChange={event => { setSampleId(event.target.value); setTrial('1'); }} /></Field>}
              {(!acquisition || (!control && !existing)) && <Field label="Jenis roti"><input required={!control} value={breadType} maxLength={60} list={settings?.breadTypes?.length ? 'bread-types' : undefined} onChange={event => setBreadType(event.target.value)} />
                {settings?.breadTypes?.length > 0 && <datalist id="bread-types">{settings.breadTypes.map(item => <option key={item} value={item} />)}</datalist>}</Field>}
              <Field label="Kondisi pengamatan" className="rn-field-wide"><Select required value={condition} aria-describedby={oldFirmware ? 'condition-note' : undefined} onChange={event => {
                const next = event.target.value;
                if ((next === '0') !== control) { setBreadType(next === '0' ? '' : defaultBreadType); setStorage(''); }
                setCondition(next);
              }}>
                <option value="">Pilih kondisi</option>{usbConditions.map((label, index) => <option key={label} value={index} disabled={oldFirmware && index > legacyUsbMaxCondition}>{label}</option>)}
              </Select></Field>
              {acquisition && !control && <Field label="Pilihan sampel" className="rn-field-wide"><Select value={sampleMode} onChange={event => {
                setSampleMode(event.target.value);
                setSampleId('');
                setTrial('1');
                if (event.target.value === 'existing') refreshCatalog(value => value + 1);
              }}><option value="new">Sampel baru (ID otomatis)</option><option value="existing">Sampel yang ada</option></Select></Field>}
              {existing && !control && <Field label="ID sampel" className="rn-field-wide"><Select required value={sampleId} onChange={event => { setSampleId(event.target.value); setTrial('1'); }}>
                <option value="">{sampleOptions.length ? 'Pilih sampel' : 'Belum ada sampel'}</option>
                {sampleOptions.map(item => <option key={item.id} value={item.id}>{item.id} · {item.breadType}</option>)}
              </Select></Field>}
              {(!acquisition || !control) && <Field label="Lama penyimpanan (hari)"><input className="numeric" required={!control} type="number" min="0" max="10000" step="any" inputMode="decimal" value={storage} onChange={event => setStorage(event.target.value)} /></Field>}
              {timed && <Field label="Jenis sesi"><Select value={runMode} aria-describedby="run-mode-note" onChange={event => setRunMode(event.target.value)}>
                <option value="dataset">Dataset</option><option value="eksplorasi">Eksplorasi</option>
              </Select></Field>}
              {timed && !exploring && <Field label="Durasi sampling (detik)"><input className="numeric" required name="sampling" type="number" min="10" max="600" step="1" inputMode="numeric"
                value={samplingInput} onChange={event => { samplingEdited.current = true; setSamplingInput(event.target.value); }} /></Field>}
              <Field label="Ulangan ke-"><input className="numeric" required name="trial" type="number" min="1" max="999" step="1" value={trial} onChange={event => setTrial(event.target.value)} /></Field>
            </fieldset>
          </form>
          {holdSupported && timed && !exploring && <div className="rn-usb-hold">
            <button type="button" role="switch" className="rn-switch" id="hold-switch" aria-checked={holdBefore} aria-describedby="hold-note" disabled={busy} onClick={() => setHoldBefore(value => !value)}><span aria-hidden="true" /></button>
            <label htmlFor="hold-switch">Tunggu tombol sebelum purge</label>
            <p className="rn-note" id="hold-note">{holdBefore ? 'Setelah sampling alat berhenti dan menunggu. Purge mulai saat Anda menekan Mulai purge (otomatis setelah 10 menit).' : 'Purge mulai otomatis begitu sampling selesai.'}</p>
          </div>}
          {timed && <p className="rn-note" id="run-mode-note">{exploring
            ? 'Eksplorasi: berjalan sampai Anda menekan Hentikan sampling (paling lama 60 menit) dan tidak dinilai lengkap atau tidak lengkap.'
            : 'Dataset: durasi tetap, dinilai lengkap bila setiap detik sampling terekam. Purge berhenti saat sensor pulih.'}</p>}
          {acquisition && !control && <p className="rn-note rn-ml-hint" data-tone={mlBlock ? 'warn' : undefined}>
            {mlBlock ? `Sesi ini tidak akan dipakai melatih model: ${mlBlock}.` : 'Sesi ini bisa dipakai melatih model setelah diberi label pengamat.'} Model memakai sesi Roti tawar, Dataset, 60 detik.</p>}
          {oldFirmware && <Notice id="condition-note">Hari ke-5 sampai ke-7 memerlukan firmware RoNose USB V3.</Notice>}
          {outdatedV5 && <Notice tone="warn">Firmware V5 di alat belum versi terbaru ({currentFwBuild}). Perbarui firmware di halaman Alat dengan Bawaan situs.</Notice>}
          {driftedChannels.length > 0 && <Notice tone="warn">Bacaan saat ini bergeser dari baseline udara bersih ({driftedChannels.join(', ')}). Bila ruang uji masih kosong, tunggu sensor stabil lalu tekan Kalibrasi baseline sebelum memasukkan sampel.</Notice>}
          <div className="rn-usb-actions">
            {canStop && <button type="button" className="rn-button" data-tone="ink" disabled={pending === 'stop'} onClick={stopExploration}>{pending === 'stop' ? 'Menghentikan…' : 'Hentikan sampling'}</button>}
            {!canStop && !canPurge && <button type="button" className="rn-button" data-tone="ink" aria-disabled={!canStart} onClick={start}><Icon name="mulai" />{pending === 'reserve' ? 'Menyiapkan sesi…' : pending === 'start' ? 'Memulai…' : 'Mulai sesi'}</button>}
            <button type="button" className="rn-button" aria-disabled={!ready || version < 2} aria-describedby="calibration-note" onClick={calibrate}><Icon name="kalibrasi" />{pending === 'calibrate' ? 'Meminta kalibrasi…' : 'Kalibrasi baseline'}</button>
            <p className="rn-note" id="calibration-note">{version === 1 ? 'Kalibrasi manual memerlukan firmware RoNose USB V2 atau lebih baru.' : 'Kosongkan ruang uji sebelum kalibrasi baseline.'}</p>
          </div>
          {link === 'closed' && <a className="rn-button" href="#alat">Unggah firmware di Alat</a>}
        </div>
        {side && <div className="rn-usb-side">
          {live && phase === 'SIAP' && <div className="usb-live rn-usb-live">
            <div className="rn-usb-live-head"><h3 className="rn-card-title">Bacaan USB sekarang</h3><span className="rn-data">mV · belum disimpan</span></div>
            <dl>{sensors.map(({ key, name }) => <div key={key}><dt>{name}</dt><dd className="numeric">{formatNumber(live[key])}{baselineValues && <small className="rn-live-base"> · acuan {formatNumber(baselineValues[key])}</small>}</dd></div>)}</dl>
          </div>}
          {version >= 5 && <DeviceConfig config={deviceConfig} ready={ready} apply={values => session.current.setConfig(values)} />}
          {isV4 && <UsbWifiSettings ready={ready} saving={savingWifi} configure={configureWifi} />}
          {version && !isV4 && <Notice>Status pompa dan pengaturan Wi-Fi memerlukan RoNose USB V4 atau lebih baru.</Notice>}
        </div>}
      </div>}
      {OperatorMode && <Suspense fallback={<Notice role="status">Memuat mode operator…</Notice>}>
        <OperatorMode device={device} next={queue?.next} sound={Boolean(settings?.operatorSound)} canStart={canStart}
          onStart={start} onPurge={startPurgeNow} canPurge={canPurge} pending={pending} formReady={condition !== ''} onClose={closeOperator} />
      </Suspense>}
    </section>
  );
}
