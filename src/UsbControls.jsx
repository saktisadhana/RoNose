import { useEffect, useRef, useState } from 'react';
import { sensors, formatNumber } from './readings.mjs';
import { openUsbSession } from './webSerial.mjs';
import { formatStorage, legacyUsbMaxCondition, nextSampleId, usbConditions, validSample } from './sampleMeta.mjs';
import UsbWifiSettings from './UsbWifiSettings.jsx';

const phases = {
  PEMANASAN: ['Pemanasan', 'Kosongkan ruang uji untuk kalibrasi awal.'],
  KALIBRASI: ['Kalibrasi', 'Alat sedang mengukur acuan udara bersih.'],
  SIAP: ['Siap', 'Masukkan sampel saat siap, lalu tekan Mulai sesi.'],
  SAMPLING: ['Sampling', 'Biarkan sampel di ruang uji.'],
  PURGE: ['Purge', 'Keluarkan sampel dan buka ruang uji.'],
  GALAT_ADC: ['Galat ADC', 'ADS1115 tidak terdeteksi. Periksa sambungan PCB dan nyalakan ulang.'],
};
const wifiLabels = { UNSET: 'Belum diatur', CONNECTING: 'Menyambungkan', CONNECTED: 'Tersambung', OFFLINE: 'Tidak tersambung' };

