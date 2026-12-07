import { useEffect, useState } from 'react';
import { maxSeriesNumber } from './acquisition.mjs';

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
      setError(failure.code ? 'Seri tidak bisa disimpan. Periksa koneksi lalu coba lagi.' : failure.message);
    } finally { setSaving(false); }
  }

  if (loadFailed) return <div className="usb-actions">
    <p className="usb-error" role="alert">Seri dan sampel gagal dimuat.</p>
    <button type="button" className="button quiet" disabled={busy} onClick={() => { setError(''); setLoadFailed(false); setRequest(n => n + 1); }}>Muat ulang pengaturan</button>
  </div>;
  if (!show) return null;
  if (catalog === undefined) return <p className="usb-receipt" role="status">Memuat seri ID sampel…</p>;
  if (catalog) return <p className="usb-receipt">{catalog.next <= maxSeriesNumber
    ? <>Perkiraan ID berikutnya: <b className="numeric">{catalog.prefix}{catalog.next}</b>. ID ditetapkan saat Mulai sesi.</>
    : 'Nomor seri habis. Pilih sampel tersimpan atau sesi kontrol.'}</p>;
  return <form className="series-setup" onSubmit={submit}>
    <p>Tentukan seri sekali untuk akun ini. Awalan H dan nomor awal 201 menghasilkan H201.</p>
    <fieldset className="usb-form series-fields" disabled={busy || saving} aria-label="Seri ID sampel">
      <label>Awalan ID<input name="prefix" required pattern="[A-Za-z]{1,8}" maxLength={8} autoComplete="off" spellCheck={false} /></label>
      <label>Nomor awal<input name="next" required type="number" min="1" max={maxSeriesNumber} step="1" /></label>
      <button type="submit" className="button quiet">{saving ? 'Menyimpan…' : 'Simpan seri'}</button>
    </fieldset>
    {error && <div className="usb-actions">
      <p className="usb-error" role="alert">{error}</p>
      <button type="button" className="button quiet" onClick={() => { setError(''); setRequest(n => n + 1); }}>Muat ulang pengaturan</button>
    </div>}
  </form>;
}
