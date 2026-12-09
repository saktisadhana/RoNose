import { useEffect, useState } from 'react';
import { maxSeriesNumber } from './acquisition.mjs';
import { Notice } from './rn.jsx';
import { explainFirestoreError } from './firestoreErrors.mjs';

export default function SampleSeries({ backend, revision, show, busy, setSeries, setSamples }) {
  const [catalog, setCatalog] = useState(undefined);
  const [request, setRequest] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let ignore = false;
    Promise.all([backend.getSeries(), backend.listSamples()]).then(([series, samples]) => {
      if (ignore) return;
      setCatalog(series);
      setSeries(series);
      setSamples(samples);
      setLoadFailed(false);
    }).catch(() => { if (!ignore) setLoadFailed(true); });
    return () => { ignore = true; };
  }, [backend, request, revision, setSeries, setSamples]);

  async function submit(event) {
    event.preventDefault();
    if (busy || saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setError('');
    try {
      const series = await backend.initSeries(fields.get('prefix').toUpperCase(), Number(fields.get('next')));
      setSeries(series);
      setCatalog(series);
    } catch (failure) {
      setError(explainFirestoreError(failure, 'Seri'));
    } finally { setSaving(false); }
  }

  if (loadFailed) return <div className="rn-usb-series">
    <Notice tone="error" role="alert">Seri dan sampel gagal dimuat.</Notice>
    <button type="button" className="rn-button" disabled={busy} onClick={() => { setError(''); setLoadFailed(false); setRequest(n => n + 1); }}>Muat ulang pengaturan</button>
  </div>;
  if (!show) return null;
  if (catalog === undefined) return <Notice role="status">Memuat seri ID sampel…</Notice>;
  if (catalog) return catalog.next <= maxSeriesNumber
    ? <p className="rn-usb-next">Perkiraan ID berikutnya: <b className="numeric">{catalog.prefix}{catalog.next}</b>. ID ditetapkan saat Mulai sesi. Awalan bisa diganti di Pengaturan.</p>
    : <Notice tone="warn">Nomor seri habis. Pilih sampel tersimpan atau sesi kontrol.</Notice>;
  return <form className="rn-usb-series" onSubmit={submit}>
    <p className="rn-label">Seri belum diatur</p>
    <p className="rn-note">Awalan H dan nomor awal 201 menghasilkan H201. Awalan bisa diganti nanti di Pengaturan.</p>
    <fieldset className="rn-usb-series-fields" disabled={busy || saving} aria-label="Seri ID sampel">
      <label className="rn-field"><span>Awalan ID</span><input name="prefix" required pattern="[A-Za-z]{1,8}" maxLength={8} autoComplete="off" spellCheck={false} /></label>
      <label className="rn-field"><span>Nomor awal</span><input className="numeric" name="next" required type="number" min="1" max={maxSeriesNumber} step="1" /></label>
      <button type="submit" className="rn-button" data-tone="outline">{saving ? 'Menyimpan…' : 'Simpan seri'}</button>
    </fieldset>
    {error && <>
      <Notice tone="error" role="alert">{error}</Notice>
      <button type="button" className="rn-button" onClick={() => { setError(''); setRequest(n => n + 1); }}>Muat ulang pengaturan</button>
    </>}
  </form>;
}
