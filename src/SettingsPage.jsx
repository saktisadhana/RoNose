import { useEffect, useId, useRef, useState } from 'react';
import { CardHead, Icon, Pills } from './rn.jsx';
import { maxBreadTypes, validBreadName } from './settings.mjs';
import { csvColumns } from './dataFormat.mjs';
import { version } from '../package.json';

const themes = [['system', 'Ikuti sistem'], ['light', 'Terang'], ['dark', 'Gelap']];
const separators = [[',', 'Koma ( , )'], [';', 'Titik koma ( ; )']];
const ranges = [['0.05', '3 menit'], ['1', '1 jam'], ['6', '6 jam'], ['24', '24 jam']];
const sources = [['device', 'Perangkat'], ['demo', 'Simulasi']];
const views = [['compare', 'Enam kanal'], ['detail', 'Per kanal']];
const usbModes = [['roonose', 'RoNose USB'], ['blynk', 'CSV Blynk']];
const sections = [['akun', 'Akun'], ['seri', 'Seri ID sampel'], ['alat', 'Alat RoNose'], ['tampilan', 'Tampilan'],
  ['ekspor', 'Data dan ekspor'], ['roti', 'Jenis roti'], ['notifikasi', 'Notifikasi'], ['tentang', 'Tentang']];
const statusText = {
  loading: 'Memuat pengaturan dari akun…',
  saving: 'Menyimpan ke akun…',
  offline: 'Pengaturan akun belum terbaca. Perubahan tetap disimpan di browser ini.',
};
const example = ['2026-12-08T07:05:10.000Z', 'ronose-usb', 'usb', 'Segar', '818', '770', '646', '708', '594', '696', 'mV', 'SAMPLING', '…', '…', '…', '…', 'H201', 'Roti tawar', '3', '…'];

function Row({ name, note, children, id }) {
  const own = useId();
  const labelId = id ?? own;
  return <div className="rn-set-row">
    <div className="rn-set-text"><span className="rn-set-name" id={labelId}>{name}</span>{note && <p>{note}</p>}</div>
    <div className="rn-set-control">{typeof children === 'function' ? children(labelId) : children}</div>
  </div>;
}

function Switch({ checked, onChange, labelledBy, disabled }) {
  return <button type="button" role="switch" className="rn-switch" aria-checked={checked} aria-labelledby={labelledBy} disabled={disabled} onClick={() => onChange(!checked)}><span aria-hidden="true" /></button>;
}

function Section({ id, icon, title, note, children }) {
  return <section className="rn-card rn-set-card" id={`atur-${id}`} aria-labelledby={`atur-${id}-title`}>
    <CardHead icon={icon} title={title} id={`atur-${id}-title`} as="h2" />
    {note && <p className="rn-note rn-set-note">{note}</p>}
    <div className="rn-set-rows">{children}</div>
  </section>;
}

function SeriesRows({ acquisition, settings, update }) {
  const [series, setSeries] = useState(undefined);
  useEffect(() => {
    let ignore = false;
    acquisition.getSeries().then(value => { if (!ignore) setSeries(value); }).catch(() => { if (!ignore) setSeries(false); });
    return () => { ignore = true; };
  }, [acquisition]);
  return <>
    <Row name="Awalan dan nomor berikutnya" note={series ? `Perkiraan ID berikutnya: ${series.prefix}${series.next}.` : series === null
      ? 'Seri belum diatur. Tentukan awalan dan nomor awal di Kontrol akuisisi sebelum sesi pertama.' : series === false ? 'Seri gagal dimuat. Buka lagi halaman ini.' : 'Memuat seri…'}>
      {series ? <span className="rn-set-series"><b className="numeric">{series.prefix}</b><b className="numeric">{series.next}</b></span> : <span className="rn-set-value">–</span>}
    </Row>
    <ControlReminder settings={settings} update={update} />
  </>;
}

function ControlReminder({ settings, update }) {
  const [value, setValue] = useState(String(settings.controlEvery));
  useEffect(() => setValue(String(settings.controlEvery)), [settings.controlEvery]);
  return <Row name="Pengingat sesi kontrol" note="Ingatkan setelah sejumlah sesi tanpa udara bersih. 0 = mati.">
    {id => <input className="rn-set-input numeric" type="number" min="0" max="50" step="1" inputMode="numeric" aria-labelledby={id} value={value}
      onChange={event => setValue(event.target.value)}
      onBlur={event => { const next = Number(event.target.value); if (event.target.checkValidity() && next !== settings.controlEvery) update('controlEvery', next); else setValue(String(settings.controlEvery)); }} />}
  </Row>;
}

