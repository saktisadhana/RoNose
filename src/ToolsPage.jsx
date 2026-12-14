import { useEffect, useRef, useState } from 'react';
import { CardHead, Notice, Pills } from './rn.jsx';

const parts = [['bootloader.bin', 0, 0x8000], ['partitions.bin', 0x8000, 0x9000],
  ['boot_app0.bin', 0xe000, 0x10000], ['roonose-usb-v5.bin', 0x10000, 0x150000]];

function validManifest(manifest) {
  return manifest?.version === 5 && manifest.chip === 'ESP32-C3' && manifest.flashMode === 'dio' &&
    manifest.flashFreq === '80m' && manifest.flashSize === '4MB' && Number.isFinite(Date.parse(manifest.builtAt)) &&
    Array.isArray(manifest.parts) && manifest.parts.length === parts.length && parts.every(([file, address, end], i) => {
      const part = manifest.parts[i];
      return part?.file === file && part.address === address && Number.isInteger(part.size) &&
        part.size > 0 && part.size <= end - address && typeof part.sha256 === 'string' && /^[a-f0-9]{64}$/.test(part.sha256);
    });
}

const steps = {
  idle: 'Siap memasang',
  select: 'Menunggu pilihan port ESP32…',
  download: 'Mengunduh berkas firmware…',
  connect: 'Menyambung ke bootloader ESP32…',
  write: 'Menulis firmware…',
  reset: 'Memulai ulang alat…',
  done: 'Firmware terpasang',
  error: 'Pemasangan gagal',
};

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function download(manifest, onStep) {
  onStep('download');
  return Promise.all(manifest.parts.map(async part => {
    const response = await fetch(`/firmware/${part.file}`, { cache: 'no-cache' });
    if (!response.ok) throw Error(`Berkas ${part.file} tidak tersedia.`);
    const data = new Uint8Array(await response.arrayBuffer());
    if (data.length !== part.size || await sha256(data) !== part.sha256) throw Error(`Berkas ${part.file} rusak saat diunduh. Muat ulang halaman.`);
    return { data, address: part.address };
  }));
}

// An uploaded file replaces only the app partition, so bootloader, partitions and NVS (Wi-Fi, run config) stay.
const appAddress = 0x10000;
const appLimit = 0x140000;
export function checkAppImage(bytes) {
  if (bytes.length < 256 || bytes[0] !== 0xe9) return 'Bukan image firmware ESP32. Pilih berkas .ino.bin hasil Export Compiled Binary.';
  if ((bytes[12] | bytes[13] << 8) !== 5) return 'Firmware ini dikompilasi untuk chip lain, bukan ESP32-C3.';
  if (new DataView(bytes.buffer, bytes.byteOffset).getUint32(32, true) !== 0xabcd5432) return 'Ini bukan berkas aplikasi (mungkin bootloader). Pilih berkas .ino.bin, bukan .bootloader.bin.';
  if (bytes.length > appLimit) return 'Berkas lebih besar dari partisi aplikasi 1,25 MB. Jangan pilih .merged.bin.';
  return '';
}

async function flash(port, files, options, onStep, onProgress) {
  const { ESPLoader, Transport } = await import('esptool-js');
  const transport = new Transport(port, false);
  try {
    onStep('connect');
    const loader = new ESPLoader({ transport, baudrate: 460800, romBaudrate: 115200, terminal: { clean() {}, write() {}, writeLine() {} } });
    const chip = await loader.main();
    if (!/ESP32-C3/i.test(chip)) throw Error(`Chip terdeteksi ${chip}, bukan ESP32-C3.`);
    onStep('write');
    const total = files.reduce((sum, file) => sum + file.data.length, 0);
    const before = index => files.slice(0, index).reduce((sum, file) => sum + file.data.length, 0);
    await loader.writeFlash({ fileArray: files, ...options,
      eraseAll: false, compress: true, reportProgress: (index, written) => onProgress((before(index) + written) / total) });
    onStep('reset');
    await loader.after('hard_reset');
    return chip;
  } finally {
    await transport.disconnect().catch(() => {});
  }
}

