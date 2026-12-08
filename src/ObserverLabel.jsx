import { useState } from 'react';
import { Icon, Notice } from './rn.jsx';
import { PhotoAdd } from './SamplePhotos.jsx';

export const labelOptions = [
  ['Segar', 'segar', 'Tidak ada bintik atau bau asing'],
  ['Waspada', 'waspada', 'Permukaan berubah, belum ada jamur jelas'],
  ['Berjamur', 'berjamur', 'Ada bintik jamur terlihat'],
];

// Asked once a sample session ends. The human label is stored apart from the device classification.
export default function ObserverLabel({ backend, run }) {
  const [label, setLabel] = useState(null);
  const [state, setState] = useState(null);
  const [photo, setPhoto] = useState(false);

  async function save() {
    if (!label) return;
    setState('saving');
    try {
      await backend.saveNote(run.runId, { label, invalid: false, note: '' });
      setState('saved');
    } catch { setState('error'); }
  }

  if (state === 'later') return null;
  if (state === 'saved') return <Notice tone="ok" role="status">Label pengamat <b>{label}</b> tersimpan untuk sesi ini. Ubah kapan saja di Lembar sesi.</Notice>;

  return <fieldset className="rn-observer" disabled={state === 'saving'}>
    <legend>Label pengamat</legend>
    <p>Bagaimana roti terlihat? Nilai dengan mata, tanpa melihat hasil alat.</p>
    <div className="rn-observer-options">
      {labelOptions.map(([name, icon, hint]) => <label key={name} className="rn-observer-option" data-label={name}>
        <input type="radio" name={`label-${run.runId}`} value={name} checked={label === name} onChange={() => setLabel(name)} />
        <Icon name={icon} size={24} /><span><b>{name}</b><small>{hint}</small></span>
      </label>)}
    </div>
    {state === 'error' && <Notice tone="error" role="alert">Label belum tersimpan. Periksa koneksi lalu coba lagi.</Notice>}
    <div className="rn-observer-actions">
      <button type="button" className="rn-button" data-tone="ink" aria-disabled={!label} onClick={save}>{state === 'saving' ? 'Menyimpan…' : 'Simpan label'}</button>
      <button type="button" className="rn-button" data-tone="outline" onClick={() => setState('later')}>Belum yakin, nilai nanti</button>
      <button type="button" className="rn-button" aria-expanded={photo} onClick={() => setPhoto(value => !value)}><Icon name="kamera" size={18} />Tambahkan foto</button>
    </div>
    {photo && <PhotoAdd backend={backend} sampleId={run.sample.id} condition={run.condition} />}
    <p className="rn-note">Label pengamat disimpan terpisah dan tidak mengubah klasifikasi alat.</p>
  </fieldset>;
}
