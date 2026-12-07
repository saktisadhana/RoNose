import { useEffect, useState } from 'react';
import { CloudCheck, HardDrives } from '@phosphor-icons/react';
import ChoiceGroup from './ChoiceGroup.jsx';

const themes = [['system', 'Ikuti sistem'], ['light', 'Terang'], ['dark', 'Gelap']];
const motions = [['auto', 'Animasi aktif'], ['off', 'Mati']];
const separators = [[',', 'Koma ( , )'], [';', 'Titik koma ( ; )']];
const ranges = [['0.05', '3 menit'], ['1', '1 jam'], ['6', '6 jam'], ['24', '24 jam']];
const statusText = {
  loading: 'Memuat pengaturan dari akun…',
  saving: 'Menyimpan ke akun…',
  offline: 'Pengaturan akun belum terbaca. Perubahan tetap disimpan di browser ini.',
};

export default function SettingsPage({ settings, save, status, cloud, account }) {
  const [draft, setDraft] = useState(settings);
  const [result, setResult] = useState('');
  useEffect(() => setDraft(settings), [settings]);
  const set = (key, value) => { setDraft(current => ({ ...current, [key]: value })); setResult(''); };
  const changed = JSON.stringify(draft) !== JSON.stringify(settings);

  async function submit(event) {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    try {
      const where = await save(draft);
      setResult(where === 'cloud' ? 'Tersimpan di akun. Perangkat lain memakai pengaturan ini setelah dimuat ulang.' : 'Tersimpan di browser ini.');
    } catch { setResult('Tersimpan di browser ini, tetapi belum terkirim ke akun. Coba simpan lagi saat internet tersambung.'); }
  }

  return (
    <section className="settings card" aria-labelledby="settings-title">
      <div className="settings-head">
        <h2 id="settings-title">Pengaturan</h2>
        <p>{cloud ? <><CloudCheck size={16} aria-hidden="true" /> Disimpan di akun {account?.label}</> : <><HardDrives size={16} aria-hidden="true" /> Mode lokal: disimpan di browser ini</>}</p>
      </div>
      <form className="settings-form" onSubmit={submit}>
        <fieldset>
          <legend>Tampilan</legend>
          <div className="setting-row"><span>Tema</span><ChoiceGroup label="Tema" items={themes} value={draft.theme} onChange={value => set('theme', value)} /></div>
          <div className="setting-row"><span>Latar bergerak<small>Selalu diam bila sistem meminta gerak dikurangi.</small></span><ChoiceGroup label="Latar bergerak" items={motions} value={draft.motion} onChange={value => set('motion', value)} /></div>
          <div className="setting-row"><span>Rentang awal perangkat</span><ChoiceGroup label="Rentang awal perangkat" items={ranges} value={draft.defaultRange} onChange={value => set('defaultRange', value)} /></div>
        </fieldset>
        <fieldset>
          <legend>Akuisisi</legend>
          <label className="setting-row"><span>Jenis roti bawaan<small>Diisi otomatis untuk sampel baru.</small></span>
            <input required maxLength={60} value={draft.breadType} onChange={event => set('breadType', event.target.value)} /></label>
          <label className="setting-row"><span>Pengingat sesi kontrol<small>Ingatkan setelah sejumlah sesi tanpa udara bersih. 0 = mati.</small></span>
            <input type="number" min="0" max="50" step="1" inputMode="numeric" required value={draft.controlEvery} onChange={event => set('controlEvery', Number(event.target.value))} /></label>
          <label className="setting-row setting-check"><span>Bunyi mode operator<small>Nada pendek saat fase alat berganti.</small></span>
            <input type="checkbox" checked={draft.operatorSound} onChange={event => set('operatorSound', event.target.checked)} /></label>
        </fieldset>
        <fieldset>
          <legend>Ekspor</legend>
          <div className="setting-row"><span>Pemisah kolom CSV<small>Pilih titik koma bila Excel berbahasa Indonesia menggabungkan semua kolom.</small></span>
            <ChoiceGroup label="Pemisah kolom CSV" items={separators} value={draft.csvSeparator} onChange={value => set('csvSeparator', value)} /></div>
        </fieldset>
        <p className="settings-note">Durasi sampling, purge minimum dan maksimum, serta ambang pulih disimpan di alat. Atur dari panel Kontrol akuisisi saat USB tersambung (firmware V5).</p>
        <div className="usb-actions">
          <button className="button export" type="submit" disabled={!changed || status === 'saving'}>{status === 'saving' ? 'Menyimpan…' : 'Simpan pengaturan'}</button>
          <button className="button quiet" type="button" disabled={!changed} onClick={() => { setDraft(settings); setResult(''); }}>Batalkan perubahan</button>
        </div>
        <p className="sample-note" role="status">{result || statusText[status] || ''}</p>
      </form>
    </section>
  );
}