function Flasher({ deviceConnected }) {
  const [manifest, setManifest] = useState(null);
  const [step, setStep] = useState('idle');
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const [source, setSource] = useState('bundled');
  const [upload, setUpload] = useState(null);
  const installing = useRef(false);
  const busy = !['idle', 'done', 'error'].includes(step);
  const supported = Boolean(navigator.serial?.requestPort && globalThis.crypto?.subtle);
  const ready = source === 'bundled' ? Boolean(manifest) : Boolean(upload?.data);

  async function pick(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setStep('idle');
    setMessage('');
    const data = new Uint8Array(await file.arrayBuffer());
    const error = checkAppImage(data);
    setUpload(error ? { name: file.name, error }
      : { name: file.name, data, size: data.length, modified: file.lastModified, sha: (await sha256(data)).slice(0, 12) });
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch('/firmware/manifest.json', { cache: 'no-cache', signal: controller.signal }).then(response => response.ok ? response.json() : false)
      .then(value => setManifest(validManifest(value) ? value : false)).catch(() => { if (!controller.signal.aborted) setManifest(false); });
    return () => controller.abort();
  }, []);

  async function install() {
    if (!supported || !ready || deviceConnected || installing.current) return;
    const bundled = source === 'bundled';
    installing.current = true;
    setMessage('');
    setProgress(0);
    setStep('select');
    try {
      const port = await navigator.serial.requestPort();
      const files = bundled ? await download(manifest, setStep) : [{ data: upload.data, address: appAddress }];
      const options = bundled ? { flashMode: manifest.flashMode, flashFreq: manifest.flashFreq, flashSize: manifest.flashSize }
        : { flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep' };
      const chip = await flash(port, files, options, setStep, setProgress);
      setStep('done');
      setMessage(`${chip} diperbarui ke ${bundled ? `RoNose USB V${manifest.version}` : upload.name}. Sambungkan kembali dari Monitoring dan tunggu alat siap.`);
    } catch (error) {
      if (error.name === 'NotFoundError') { setStep('idle'); return; }
      setStep('error');
      setMessage(error.name === 'InvalidStateError'
        ? 'Port sedang dipakai. Putuskan USB di Monitoring, tutup Serial Monitor, lalu coba lagi.'
        : `${error.message} Bila tetap gagal, tahan tombol BOOT saat menekan RESET, lalu coba lagi.`);
    } finally { installing.current = false; }
  }

  return (
    <section className="rn-card rn-tool-card" aria-labelledby="flash-title">
      <CardHead icon="usb" id="flash-title" title="Perbarui firmware alat" />
      <Pills label="Sumber firmware" items={[['bundled', 'Bawaan situs'], ['file', 'Berkas dari komputer']]} value={source}
        disabled={busy ? ['bundled', 'file'] : []} onChange={value => { setSource(value); setStep('idle'); setMessage(''); }} />
      {source === 'bundled'
        ? <p className="rn-note">{manifest ? `RoNose USB V${manifest.version} · ${manifest.chip} · build ${new Date(manifest.builtAt).toLocaleDateString('id-ID')}` : manifest === false ? 'Manifest firmware tidak tersedia atau tidak cocok. Muat ulang sebelum memasang.' : 'Memuat info firmware…'}</p>
        : <div className="rn-tool-upload">
          <p className="rn-note">Untuk klasifikasi atau model TinyML yang baru dikompilasi, tanpa deploy ulang situs. Pilih <code>roonose_usb.ino.bin</code> dari <b>Sketch › Export Compiled Binary</b>. Hanya partisi aplikasi (0x10000) yang ditulis. <a href="https://github.com/saktisadhana/RoNose/blob/main/docs/firmware-update.md" target="_blank" rel="noreferrer">Panduan membuat berkas</a></p>
          <label className="rn-button" data-busy={busy || undefined}>
            <input type="file" accept=".bin,application/octet-stream" disabled={busy} onChange={event => void pick(event)} />
            Pilih berkas .bin
          </label>
          {upload?.error && <Notice tone="error" role="alert">{upload.name}: {upload.error}</Notice>}
          {upload?.data && <p className="rn-note rn-data">{upload.name} · {(upload.size / 1024).toFixed(0)} KB · diubah {new Date(upload.modified).toLocaleString('id-ID')} · sha256 {upload.sha}…</p>}
        </div>}
      <ol className="rn-tool-steps">
        <li>Putuskan USB di halaman Monitoring dan tutup Arduino Serial Monitor.</li>
        <li>Tekan <b>Pasang firmware</b>, lalu pilih port ESP32-C3.</li>
        <li>Jangan cabut kabel sampai status <b>Firmware terpasang</b>. Untuk perangkat dengan tata letak partisi RoNose, pemasang tidak menimpa partisi pengaturan Wi-Fi dan sesi.</li>
      </ol>
      {!supported ? <Notice tone="warn">Browser ini tidak mendukung Web Serial. Buka di Chrome atau Edge desktop melalui HTTPS atau localhost.</Notice> : <>
        {deviceConnected && <Notice tone="warn">Putuskan sambungan USB di Monitoring atau Sesi sebelum memasang firmware.</Notice>}
        <Notice tone={step === 'done' ? 'ok' : step === 'error' ? 'error' : 'info'} role="status">{steps[step]}{message && ` · ${message}`}</Notice>
        {step === 'write' && <progress max="1" value={progress} aria-label="Kemajuan penulisan firmware" />}
        <div><button className="rn-button" data-tone="ink" type="button" disabled={!ready || busy || deviceConnected} onClick={install}>{busy ? 'Memasang…' : 'Pasang firmware'}</button></div>
      </>}
    </section>
  );
}

