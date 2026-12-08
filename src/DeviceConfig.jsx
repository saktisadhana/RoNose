import { useEffect, useState } from 'react';
import { Icon, Notice } from './rn.jsx';

const defaults = { sampling: 60, purgeMin: 30, purgeMax: 300, recoverPct: 105 };
const fields = [
  ['sampling', 'Sampling (pompa menyala)', 10, 600, 'detik'],
  ['purgeMin', 'Purge minimal', 10, 300, 'detik'],
  ['purgeMax', 'Purge maksimal', 10, 300, 'detik'],
  ['recoverPct', 'Pulih bila semua kanal ≤', 100, 150, '% acuan'],
];
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });

// V5 stores these in NVS on the ESP32; the device reports them back with CONFIG after each change.
export default function DeviceConfig({ config, ready, apply }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(config ?? defaults);
  const [state, setState] = useState(null);
  const key = JSON.stringify(config);
  useEffect(() => { if (config) setDraft(JSON.parse(key)); }, [key]);

  async function submit(event, values = draft) {
    event?.preventDefault();
    if (!ready) return;
    const next = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, Number(value)]));
    if (next.purgeMin > next.purgeMax) { setState({ error: 'Purge minimal tidak boleh lebih dari purge maksimal.' }); return; }
    setState('saving');
    try {
      const saved = await apply(next);
      setState(saved === false ? { error: 'Alat menolak konfigurasi. Pastikan fasenya Siap dan nilai dalam rentang.' } : { ok: clock.format(new Date()) });
    } catch (error) { setState({ error: error.message }); }
  }

  return <div className="rn-usb-wifi rn-config">
    <button type="button" className="rn-usb-wifi-head" aria-controls="device-config" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name="kalibrasi" /><span className="rn-card-title">Konfigurasi alat</span><Icon name="chevron" className={open ? 'rn-flip' : undefined} />
    </button>
    <div id="device-config" hidden={!open}>
      {open && <>
        <p className="rn-note" id="config-help">Dikirim lewat USB dan disimpan di memori alat, jadi tetap berlaku setelah alat dicabut. Kelengkapan sesi dihitung dari durasi sampling sesi itu.</p>
        <form onSubmit={submit} aria-describedby="config-help">
          <fieldset className="rn-config-fields" disabled={!ready || state === 'saving'} aria-label="Durasi dan pemulihan">
            {fields.map(([name, label, min, max, unit]) => <label key={name} className="rn-field"><span>{label}</span>
              <span className="rn-config-input"><input className="numeric" type="number" name={name} required min={min} max={max} step="1" inputMode="numeric"
                value={draft[name]} onChange={event => { setDraft(value => ({ ...value, [name]: event.target.value })); setState(null); }} /><small>{unit}</small></span></label>)}
          </fieldset>
          <p className="rn-note">Purge berhenti saat semua kanal kembali ≤ {draft.recoverPct || '–'}% acuan, paling cepat {draft.purgeMin || '–'} dan paling lama {draft.purgeMax || '–'} detik.</p>
          <div className="rn-config-actions">
            <button type="submit" className="rn-button" data-tone="ink" aria-disabled={!ready || state === 'saving'}>{state === 'saving' ? 'Mengirim…' : 'Kirim ke alat'}</button>
            <button type="button" className="rn-button" data-tone="outline" aria-disabled={!ready || state === 'saving'}
              onClick={() => { setDraft(defaults); void submit(null, defaults); }}>Kembalikan bawaan</button>
          </div>
        </form>
        {!ready && <Notice>Konfigurasi hanya bisa dikirim saat fase alat Siap.</Notice>}
        {state?.ok && <Notice tone="ok" role="status">Alat mengonfirmasi konfigurasi · {state.ok} WIB.</Notice>}
        {state?.error && <Notice tone="error" role="alert">{state.error}</Notice>}
      </>}
    </div>
  </div>;
}