function BreadTypes({ settings, update }) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const list = settings.breadTypes;
  function add(event) {
    event.preventDefault();
    const name = draft.trim();
    if (!validBreadName(name)) { setError('Awali dengan huruf atau angka, paling panjang 60 karakter.'); return; }
    if (list.some(item => item.toLowerCase() === name.toLowerCase())) { setError('Jenis roti ini sudah ada.'); return; }
    if (list.length >= maxBreadTypes) { setError(`Paling banyak ${maxBreadTypes} jenis roti.`); return; }
    update('breadTypes', [...list, name]);
    setDraft('');
    setError('');
  }
  return <>
    <Row name="Pilihan tersimpan">
      {list.length ? <ul className="rn-set-chips">{list.map(item => <li key={item}><span>{item}</span>
        <button type="button" aria-label={`Hapus ${item}`} onClick={() => update('breadTypes', list.filter(other => other !== item))}>×</button></li>)}</ul>
        : <span className="rn-set-value">Belum ada</span>}
    </Row>
    <Row name="Tambah jenis roti">
      {id => <form className="rn-set-add" onSubmit={add}>
        <input className="rn-set-input" aria-labelledby={id} maxLength={60} value={draft} placeholder="Roti tawar kupas" aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined}
          onChange={event => { setDraft(event.target.value); setError(''); }} />
        <button type="submit" className="rn-button">Tambah</button>
        {error && <p className="rn-set-error" id={`${id}-error`} role="alert">{error}</p>}
      </form>}
    </Row>
    <Row name="Jenis roti bawaan" note="Diisi otomatis untuk sampel baru.">
      {id => <span className="rn-select"><select aria-labelledby={id} value={settings.breadType} onChange={event => update('breadType', event.target.value)}>
        {[...new Set([settings.breadType, ...list])].map(item => <option key={item} value={item}>{item}</option>)}
      </select><Icon name="chevron" /></span>}
    </Row>
  </>;
}

