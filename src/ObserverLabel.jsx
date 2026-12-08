import { useState } from 'react';
import { Icon, Notice } from './rn.jsx';
import { PhotoAdd } from './SamplePhotos.jsx';
import { labelOptions } from './workbench.mjs';
import { isPlainBread } from './sampleMeta.mjs';

// Whether the session can teach the model, told right after the label is saved.
function mlUse(run) {
  if (run.mode === 'eksplorasi') return 'Sesi eksplorasi tidak dipakai melatih model.';
  if (!isPlainBread(run.sample.breadType)) return 'Hanya sesi Roti tawar yang dipakai melatih model.';
  if (run.samplingSeconds < 60 || run.sampled < 60) return 'Sampling kurang dari 60 detik, jadi sesi ini tidak dipakai melatih model.';
  return 'Masuk antrean pelatihan; model dilatih ulang otomatis dalam beberapa detik. Lihat tab Model.';
}


// Asked once a sample session ends. The human label is stored apart from the device classification.
export default function ObserverLabel({ backend, run }) {
  const [label, setLabel] = useState(null);
  const [state, setState] = useState(null);
  const [photo, setPhoto] = useState(false);

  async function save() {
    if (!label) return;
    setState('saving');
    try {
      await backend.saveLabel(run.runId, label);
      setState('saved');
    } catch { setState('error'); }
  }

  if (state === 'later') return null;
  if (state === 'saved') return <Notice tone="ok" role="status">Label pengamat <b>{label}</b> tersimpan. {mlUse(run)} Ubah kapan saja di tab Sesi.</Notice>;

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
