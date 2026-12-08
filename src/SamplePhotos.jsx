import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon, Notice } from './rn.jsx';
import SampleCamera from './SampleCamera.jsx';
import SampleTrend from './SampleTrend.jsx';
import { compressPhoto } from './workbench.mjs';
import './sample-photos.css';

const day = condition => condition.replace('Roti ', '');

export function PhotoAdd({ backend, sampleId, condition, reference, onAdded, className = '' }) {
  const [state, setState] = useState(null);
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const fileInput = useRef(null);
  const title = `Ambil foto ${day(condition)}`;
  const busy = state === 'busy';
  const closeCamera = useCallback(() => setCamera(false), []);
  const cameraUnavailable = useCallback(() => {
    setCamera(false);
    setCameraError(true);
    fileInput.current?.focus();
  }, []);

  async function save(source) {
    if (!source || busy) return;
    setCamera(false);
    setCameraError(false);
    setState('busy');
    try {
      const data = await compressPhoto(source);
      await backend.addPhoto({ sampleId, condition, data });
      setState('done');
      onAdded?.();
    } catch (error) {
      setState({ error: error?.message?.startsWith('Foto') ? error.message : 'Foto belum tersimpan. Coba lagi.' });
    }
  }

  return <div className={`rn-photo-add ${className}`.trim()}>
    {typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function' && <button type="button" className="rn-button" data-tone="outline"
      aria-haspopup="dialog" aria-disabled={busy} onClick={() => {
        if (!busy) { setCameraError(false); setState(null); setCamera(true); }
      }}><Icon name="kamera" size={18} />{title}</button>}
    <label className="rn-button" data-busy={busy || undefined}>
      <input ref={fileInput} type="file" accept="image/*" capture="environment" disabled={busy} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        void save(file);
      }} />
      Pilih berkas foto
    </label>
    {camera && <SampleCamera title={title} sampleId={sampleId} reference={reference} backend={backend}
      onClose={closeCamera} onUnavailable={cameraUnavailable} onCapture={save} />}
    {busy && <p className="rn-note" role="status">Mengirim foto…</p>}
    {state === 'done' && <p className="rn-note" role="status">Foto tersimpan untuk {sampleId}.</p>}
    {cameraError && <p className="rn-note rn-photo-error" role="alert">Kamera tidak dapat dibuka. Gunakan Pilih berkas foto.</p>}
    {state?.error && <p className="rn-note rn-photo-error" role="alert">{state.error}</p>}
  </div>;
}

// Day-by-day strip for one sample: photo, observer label and completed sessions per storage day.
export function SampleTimeline({ backend, sampleId, runs, notes, conditions, current, complete }) {
  const [photos, setPhotos] = useState(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let ignore = false;
    backend.listPhotos(sampleId).then(list => { if (!ignore) setPhotos(list); })
      .catch(() => { if (!ignore) setPhotos({ error: true }); });
    return () => { ignore = true; };
  }, [backend, sampleId, revision]);

  const list = Array.isArray(photos) ? photos : [];
  return <section className="rn-timeline" aria-labelledby="timeline-title">
    <div className="rn-timeline-head">
      <h4 id="timeline-title">Linimasa sampel · foto dan label pengamat</h4>
      <PhotoAdd backend={backend} sampleId={sampleId} condition={current} reference={list.at(-1) ?? null}
        onAdded={() => setRevision(value => value + 1)} />
    </div>
    {photos?.error && <Notice tone="error" role="alert">Foto sampel gagal dimuat.</Notice>}
    <ol className="rn-timeline-days">
      {conditions.map(condition => {
        const dayRuns = runs.filter(run => run.condition === condition);
        const photo = list.filter(item => item.condition === condition).at(-1);
        const label = dayRuns.map(run => notes[run.id]?.label).find(Boolean);
        const done = dayRuns.filter(complete).length;
        const empty = !dayRuns.length && !photo;
        return <li key={condition} className="rn-timeline-day" data-current={condition === current || undefined} data-empty={empty || undefined}>
          <b>{day(condition).replace('hari ke-', 'Hari ')}</b>
          {photo ? <img src={photo.data} alt={`${sampleId} ${day(condition)}`} loading="lazy" /> : <span className="rn-timeline-blank" aria-hidden="true" />}
          {label ? <span className="rn-label-chip" data-label={label}>{label}</span> : !empty && <span className="rn-cell-note">Belum dinilai</span>}
          <span className="rn-data">{empty ? 'Belum ada sesi' : `${done}/${dayRuns.length} lengkap`}</span>
        </li>;
      })}
    </ol>
    {Array.isArray(photos) && <p className="rn-note">{list.length} foto untuk {sampleId}. Foto disimpan di Firestore akun, dikompres ke ±150 KB.</p>}
    {backend.sampleReadings && <SampleTrend backend={backend} sampleId={sampleId} runs={runs} notes={notes} />}
  </section>;
}
