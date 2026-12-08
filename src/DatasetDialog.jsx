import { useEffect, useRef, useState } from 'react';
import { Icon, Notice } from './rn.jsx';
import { downloadText, exportCsv } from './dataFormat.mjs';
import { columnGuide, photoCsv, sessionCsv, sessionRows } from './workbench.mjs';

const separators = { ',': 'Koma', ';': 'Titik koma', '\t': 'Tab' };
const files = [
  ['sesi', 'sesi.csv', 'Satu baris per sesi: sampel, kondisi, ulangan, label pengamat, valid, catatan, durasi purge, dan puncak Δ enam kanal.'],
  ['bacaan', 'bacaan.csv', 'Satu baris per detik: enam kanal mV, fase, status alat, dan runId. Panjang purge berbeda tiap sesi.'],
  ['kolom', 'KOLOM.txt', 'Arti setiap kolom, satuan, dan zona waktu.'],
  ['foto', 'foto.csv', 'Daftar foto sampel. Gambar tetap di akun dan tidak ikut diunduh.'],
];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Package for analysis: only dataset runs, invalid runs only when the setting allows it.
export default function DatasetDialog({ open, onClose, backend, runs, notes, separator, exportInvalid, filterLabel }) {
  const dialog = useRef(null);
  const [picked, setPicked] = useState({ sesi: true, bacaan: true, kolom: true, foto: false });
  const [progress, setProgress] = useState(null);

  useEffect(() => {
    const node = dialog.current;
    if (open && !node.open) { setProgress(null); node.showModal(); }
    if (!open && node.open) node.close();
  }, [open]);

  const eligible = runs.filter(run => run.mode !== 'eksplorasi' && (exportInvalid || !notes[run.id]?.invalid));
  const invalid = runs.filter(run => run.mode !== 'eksplorasi' && notes[run.id]?.invalid).length;
  const unlabeled = eligible.filter(run => run.sampleId && !notes[run.id]?.label).length;
  const count = Object.values(picked).filter(Boolean).length;
  const busy = progress?.state === 'busy';
  const preview = eligible.length ? sessionCsv(sessionRows(eligible.slice(0, 1), notes), separator).trim().split('\r\n') : null;

  async function download() {
    if (busy || !count || !eligible.length) return;
    setProgress({ state: 'busy', text: 'Menyiapkan…' });
    try {
      const readingsByRun = {};
      if (picked.sesi || picked.bacaan) {
        for (let start = 0; start < eligible.length; start += 5) {
          setProgress({ state: 'busy', text: `Memuat bacaan ${Math.min(start + 5, eligible.length)}/${eligible.length} sesi…` });
          const batch = eligible.slice(start, start + 5);
          const loaded = await Promise.all(batch.map(run => backend.runReadings(run.id)));
          batch.forEach((run, index) => { readingsByRun[run.id] = loaded[index]; });
        }
      }
      const out = [];
      if (picked.sesi) out.push(['ronose-sesi.csv', sessionCsv(sessionRows(eligible, notes, readingsByRun), separator)]);
      if (picked.bacaan) out.push(['ronose-bacaan.csv', exportCsv(eligible.flatMap(run => readingsByRun[run.id] ?? []), separator)]);
      if (picked.kolom) out.push(['KOLOM.txt', columnGuide, 'text/plain;charset=utf-8']);
      if (picked.foto) {
        setProgress({ state: 'busy', text: 'Memuat daftar foto…' });
        const samples = [...new Set(eligible.map(run => run.sampleId).filter(Boolean))];
        const photos = [];
        for (const id of samples) photos.push(...await backend.listPhotos(id));
        out.push(['ronose-foto.csv', photoCsv(photos, separator)]);
      }
      for (const [name, text, type] of out) {
        downloadText(text, name, type);
        await wait(400);
      }
      setProgress({ state: 'done', text: `${out.length} file diunduh dari ${eligible.length} sesi.` });
    } catch {
      setProgress({ state: 'error', text: 'Paket gagal disiapkan. Periksa koneksi lalu coba lagi.' });
    }
  }

  return <dialog ref={dialog} className="rn-dialog rn-package" aria-labelledby="package-title" onClose={onClose} onCancel={event => { if (busy) event.preventDefault(); }}>
    <h2 id="package-title">Paket dataset</h2>
    <p className="rn-dialog-lead">Siap untuk analisis atau pelatihan model. Mengikuti saringan lembar ({filterLabel}): {eligible.length} sesi
      {invalid > 0 && (exportInvalid ? `, termasuk ${invalid} tidak valid` : `, ${invalid} tidak valid dilewati`)}. Sesi eksplorasi tidak pernah disertakan.</p>
    <fieldset className="rn-package-files" disabled={busy}>
      <legend className="visually-hidden">Berkas dalam paket</legend>
      {files.map(([key, name, hint]) => <label key={key} className="rn-package-file">
        <input type="checkbox" checked={picked[key]} onChange={event => setPicked(value => ({ ...value, [key]: event.target.checked }))} />
        <span><b>{name}</b><small>{hint}</small></span>
      </label>)}
    </fieldset>
    <p className="rn-package-sep"><span>Pemisah kolom (dari Pengaturan)</span><b>{separators[separator] ?? separator}</b></p>
    {unlabeled > 0 && <Notice tone="warn">{unlabeled} sesi sampel belum punya label pengamat. Sesi itu tetap diekspor dengan label kosong.</Notice>}
    {!eligible.length && <Notice>Tidak ada sesi dataset pada saringan ini.</Notice>}
    {preview && <div className="rn-package-preview">
      <p>Pratinjau sesi.csv</p>
      <code>{preview[0]}</code>
      <code>{preview[1]}</code>
    </div>}
    {progress && <Notice tone={progress.state === 'error' ? 'error' : progress.state === 'done' ? 'ok' : 'info'} role={progress.state === 'error' ? 'alert' : 'status'}>{progress.text}</Notice>}
    <div className="rn-dialog-actions">
      <button type="button" className="rn-button" disabled={busy} onClick={onClose}>{progress?.state === 'done' ? 'Tutup' : 'Batal'}</button>
      <button type="button" className="rn-button" data-tone="ink" aria-disabled={busy || !count || !eligible.length} onClick={download}>
        <Icon name="unduh" size={18} />{busy ? 'Menyiapkan…' : `Unduh ${count} file`}
      </button>
    </div>
    <p className="rn-note">Browser mengunduh file satu per satu. Izinkan unduhan berganda bila diminta.</p>
  </dialog>;
}