export default function SettingsPage({ settings, save, status, cloud, account, acquisition, device, onOpenDevice }) {
  const [result, setResult] = useState('');
  const [reset, setReset] = useState('');
  const [steps, setSteps] = useState(false);
  const [current, setCurrent] = useState('akun');
  const [permission, setPermission] = useState(() => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  const pending = useRef(Promise.resolve());

  function update(key, value) {
    const next = { ...settings, [key]: value };
    pending.current = pending.current.then(async () => {
      try {
        const where = await save(next);
        setResult(where === 'cloud' ? 'Tersimpan di akun. Perangkat lain memakai pengaturan ini setelah dimuat ulang.' : 'Tersimpan di browser ini.');
      } catch { setResult('Tersimpan di browser ini, tetapi belum terkirim ke akun. Ubah lagi saat internet tersambung.'); }
    });
  }

  async function notify(key, value) {
    if (value && permission !== 'granted') {
      const answer = await Notification.requestPermission();
      setPermission(answer);
      if (answer !== 'granted') return;
    }
    update(key, value);
  }

  async function sendReset() {
    setReset('Mengirim…');
    try { await account.resetPassword(); setReset('Tautan terkirim. Periksa email akun.'); }
    catch { setReset('Tautan belum terkirim. Coba lagi.'); }
  }

  function jump(id) {
    setCurrent(id);
    const target = document.getElementById(`atur-${id}-title`);
    target?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    target?.setAttribute('tabindex', '-1');
    target?.focus({ preventScroll: true });
  }

  const shown = sections.filter(([id]) => id !== 'seri' || acquisition);
  const blocked = permission === 'denied' || permission === 'unsupported';

  return (
    <div className="rn-settings">
      <div className="rn-heading">
        <h1 id="settings-title" tabIndex={-1}>Pengaturan</h1>
        <p>{cloud ? 'Pengaturan disimpan di akun ini dan dipakai di semua perangkat. Wi-Fi alat disimpan di ESP32.' : 'Mode lokal: pengaturan disimpan di browser ini. Wi-Fi alat disimpan di ESP32.'}</p>
        <p className="rn-note rn-set-status" role="status">{result || statusText[status] || ''}</p>
      </div>
      <div className="rn-set-layout">
        <nav className="rn-set-nav" aria-label="Bagian pengaturan">
          {shown.map(([id, name]) => <button type="button" key={id} aria-current={current === id ? 'location' : undefined} onClick={() => jump(id)}>{name}</button>)}
        </nav>
        <div className="rn-set-cards">
          <Section id="akun" icon="sampel" title="Akun">
            {account ? <>
              <Row name={account.method === 'phone' ? 'Nomor HP' : 'Email'} note={account.method === 'email' ? 'Masuk dengan email dan kata sandi.' : account.method === 'phone' ? 'Masuk dengan kode SMS.' : 'Masuk dengan Google.'}>
                <span className="rn-set-value numeric">{account.label}</span>
              </Row>
              {account.resetPassword && <Row name="Kata sandi" note={reset || 'Tautan pengaturan ulang dikirim ke email akun.'}>
                <button type="button" className="rn-button" disabled={reset === 'Mengirim…'} onClick={sendReset}>Kirim tautan ganti sandi</button>
              </Row>}
              <Row name="Keluar dari perangkat ini" note="Riwayat tetap tersimpan di akun dan bisa dibuka lagi setelah masuk.">
                <button type="button" className="rn-button" data-tone="outline" onClick={account.signOut}>Keluar</button>
              </Row>
            </> : <Row name="Mode lokal" note="Tidak ada akun. Rekaman dan pengaturan disimpan di server lokal dan browser ini.">
              <span className="rn-set-value">Tanpa akun</span>
            </Row>}
          </Section>

          {acquisition && <Section id="seri" icon="sampel" title="Seri ID sampel" note="Nomor bertambah setiap kali Mulai sesi membuat sampel baru. ID yang sudah dipakai tidak dipakai ulang.">
            <SeriesRows acquisition={acquisition} settings={settings} update={update} />
          </Section>}

          <Section id="alat" icon="usb" title="Alat RoNose" note="Mode USB disimpan bersama pengaturan. Firmware dan Wi-Fi dibaca dari alat yang tersambung lewat USB di tab ini.">
            <Row name="Mode USB saat menyambung">{() => <Pills label="Mode USB saat menyambung" items={usbModes} value={settings.usbMode} onChange={value => update('usbMode', value)} />}</Row>
            <Row name="Firmware terdeteksi" note="Hari ke-5 sampai ke-7 memerlukan V3. Kalibrasi manual memerlukan V2. Pompa dan Wi-Fi memerlukan V4.">
              <span className="rn-set-value numeric">{device?.link === 'open' ? device.blynk ? 'CSV Blynk' : device.version ? `RoNose USB V${device.version}` : 'Menunggu alat' : 'USB belum tersambung'}</span>
            </Row>
            <Row name="Wi-Fi alat" note="Gunakan jaringan 2,4 GHz. Bisa diubah di Kontrol akuisisi saat fase alat Siap.">
              <span className="rn-set-inline">{device?.wifi && <span className="rn-set-value" data-tone={device.wifi === 'Tersambung' ? 'ok' : undefined}>{device.wifi}</span>}
                <button type="button" className="rn-button" onClick={onOpenDevice}>Buka Kontrol akuisisi</button></span>
            </Row>
            <Row name="Unggah sketch ke ESP32" note={steps ? null : 'Jalankan pengunggah lokal di komputer yang tersambung ke ESP32.'}>
              <button type="button" className="rn-button" aria-expanded={steps} aria-controls="sketch-steps" onClick={() => setSteps(!steps)}>{steps ? 'Tutup langkah' : 'Lihat langkah'}</button>
            </Row>
            {steps && <ol className="rn-set-steps" id="sketch-steps">
              <li>Di folder proyek, jalankan <code>python scripts/firmware_uploader.py</code>.</li>
              <li>Tempel kode atau buka berkas .ino, lalu pilih port ESP32.</li>
              <li>Kompilasi dan unggah dari aplikasi lokal. Kode tidak dikirim ke Firebase.</li>
            </ol>}
          </Section>

          <Section id="tampilan" icon="info" title="Tampilan" note="Tampilan awal saat halaman Monitoring dibuka.">
            <Row name="Tema">{() => <Pills label="Tema" items={themes} value={settings.theme} onChange={value => update('theme', value)} />}</Row>
            <Row name="Sumber data awal">{() => <Pills label="Sumber data awal" items={sources} value={settings.defaultSource} onChange={value => update('defaultSource', value)} />}</Row>
            <Row name="Tampilan jejak">{() => <Pills label="Tampilan jejak awal" items={views} value={settings.defaultView} onChange={value => update('defaultView', value)} />}</Row>
            <Row name="Rentang waktu perangkat">{() => <Pills label="Rentang waktu perangkat" items={ranges} value={settings.defaultRange} onChange={value => update('defaultRange', value)} />}</Row>
            <Row name="Zona waktu" note="Waktu di layar memakai WIB (Asia/Jakarta). Kolom time di CSV memakai ISO 8601 UTC, berakhiran Z."><span className="rn-set-value numeric">WIB</span></Row>
          </Section>

          <Section id="ekspor" icon="info" title="Data dan ekspor" note="Berlaku untuk semua unduhan CSV: rentang monitoring, satu sesi, dan semua sesi sampel.">
            <Row name="Pemisah kolom" note="Pilih titik koma bila Excel berbahasa Indonesia menggabungkan semua kolom.">
              {() => <Pills label="Pemisah kolom CSV" items={separators} value={settings.csvSeparator} onChange={value => update('csvSeparator', value)} />}
            </Row>
            <Row name="Kolom ID sesi" note="Kolom runId menghubungkan setiap baris ke sesi di Lembar Akuisisi."><span className="rn-set-value">Selalu disertakan</span></Row>
            {acquisition && <Row name="Sertakan sesi bertanda tidak valid" note="Sesi yang ditandai tetap tersimpan, tetapi tidak ikut diekspor kecuali sakelar ini menyala.">
              {id => <Switch checked={settings.exportInvalid} labelledBy={id} onChange={value => update('exportInvalid', value)} />}
            </Row>}
            <div className="rn-set-preview" aria-label="Pratinjau CSV" role="group">
              <p>Pratinjau baris pertama</p>
              <code>{csvColumns.join(settings.csvSeparator)}</code>
              <code>{example.join(settings.csvSeparator)}</code>
            </div>
          </Section>

          <Section id="roti" icon="sampel" title="Jenis roti" note="Daftar ini muncul sebagai pilihan di kolom Jenis roti. Teks lain tetap bisa diketik.">
            <BreadTypes settings={settings} update={update} />
          </Section>

          <Section id="notifikasi" icon="waspada" title="Notifikasi" note={blocked
            ? permission === 'denied' ? 'Notifikasi diblokir browser. Izinkan dari pengaturan situs, lalu muat ulang halaman.' : 'Browser ini tidak mendukung notifikasi.'
            : 'Browser meminta izin notifikasi saat sakelar pertama dinyalakan. Notifikasi hanya muncul saat tab ini terbuka.'}>
            <Row name="Saat fase Purge dimulai" note="Tanda untuk mengeluarkan sampel dan membuka ruang uji.">
              {id => <Switch checked={settings.notifyPurge && permission === 'granted'} disabled={blocked} labelledBy={id} onChange={value => void notify('notifyPurge', value)} />}
            </Row>
            <Row name="Saat sesi selesai" note="Menampilkan jumlah detik sampling yang tersimpan, misalnya 60/60.">
              {id => <Switch checked={settings.notifyDone && permission === 'granted'} disabled={blocked} labelledBy={id} onChange={value => void notify('notifyDone', value)} />}
            </Row>
            <Row name="Bunyi singkat" note="Nada pendek saat fase alat berganti. Berguna saat layar tidak sedang dilihat.">
              {id => <Switch checked={settings.operatorSound} labelledBy={id} onChange={value => update('operatorSound', value)} />}
            </Row>
          </Section>

          <Section id="tentang" icon="info" title="Tentang">
            <Row name="RoNose · Prototipe e-nose" note="ADC dan mV bukan konsentrasi gas. Klasifikasi bukan penilaian keamanan pangan.">
              <span className="rn-data rn-set-version">Versi web {version}</span>
            </Row>
          </Section>
        </div>
      </div>
    </div>
  );
}