export default function UsbControls({ hidden, saveReading }) {
  const session = useRef(null);
  const lastSignal = useRef(0);
  const mounted = useRef(false);
  const capture = useRef(null);
  const form = useRef(null);
  const [link, setLink] = useState('closed');
  const [phase, setPhase] = useState(null);
  const [version, setVersion] = useState(null);
  const [legacy, setLegacy] = useState(false);
  const [deviceStatus, setDeviceStatus] = useState(null);
  const [savingWifi, setSavingWifi] = useState(false);
  const [live, setLive] = useState(null);
  const [sampleId, setSampleId] = useState('');
  const [breadType, setBreadType] = useState('Roti tawar');
  const [storage, setStorage] = useState('');
  const [condition, setCondition] = useState('');
  const [trial, setTrial] = useState('1');
  const [pending, setPending] = useState(null);
  const [reading, setReading] = useState(null);
  const [sampleStatus, setSampleStatus] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [fault, setFault] = useState('');
  const [lostRows, setLostRows] = useState(0);
  const supported = Boolean(navigator.serial);
  const control = condition === '0';
  const oldFirmware = version !== null && version < 3;
  const needsUpgrade = oldFirmware && Number(condition) > legacyUsbMaxCondition;

  useEffect(() => {
    mounted.current = true;
    const timer = setInterval(() => {
      if (!session.current || Date.now() - lastSignal.current < 5_000) return;
      setPhase(null);
      setLive(null);
    }, 1_000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      void session.current?.close();
    };
  }, []);

  async function receive(event) {
    if (!mounted.current) return;
    if (event.type === 'legacy') { setLegacy(true); return; }
    lastSignal.current = Date.now();
    if (event.type === 'state') {
      const current = capture.current;
      if (event.unconfirmed) {
        capture.current = null;
        setFault('Alat tidak mengonfirmasi perintah. Periksa status sebelum mencoba lagi.');
      } else if (event.phase === 'SIAP' && current) {
        const complete = current.lastElapsed === 119 && current.saved === 120;
        const nextId = complete ? nextSampleId(current.sample.id) : '';
        setReceipt({ ...current, complete, nextId });
        if (complete) {
          setSampleId(nextId);
          setTrial('1');
        }
        capture.current = null;
      } else if (event.phase === 'PEMANASAN' || event.phase === 'GALAT_ADC') {
        capture.current = null;
      }
      setPhase(event.phase);
      setVersion(event.version);
      setLegacy(false);
      if (event.version === 4) setDeviceStatus(previous => previous?.pump === event.pump && previous.wifi === event.wifi
        ? previous : { pump: event.pump, wifi: event.wifi });
      setPending(null);
      if (event.phase !== 'SIAP') setLive(null);
      if (!['SAMPLING', 'PURGE'].includes(event.phase)) setReading(null);
      if (event.phase !== 'SAMPLING' && event.phase !== 'PURGE') setSampleStatus(null);
    } else if (event.type === 'live') {
      setLive(event.values);
    } else {
      const { unit, status, values, serial } = event;
      const current = capture.current;
      const sameSelection = current && current.condition === serial.condition && current.trial === serial.trial;
      if (sameSelection && current.session === null && serial.elapsed === 0 && serial.phase === 'SAMPLING') current.session = serial.session;
      const active = sameSelection && current.session === serial.session ? current : null;
      if (current && !active) {
        setReceipt({ ...current, complete: false });
        capture.current = null;
        setFault('Rekaman dari alat tidak cocok dengan sesi yang diminta. Data masuk tanpa ID sampel.');
      }
      if (active && serial.elapsed <= active.lastElapsed) return;
      if (active) active.lastElapsed = serial.elapsed;
      if (serial.phase === 'SAMPLING') setSampleStatus(serial.condition === usbConditions[0] ? null : status);
      setReading({ ...serial, saved: active?.saved ?? null });
      try {
        const payload = { time: new Date().toISOString(), device: 'ronose-usb', unit, status, values, serial, sample: active?.sample };
        if (saveReading) await saveReading(payload);
        else {
          const response = await fetch('/api/readings', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(3_000),
            body: JSON.stringify(payload),
          });
          if (response.status !== 201) throw Error('Reading was not saved');
        }
        if (active) {
          active.saved += 1;
          if (mounted.current && capture.current === active) setReading({ ...serial, saved: active.saved });
        }
      } catch {
        if (mounted.current) setLostRows(count => count + 1);
      }
    }
  }

  async function connect() {
    setLink('opening');
    setFault('');
    setLegacy(false);
    setLostRows(0);
    try {
      const port = await navigator.serial.requestPort();
      lastSignal.current = Date.now();
      let ended = false;
      const handle = await openUsbSession(port, receive, intentional => {
        ended = true;
        session.current = null;
        if (!mounted.current) return;
        setLink('closed');
        setPhase(null);
        setVersion(null);
        setLegacy(false);
        setDeviceStatus(null);
        setLive(null);
        setReading(null);
        setSampleStatus(null);
        setPending(null);
        const interrupted = capture.current;
        capture.current = null;
        if (interrupted) setReceipt({ ...interrupted, complete: false });
        if (!intentional) setFault('USB terputus. Sambungkan kembali sebelum memulai sesi baru.');
      });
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
    if (!session.current || !ready || capture.current || needsUpgrade || !form.current.reportValidity()) return;
    const sample = { id: sampleId.trim(), breadType: breadType.trim() || null, storageDays: storage === '' ? null : Number(storage) };
    const selected = usbConditions[condition];
    if (!validSample(sample, selected)) {
      setFault('Periksa ID sampel, jenis roti, dan lama penyimpanan.');
      return;
    }
    capture.current = { sample, condition: selected, trial: Number(trial), session: null, lastElapsed: -1, saved: 0 };
    setReceipt(null);
    setLostRows(0);
    setPending('start');
    setFault('');
    try { await session.current.start(Number(condition), Number(trial)); }
    catch {
      capture.current = null;
      setPending(null);
      setFault('Sesi belum dimulai. Periksa koneksi USB dan pastikan alat siap.');
    }
  }

  async function calibrate() {
    if (!session.current || !ready || version < 2) return;
    setPending('calibrate');
    setFault('');
    try { await session.current.calibrate(); }
    catch { setPending(null); setFault('Kalibrasi belum dimulai. Pastikan alat masih siap.'); }
  }

  function prepareRepeat() {
    setSampleId(receipt.sample.id);
    setBreadType(receipt.sample.breadType ?? '');
    setStorage(receipt.sample.storageDays?.toString() ?? '');
    setCondition(String(usbConditions.indexOf(receipt.condition)));
    setTrial(String(receipt.trial + 1));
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

  const isV4 = version === 4;
  const wifi = phase && isV4 ? deviceStatus?.wifi : null;
  const busy = Boolean(pending || capture.current || savingWifi) || wifi === 'CONNECTING' || ['SAMPLING', 'PURGE', 'KALIBRASI'].includes(phase);
  const ready = link === 'open' && phase === 'SIAP' && !busy;
  const disconnectLocked = busy && phase !== null;
  const activeRow = ['SAMPLING', 'PURGE'].includes(phase) && reading?.phase === phase ? reading : null;
  const activeCapture = capture.current;
  const phaseLabel = link === 'closed' ? 'Terputus' : link === 'opening' ? 'Membuka port…' : phases[phase]?.[0] ?? 'Menunggu alat';
  const instruction = !supported ? 'Buka di Chrome atau Edge desktop untuk mengontrol ESP32 lewat USB.' : link === 'closed'
    ? 'Sambungkan alat untuk memulai. Form bisa diisi sebelum USB terhubung.' : link === 'opening'
      ? 'Pilih port ESP32 pada dialog browser.' : !phase ? legacy ? 'Firmware Blynk terdeteksi. Web tidak bisa memulai sesi pada firmware ini.' : 'Menunggu firmware RoNose USB.' : pending
        ? 'Menunggu konfirmasi alat…' : phase === 'SIAP' && control
          ? 'Biarkan ruang uji kosong untuk sesi kontrol.' : phases[phase][1];
  return (
    <section className="usb-panel" aria-labelledby="usb-heading" hidden={hidden}>
      <div className="section-title usb-title">
        <div><h2 id="usb-heading">Kontrol akuisisi</h2><p role="status">{instruction}</p></div>
        {supported && (link === 'open' ? <button type="button" className="button quiet" aria-disabled={disconnectLocked} onClick={() => !disconnectLocked && void session.current?.close()}>Putuskan USB</button> :
          <button type="button" className="button quiet" disabled={link === 'opening'} onClick={connect}>Sambungkan USB</button>)}
      </div>
      <dl className="usb-status">
        <div><dt>Fase alat</dt><dd>{phaseLabel}</dd></div>
        <div><dt>{phase === 'PURGE' ? 'Status akhir sampling' : 'Status roti'}</dt><dd>{['SAMPLING', 'PURGE'].includes(phase) ? sampleStatus ?? '–' : '–'}</dd></div>
        <div><dt>Baseline udara bersih</dt><dd>{phase === 'KALIBRASI' ? 'Sedang diukur' : ['SIAP', 'SAMPLING', 'PURGE'].includes(phase) ? 'Siap' : '–'}</dd></div>
        {isV4 && <>
          <div><dt>Pompa (relay)</dt><dd>{!phase || !deviceStatus ? 'Tidak diketahui' : deviceStatus.pump ? 'Menyala' : 'Mati'}</dd></div>
          <div><dt>Wi-Fi alat</dt><dd>{wifiLabels[wifi] ?? 'Tidak diketahui'}</dd></div>
        </>}
        {activeRow && <div><dt>Detik {phase === 'PURGE' ? 'purge' : 'sampling'}</dt><dd className="numeric">{activeRow.elapsed % 60 + 1} / 60</dd></div>}
      </dl>
      {activeCapture && <p className="usb-receipt"><b>{activeCapture.sample.id}</b> · {activeCapture.condition} · Ulangan {activeCapture.trial} · {formatStorage(activeCapture.sample.storageDays)}{activeRow?.saved != null && ` · ${activeRow.saved} tersimpan`}</p>}
      {activeRow && !activeCapture && <p className="usb-receipt">Sesi {activeRow.session} · Ulangan {activeRow.trial} · Tanpa ID sampel dari tab ini</p>}
      {receipt && <p className="usb-receipt" role="status"><b>{receipt.sample.id}</b> · Ulangan {receipt.trial} · {receipt.complete ? 'Sesi selesai' : 'Rekaman tidak lengkap'}: {receipt.saved}/120 tersimpan.{receipt.complete && (receipt.nextId ? ` ID berikutnya: ${receipt.nextId}.` : ' Isi ID sampel berikutnya.')}</p>}
      {fault && <p role="alert" className="usb-error">{fault}</p>}
      {link === 'open' && !phase && <p className="usb-receipt">{legacy
        ? 'Unggah RoNose USB V4 dengan USB CDC On Boot aktif, lalu sambungkan ulang.'
        : 'Port USB terbuka, tetapi alat belum mengirim status. Cek port ESP32, firmware RoNose USB, dan USB CDC On Boot.'}</p>}
      {supported && <>
        <form ref={form} onSubmit={event => event.preventDefault()}>
          <fieldset className="usb-form" disabled={busy} aria-label="Data sampel untuk sesi berikutnya">
            <label>ID sampel<input required value={sampleId} maxLength={40} placeholder="H201" autoComplete="off" spellCheck={false} onChange={event => { setSampleId(event.target.value); setTrial('1'); }} /></label>
            <label>Jenis roti<input required={!control} value={breadType} maxLength={60} onChange={event => setBreadType(event.target.value)} /></label>
            <label>Kondisi pengamatan<select required value={condition} aria-describedby={oldFirmware ? 'condition-note' : undefined} onChange={event => {
              const next = event.target.value;
              if ((next === '0') !== control) { setBreadType(next === '0' ? '' : 'Roti tawar'); setStorage(''); }
              setCondition(next);
            }}>
              <option value="">Pilih kondisi</option>{usbConditions.map((label, index) => <option key={label} value={index} disabled={oldFirmware && index > legacyUsbMaxCondition}>{label}</option>)}
            </select></label>
            <label>Lama penyimpanan (hari)<input required={!control} type="number" min="0" max="10000" step="any" inputMode="decimal" value={storage} onChange={event => setStorage(event.target.value)} /></label>
            <label>Ulangan ke-<input required name="trial" type="number" min="1" max="999" step="1" value={trial} onChange={event => setTrial(event.target.value)} /></label>
          </fieldset>
        </form>
        {oldFirmware && <p className="sample-note usb-calibration-note" id="condition-note">Hari ke-5 sampai ke-7 memerlukan firmware RoNose USB V3.</p>}
        <div className="usb-actions">
          <button type="button" className="button export" aria-disabled={!ready || needsUpgrade} onClick={start}>{pending === 'start' ? 'Memulai…' : 'Mulai sesi'}</button>
          <button type="button" className="button quiet" aria-disabled={!ready || version < 2} aria-describedby="calibration-note" onClick={calibrate}>{pending === 'calibrate' ? 'Meminta kalibrasi…' : 'Kalibrasi baseline'}</button>
          {receipt?.complete && receipt.trial < 999 && <button type="button" className="button quiet" disabled={busy} onClick={prepareRepeat}>Siapkan ulangan {receipt.trial + 1}</button>}
        </div>
        <p className="sample-note usb-calibration-note" id="calibration-note">{version === 1 ? 'Kalibrasi manual memerlukan firmware RoNose USB V2 atau lebih baru.' : 'Kosongkan ruang uji sebelum kalibrasi baseline.'}</p>
        {isV4 && <UsbWifiSettings ready={ready} saving={savingWifi} configure={configureWifi} />}
        {version && !isV4 && <p className="sample-note usb-calibration-note">Status pompa dan pengaturan Wi-Fi memerlukan RoNose USB V4.</p>}
      </>}
      {live && phase === 'SIAP' && <div className="usb-live"><p>Bacaan USB sekarang (mV), belum disimpan</p><dl>{sensors.map(({ key, name }) => <div key={key}><dt>{name}</dt><dd className="numeric">{formatNumber(live[key])}</dd></div>)}</dl></div>}
      {lostRows > 0 && <p role="status" className="usb-error">{lostRows} pembacaan belum dikonfirmasi. {saveReading ? 'Periksa internet dan riwayat sebelum mengulang sesi.' : 'Biarkan situs dan server tetap terbuka selama sesi.'}</p>}
    </section>
  );
}