const protocol = [
  ['START c t s', 'Mulai sesi dataset: kondisi c, ulangan t, sampling s detik (10–600).'],
  ['EXPLORE c t', 'Mulai eksplorasi. Sampling dibatasi hingga 60 menit.'],
  ['STOP', 'Akhiri sampling eksplorasi dan mulai purge.'],
  ['HOLD 0|1', 'Hanya saat Siap. 1: sesi dataset berikutnya berhenti di fase TAHAN setelah sampling (tanpa bacaan tersimpan) sampai PURGE tiba. Alat membalas HOLD,0 atau HOLD,1.'],
  ['PURGE', 'Hanya saat TAHAN: mulai purge. Alat memulai sendiri setelah 600 detik.'],
  ['CONFIG_GET', 'Baca konfigurasi durasi dan ambang pemulihan dari alat.'],
  ['CONFIG_SET s min maks pulih', 'Simpan sampling, purge minimum/maksimum (detik) dan ambang pulih (% baseline) di NVS.'],
  ['WARMUP,<detik>', 'Sisa waktu pemanasan menurut alat.'],
  ['BASELINE,<enam nilai>', 'Acuan udara bersih dalam mV, urutan MQ-2, MQ-3, MQ-4, MQ-5, MQ-8, MQ-9.'],
  ['DONE,sesi,s,purge,pulih', 'Dikirim alat saat purge selesai; pulih = 0 bila batas maksimum tercapai.'],
];

export default function ToolsPage({ local, deviceConnected }) {
  return (
    <div className="rn-stack">
      <div className="rn-heading"><h1>Alat</h1><p>Pasang firmware dan lihat format pesan USB RoNose.</p></div>
      <Flasher deviceConnected={deviceConnected} />
      <section className="rn-card rn-tool-card" aria-labelledby="protocol-title">
        <CardHead icon="info" id="protocol-title" title="Protokol USB V5" />
        <p className="rn-note">Perintah dan balasan teks pada 115200 baud, satu pesan per baris.</p>
        <dl className="rn-tool-protocol">{protocol.map(([command, text]) => <div key={command}><dt className="rn-data">{command}</dt><dd className="rn-note">{text}</dd></div>)}</dl>
      </section>
      {local && <section className="rn-card rn-tool-card" aria-labelledby="sketch-title">
        <CardHead icon="pengaturan" id="sketch-title" title="Ubah sketch sendiri" />
        <p className="rn-note">Di komputer yang tersambung ke ESP32, jalankan <code>python scripts/firmware_uploader.py</code> dari folder proyek untuk menyunting, mengompilasi, dan mengunggah sketch. Kode tidak dikirim ke Firebase.</p>
      </section>}
    </div>
  );
}
