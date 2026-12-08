import { useEffect, useRef, useState } from 'react';
import { CardHead, Notice } from './rn.jsx';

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

// Writes bootloader, partition table, boot selector, and app separately so NVS (Wi-Fi, run config) survives.
async function flash(port, manifest, onStep, onProgress) {
  onStep('download');
  const files = await Promise.all(manifest.parts.map(async part => {
    const response = await fetch(`/firmware/${part.file}`, { cache: 'no-cache' });
    if (!response.ok) throw Error(`Berkas ${part.file} tidak tersedia.`);
    const data = new Uint8Array(await response.arrayBuffer());
    if (data.length !== part.size || await sha256(data) !== part.sha256) throw Error(`Berkas ${part.file} rusak saat diunduh. Muat ulang halaman.`);
    return { data, address: part.address };
  }));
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
    await loader.writeFlash({ fileArray: files, flashMode: manifest.flashMode, flashFreq: manifest.flashFreq, flashSize: manifest.flashSize,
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
  const installing = useRef(false);
  const busy = !['idle', 'done', 'error'].includes(step);
  const supported = Boolean(navigator.serial?.requestPort && globalThis.crypto?.subtle);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/firmware/manifest.json', { cache: 'no-cache', signal: controller.signal }).then(response => response.ok ? response.json() : false)
      .then(value => setManifest(validManifest(value) ? value : false)).catch(() => { if (!controller.signal.aborted) setManifest(false); });
    return () => controller.abort();
  }, []);

  async function install() {
    if (!supported || !manifest || deviceConnected || installing.current) return;
    installing.current = true;
    setMessage('');
    setProgress(0);
    setStep('select');
    try {
      const port = await navigator.serial.requestPort();
      const chip = await flash(port, manifest, setStep, setProgress);
      setStep('done');
      setMessage(`${chip} diperbarui ke RoNose USB V${manifest.version}. Sambungkan kembali dari Monitoring dan tunggu alat siap.`);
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
      <p className="rn-note">{manifest ? `RoNose USB V${manifest.version} · ${manifest.chip} · build ${new Date(manifest.builtAt).toLocaleDateString('id-ID')}` : manifest === false ? 'Manifest firmware tidak tersedia atau tidak cocok. Muat ulang sebelum memasang.' : 'Memuat info firmware…'}</p>
      <ol className="rn-tool-steps">
        <li>Putuskan USB di halaman Monitoring dan tutup Arduino Serial Monitor.</li>
        <li>Tekan <b>Pasang firmware</b>, lalu pilih port ESP32-C3.</li>
        <li>Jangan cabut kabel sampai status <b>Firmware terpasang</b>. Untuk perangkat dengan tata letak partisi RoNose, pemasang tidak menimpa partisi pengaturan Wi-Fi dan sesi.</li>
      </ol>
      {!supported ? <Notice tone="warn">Browser ini tidak mendukung Web Serial. Buka di Chrome atau Edge desktop melalui HTTPS atau localhost.</Notice> : <>
        {deviceConnected && <Notice tone="warn">Putuskan sambungan USB di Monitoring atau Sesi sebelum memasang firmware.</Notice>}
        <Notice tone={step === 'done' ? 'ok' : step === 'error' ? 'error' : 'info'} role="status">{steps[step]}{message && ` · ${message}`}</Notice>
        {step === 'write' && <progress max="1" value={progress} aria-label="Kemajuan penulisan firmware" />}
        <div><button className="rn-button" data-tone="ink" type="button" disabled={!manifest || busy || deviceConnected} onClick={install}>{busy ? 'Memasang…' : 'Pasang firmware'}</button></div>
      </>}
    </section>
  );
}

const protocol = [
  ['START c t s', 'Mulai sesi dataset: kondisi c, ulangan t, sampling s detik (10–600).'],
  ['EXPLORE c t', 'Mulai eksplorasi. Sampling dibatasi hingga 60 menit.'],
  ['STOP', 'Akhiri sampling eksplorasi dan mulai purge.'],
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
