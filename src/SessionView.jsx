import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { missingRanges, runState } from './acquisition.mjs';
import { downloadReadings } from './dataFormat.mjs';
import { formatDate, sensors } from './readings.mjs';
import { formatStorage, isPlainBread, usbConditions } from './sampleMeta.mjs';
import { predictVector } from './supervisedModel.mjs';
import { Icon, Notice, Pills } from './rn.jsx';
import { cleanNote, labels } from './workbench.mjs';
import { explainRunTraining } from './dayZeroTraining.mjs';
import { SampleTimeline } from './SamplePhotos.jsx';
import { LabelLegend } from './MonitoringCards.jsx';
const DatasetDialog = lazy(() => import('./DatasetDialog.jsx'));
const SessionChart = lazy(() => import('./SessionChart.jsx'));

const stateLabels = { none: 'Tidak dimulai', partial: 'Tidak lengkap', complete: 'Lengkap', explore: 'Eksplorasi' };
const explored = run => run.mode === 'eksplorasi';
const samplingCount = (run, count) => explored(run) ? `${count} detik` : `${count}/${run.samplingSeconds}`;
const sessionClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const group = run => JSON.stringify([run.sampleId, run.condition, run.trial]);
// Phone cards are tall, so the list opens shorter there.
const pageSize = () => matchMedia('(max-width: 760px)').matches ? 10 : 50;
const filters = [['all', 'Semua'], ['valid', 'Valid'], ['invalid', 'Tidak valid'], ['unlabeled', 'Tanpa label']];
const emptyNote = cleanNote();
const featureLoads = 3;
// A run this old has stopped recording, so its frame counts no longer change.
const isComplete = run => run.count && runState(run.count.sampling, run) === 'complete';

function NoteInput({ run, note, onSave }) {
  const [value, setValue] = useState(note.note);
  useEffect(() => setValue(note.note), [note.note]);
  const commit = () => { if (value !== note.note) onSave({ note: value }); };
  return <input className="rn-note-input" value={value} maxLength={500} placeholder="Tambah catatan"
    aria-label={`Catatan sesi ${run.sampleId ?? 'kontrol'} ${sessionClock.format(new Date(run.time))}`}
    onChange={event => setValue(event.target.value)} onBlur={commit}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { setValue(note.note); } }} />;
}

function DeleteRun({ run, backend, active, onDeleted }) {
  const [step, setStep] = useState('idle');
  const name = `${run.sampleId ?? 'Kontrol'} · ${run.condition} · ulangan ${run.trial} · ${formatDate(run.time)} ${sessionClock.format(new Date(run.time))} WIB`;
  async function remove() {
    setStep('deleting');
    try { await backend.deleteRun(run.id); onDeleted(); }
    catch { setStep('error'); }
  }
  if (active) return <p className="rn-note">Sesi yang sedang direkam tidak dapat dihapus.</p>;
  if (step === 'idle') return <div><button type="button" className="rn-button" data-tone="danger" onClick={() => setStep('confirm')}>Hapus sesi</button></div>;
  return <div className="rn-delete-run" role="group" aria-labelledby={`hapus-${run.id}`}>
    <p id={`hapus-${run.id}`}><b>Hapus permanen sesi {name}?</b> Semua bacaan, label, dan catatan sesi ini ikut terhapus dan tidak dapat dikembalikan. ID sampel dan foto sampel tetap ada.</p>
    {step === 'error' && <Notice tone="error" role="alert">Sesi belum terhapus seluruhnya. Periksa koneksi lalu coba lagi.</Notice>}
    <div className="rn-section-actions">
      <button type="button" className="rn-button" data-tone="danger" disabled={step === 'deleting'} onClick={remove}>{step === 'deleting' ? 'Menghapus…' : 'Ya, hapus permanen'}</button>
      <button type="button" className="rn-button" disabled={step === 'deleting'} onClick={() => setStep('idle')} autoFocus>Batal</button>
    </div>
  </div>;
}

function RunDetail({ run, backend, revision, active, heading, separator, sampleRuns, notes, onDeleted }) {
  const [detail, setDetail] = useState(null);
  const [sampleExport, setSampleExport] = useState(null);

  useEffect(() => {
    let ignore = false;
    backend.runReadings(run.id).then(rows => {
      if (!ignore) setDetail({ rows, revision });
    }).catch(() => { if (!ignore) setDetail({ error: true, revision }); });
    return () => { ignore = true; };
  }, [backend, run.id, revision]);

  async function prepareExport() {
    setSampleExport({ loading: true, revision });
    try { setSampleExport({ ...await backend.sampleReadings(run.sampleId), revision }); }
    catch { setSampleExport({ error: true, revision }); }
  }

  const rows = detail?.revision === revision ? detail.rows : null;
  const failed = detail?.revision === revision && detail.error;
  const missing = rows && !explored(run) ? missingRanges(rows, run.samplingSeconds) : [];
  const sampling = rows?.filter(row => row.phase !== 'PURGE').length ?? 0;
  const prepared = sampleExport?.revision === revision ? sampleExport : null;

  const quality = rows && (active ? 'Akuisisi di tab ini masih berjalan.' : explored(run) ? 'Sesi eksplorasi tidak diperiksa kelengkapannya.'
    : missing.length ? `Detik tanpa rekaman: ${missing.join(', ')}.` : 'Semua detik sampling terekam.');

  return <section className="rn-card rn-raw" aria-labelledby="session-detail-title">
    <div className="rn-section-head">
      <div className="rn-section-title">
        <h3 id="session-detail-title" tabIndex={-1} ref={heading}>Data mentah · {run.sampleId ?? 'Kontrol'}</h3>
        <p>{run.condition} · Ulangan {run.trial}{run.storageDays != null && ` · ${formatStorage(run.storageDays)}`} · {explored(run) ? 'Eksplorasi' : `Dataset ${run.samplingSeconds} detik`}</p>
      </div>
      <div className="rn-section-actions">
        <button className="rn-button" data-tone="ink" type="button" disabled={!rows?.length} onClick={() => downloadReadings(rows, `ronose-sesi-${run.id}.csv`, separator)}>
          <Icon name="unduh" size={18} />Ekspor sesi{rows ? ` (${rows.length} baris)` : ''}
        </button>
        {run.sampleId && <button className="rn-button" type="button" disabled={prepared?.loading || (prepared?.rows && !prepared.rows.length)}
          onClick={prepared?.rows ? () => downloadReadings(prepared.rows, `ronose-sampel-${run.sampleId}.csv`, separator) : prepareExport}>
          {prepared?.loading ? 'Menghitung baris…' : prepared?.rows ? `Unduh CSV sampel (${prepared.rows.length} baris)` : 'Ekspor semua sesi sampel'}
        </button>}
      </div>
    </div>
    {prepared?.error && <Notice tone="error" role="alert">Rekaman sampel gagal dimuat. Coba ekspor lagi.</Notice>}
    {prepared?.rows && <Notice role="status">{prepared.rows.length} baris siap diekspor.{prepared.capped && ' Kueri mencapai batas 5.000 baris. CSV mungkin tidak memuat semua rekaman.'}</Notice>}
    {failed ? <Notice tone="error" role="alert">Data mentah gagal dimuat. Pilih Muat ulang sesi.</Notice> : !rows ? <p className="rn-note" role="status">Memuat data mentah…</p> : <>
      <p className="rn-quality" data-tone={!active && !explored(run) && missing.length ? 'warn' : undefined}>
        <strong className="numeric">{explored(run) ? sampling : `${sampling}/${run.samplingSeconds}`}</strong>
        <span>detik sampling dan <b className="numeric">{rows.length - sampling}</b> detik purge dikonfirmasi. {quality}</span>
      </p>
      {(run.fwBuild || run.baseline) && <p className="rn-note">
        {run.fwBuild && <>Build firmware: <b className="rn-data">{run.fwBuild}</b>{run.baseline ? ' · ' : ''}</>}
        {run.baseline && <>Baseline udara bersih: <span className="rn-data">{sensors.map(s => `${s.name} ${run.baseline[s.key]}`).join(' · ')} mV</span></>}
      </p>}
      {rows.length > 0 && <Suspense fallback={<p className="rn-note" role="status">Memuat grafik…</p>}><SessionChart rows={rows} run={run} /></Suspense>}
      {rows.length ? <>
        <div className="table-scroll rn-raw-scroll" role="region" tabIndex={0} aria-label="Rekaman mentah per detik">
          <table className="rn-raw-table">
            <caption className="visually-hidden">Posisi waktu dan enam kanal MQ untuk sesi yang dipilih</caption>
            <thead><tr><th scope="col">Detik ke-</th><th scope="col">Fase</th>{sensors.map(({ key, name }) => <th scope="col" className="numeric" key={key}>{name} (mV)</th>)}<th scope="col">Status alat</th></tr></thead>
            <tbody>{rows.map(row => <tr key={row.elapsed}><th scope="row" className="numeric">{row.elapsed}</th>
              <td>{row.phase === 'PURGE' ? 'Purge' : 'Sampling'}</td>
              {sensors.map(({ key }) => <td className="numeric" key={key}>{row[key] ?? '–'}</td>)}<td>{row.status ?? '–'}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="rn-note rn-raw-hint">Tabel bergulir di dalam kotak: {rows.length} baris.<span className="session-scroll-note"> Geser tabel untuk melihat kolom MQ lain dan status alat.</span></p>
      </> : <p className="rn-note">Belum ada bacaan yang dikaitkan dengan sesi ini.</p>}
    </>}
    {run.sampleId && backend.listPhotos && <SampleTimeline backend={backend} sampleId={run.sampleId} runs={sampleRuns} notes={notes}
      conditions={usbConditions.slice(1)} current={run.condition} complete={isComplete} />}
    {backend.deleteRun && <DeleteRun run={run} backend={backend} active={active} onDeleted={onDeleted} />}
  </section>;
}

export default function SessionView({ backend, hidden, captureState, separator = ',', exportInvalid = false, onRuns, dayZero = null }) {
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [request, setRequest] = useState(0);
  const [notes, setNotes] = useState({});
  const [noteError, setNoteError] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [packaging, setPackaging] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const [undo, setUndo] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const undoTimer = useRef();
  const statusCache = useRef(new Map());
  const reloaded = useRef(0);
  const detailHeading = useRef(null);
  const key = `${request}:${captureState.revision}`;

  useEffect(() => {
    if (hidden) return;
    let ignore = false;
    // Only a found status is kept: a run still recording may not have its last second yet.
    async function deviceStatusOf(run) {
      const known = statusCache.current.get(run.id);
      if (known) return known;
      const found = await backend.runStatus?.(run).catch(() => null) ?? null;
      if (found) statusCache.current.set(run.id, found);
      return found;
    }
    async function load() {
      try {
        const fresh = reloaded.current !== request;
        reloaded.current = request;
        const [runs, loadedNotes] = await Promise.all([backend.listRuns({ fresh }), backend.listNotes ? backend.listNotes({ fresh }).catch(() => null) : {}]);
        if (!ignore) {
          setNotes(loadedNotes ?? {});
          setNoteError(loadedNotes ? null : 'load');
        }
        const rows = [];
        for (let start = 0; start < runs.length && !ignore; start += 10) {
          rows.push(...await Promise.all(runs.slice(start, start + 10).map(async run => ({
            ...run,
            // runInfo reads a finished session's count and status once and keeps them on the run.
            ...await (backend.runInfo ? backend.runInfo(run).catch(() => ({ count: null, deviceStatus: null }))
              : Promise.all([backend.countRun(run.id, run).catch(() => null), backend.runStatus?.(run).catch(() => null) ?? null])
                .then(([count, deviceStatus]) => ({ count, deviceStatus }))),
          }))));
        }
        if (!ignore) { setResult({ key, rows }); onRuns?.(rows); }
      } catch { if (!ignore) setResult({ key, error: true }); }
    }
    void load();
    return () => { ignore = true; };
  }, [backend, hidden, key, onRuns]);

  const rows = result?.key === key ? result.rows : null;
  const failed = result?.key === key && result.error;
  const current = rows?.find(run => run.id === selected);
  const noteOf = run => notes[run.id] ?? emptyNote;
  const needle = query.trim().toLowerCase();
  const visible = (rows ?? []).filter(run => {
    const note = noteOf(run);
    if (filter === 'valid' && note.invalid) return false;
    if (filter === 'invalid' && !note.invalid) return false;
    if (filter === 'unlabeled' && (note.label || !run.sampleId)) return false;
    return !needle || [run.sampleId ?? 'kontrol', run.breadType, run.condition, note.note, note.label].some(text => text?.toLowerCase().includes(needle));
  });

  async function saveNote(run, patch) {
    const previous = noteOf(run);
    const next = { ...previous, ...patch };
    setNotes(value => ({ ...value, [run.id]: next }));
    setNoteError(null);
    try { await backend.saveNote(run.id, next); return previous; }
    catch {
      setNotes(value => ({ ...value, [run.id]: previous }));
      setNoteError(run.sampleId ?? 'kontrol');
      return null;
    }
  }

  // Label and Valid change in one tap, so each change offers a short undo instead of a confirm step.
  function offerUndo(text, items) {
    clearTimeout(undoTimer.current);
    setUndo({ text, items });
    undoTimer.current = setTimeout(() => setUndo(null), 8000);
  }
  async function change(run, patch, text) {
    const previous = await saveNote(run, patch);
    if (previous) offerUndo(text, [[run, { label: previous.label, invalid: previous.invalid }]]);
  }
  async function revert() {
    const items = undo.items;
    setUndo(null);
    for (const [run, patch] of items) await saveNote(run, patch);
  }
  useEffect(() => () => clearTimeout(undoTimer.current), []);

  const shown = visible.slice(0, limit);

  // ML guess per finished plain-bread session on screen. A run's 60 s feature vector is read once, then kept on the run.
  const model = dayZero?.activeSupervised ?? null;
  const [vectors, setVectors] = useState({});
  // The count check can fail (quota, offline) without affecting the guess, so only the run itself decides eligibility.
  const mlReady = run => Boolean(run.sampleId) && !explored(run) && isPlainBread(run.breadType) && (run.samplingSeconds ?? 60) >= 60
    && captureState.id !== run.id;
  const young = run => Date.now() - Date.parse(run.time) < 20 * 60_000;
  const vectorOf = run => run.id in vectors ? vectors[run.id] : run.summary && 'vector' in run.summary ? run.summary.vector : undefined;
  const wanted = model && backend.runFeatures ? shown.filter(run => mlReady(run) && vectorOf(run) === undefined) : [];
  const wantedKey = wanted.map(run => run.id).join();
  // Muat ulang sesi retries guesses that failed to load.
  useEffect(() => setVectors(value => Object.fromEntries(Object.entries(value).filter(([, vector]) => vector !== 'error'))), [request]);
  useEffect(() => {
    if (hidden || !wantedKey) return;
    let ignore = false;
    const queue = wanted.slice();
    async function worker() {
      while (queue.length && !ignore) {
        const run = queue.shift();
        const vector = await backend.runFeatures(run).then(result => result.vector ?? null).catch(() => 'error');
        if (!ignore) setVectors(value => ({ ...value, [run.id]: vector }));
      }
    }
    void Promise.all(Array.from({ length: featureLoads }, worker));
    return () => { ignore = true; };
    // wanted is rebuilt each render; wantedKey names exactly the runs still missing a vector.
  }, [backend, hidden, wantedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function guessCell(run, note) {
    if (!run.sampleId) return <span className="rn-cell-note">–</span>;
    if (!model) return <span className="rn-cell-note">Belum aktif</span>;
    if (captureState.id === run.id) return <span className="rn-cell-note">Sedang direkam</span>;
    if (!mlReady(run)) return <span className="rn-cell-note">Tidak dinilai</span>;
    const vector = vectorOf(run);
    if (vector === undefined) return <span className="rn-cell-note" role="status">Menghitung…</span>;
    if (vector === 'error') return <span className="rn-cell-note" data-tone="warn">Gagal dimuat · muat ulang sesi</span>;
    if (!vector) return <span className="rn-cell-note">{young(run) ? 'Menunggu 60 detik' : 'Fitur tidak lengkap'}</span>;
    const { label } = predictVector(vector, model);
    return <><span className="rn-label-chip" data-label={label}>{label}</span>
      {note.label && note.label !== label && <span className="rn-cell-note" data-tone="warn">Beda dari pengamat</span>}</>;
  }
  // Batch actions reach only rows on screen.
  const pickable = shown.filter(run => run.sampleId);
  const chosen = pickable.filter(run => picked.has(run.id));
  function toggle(id, on) {
    setPicked(value => { const next = new Set(value); if (on) next.add(id); else next.delete(id); return next; });
  }
  async function labelMany(label) {
    setBatchBusy(true);
    const items = [];
    for (const run of chosen) {
      const previous = await saveNote(run, { label });
      if (previous) items.push([run, { label: previous.label, invalid: previous.invalid }]);
    }
    setBatchBusy(false);
    setPicked(new Set());
    if (items.length) offerUndo(`${items.length} sesi diberi label ${label ?? 'Belum dinilai'}`, items);
  }
  const finished = new Map();
  for (const run of rows ?? []) {
    if (run.sampleId && run.count && runState(run.count.sampling, run) === 'complete') finished.set(group(run), (finished.get(group(run)) ?? 0) + 1);
  }

  function open(run) {
    setSelected(run.id);
    requestAnimationFrame(() => detailHeading.current?.focus());
  }

  return <section hidden={hidden} className="rn-sessions" aria-labelledby="session-title" id="sesi">
    <div className="rn-card rn-session-list">
      <div className="rn-section-head">
        <div className="rn-section-title"><h2 id="session-title">Daftar sesi</h2><p>500 sesi terbaru, berdasarkan waktu penetapan ID (WIB).</p></div>
        <div className="rn-section-actions">
          <button type="button" className="rn-button" onClick={() => setRequest(value => value + 1)}><Icon name="muat-ulang-18" size={18} />Muat ulang sesi</button>
          {backend.listNotes && <button type="button" className="rn-button" data-tone="ink" disabled={!rows?.length} onClick={() => setPackaging(true)}><Icon name="unduh" size={18} />Paket dataset</button>}
        </div>
      </div>
      {failed ? <Notice tone="error" role="alert">Daftar sesi gagal dimuat. Periksa koneksi lalu muat ulang.</Notice>
        : !rows ? <p className="rn-note" role="status">Memuat daftar sesi…</p>
        : !rows.length ? <Notice>Belum ada sesi. Mulai sesi lewat kontrol akuisisi untuk membuat rekaman pertama.</Notice>
        : <>
          {rows.some(run => run.count === null) && <Notice tone="warn" role="status">Jumlah rekaman beberapa sesi belum dapat diperiksa. Muat ulang untuk mencoba lagi.</Notice>}
          {noteError === 'load' ? <Notice tone="warn" role="status">Label dan catatan belum dapat dimuat. Muat ulang sesi untuk mencoba lagi.</Notice>
            : noteError && <Notice tone="error" role="alert">Perubahan untuk {noteError} belum tersimpan. Periksa koneksi lalu coba lagi.</Notice>}
          <div className="rn-sheet-tools">
            <label className="rn-search"><span className="visually-hidden">Cari sesi</span>
              <input type="search" value={query} placeholder="Cari ID sampel, kondisi, atau catatan" onChange={event => setQuery(event.target.value)} /></label>
            <Pills label="Saring sesi" items={filters} value={filter} onChange={setFilter} />
          </div>
          <div className="table-scroll rn-session-scroll" role="region" tabIndex={0} aria-label="Tabel sesi akuisisi">
            <table className="rn-session-table">
              <caption className="visually-hidden">Sesi akuisisi dari yang terbaru. Pilih waktu sesi untuk melihat data mentah.</caption>
              <thead><tr>
                <th scope="col" className="rn-pick-col"><input type="checkbox" aria-label="Pilih semua sesi bersampel yang tampil" disabled={!pickable.length}
                  checked={pickable.length > 0 && chosen.length === pickable.length} onChange={event => setPicked(event.target.checked ? new Set(pickable.map(run => run.id)) : new Set())} /></th>
                {['Waktu (WIB)', 'Sampel', 'Kondisi', 'Kelengkapan', 'Alat', 'Tebakan ML'].map(label => <th key={label} scope="col">{label}</th>)}
                <th scope="col"><span className="rn-th-legend">Label pengamat <LabelLegend /></span></th>
                {['Catatan', 'Valid'].map(label => <th key={label} scope="col">{label}</th>)}
              </tr></thead>
              <tbody>{shown.map(run => {
                const note = noteOf(run);
                const name = `${run.sampleId ?? 'kontrol'} ${sessionClock.format(new Date(run.time))}`;
                const state = run.count === null ? null : runState(run.count.sampling, run);
                const duplicate = (finished.get(group(run)) ?? 0) > Number(state === 'complete');
                const active = captureState.id === run.id;
                const trainingInfo = explainRunTraining(run, note, { dayZeroModel: dayZero?.stored, supervisedModel: dayZero?.supervised, coverage: dayZero?.coverage });
                const disagree = run.deviceStatus && note.label && run.deviceStatus !== note.label;
                return <tr key={run.id} data-selected={run.id === selected} data-invalid={note.invalid || undefined} data-picked={picked.has(run.id) || undefined}>
                  <td className="rn-pick-col">{run.sampleId && <input type="checkbox" checked={picked.has(run.id)} aria-label={`Pilih sesi ${name}`} onChange={event => toggle(run.id, event.target.checked)} />}</td>
                  <th scope="row" data-label="Waktu"><button className="rn-session-pick" type="button" aria-current={run.id === selected ? 'true' : undefined} onClick={() => open(run)}>
                    <time dateTime={run.time}><span>{formatDate(run.time)}</span> <b>{sessionClock.format(new Date(run.time))}</b></time>
                  </button></th>
                  <td data-label="Sampel"><strong className="numeric">{run.sampleId ?? 'Kontrol'}</strong>{run.breadType && <span className="rn-cell-note">{run.breadType}</span>}</td>
                  <td data-label="Kondisi">{run.condition}<span className="rn-cell-note">Ulangan {run.trial} · {formatStorage(run.storageDays)}</span>
                    {duplicate && <span className="rn-cell-note" data-tone="warn">Ulangan sudah tercatat</span>}</td>
                  <td data-label="Kelengkapan"><span className="rn-run-line"><span className="rn-run-state" data-state={active ? 'active' : state ?? 'unknown'}>{active && <i aria-hidden="true" />}{active ? 'Sedang direkam di tab ini' : state ? stateLabels[state] : 'Belum diperiksa'}</span>
                    <span className="rn-data rn-run-count">{run.count === null ? '–' : samplingCount(run, run.count.sampling)}</span></span></td>
                  <td data-label="Alat">{run.deviceStatus ? <span className="rn-label-chip" data-label={run.deviceStatus}>{run.deviceStatus}</span> : <span className="rn-cell-note">–</span>}
                    {disagree && <span className="rn-cell-note" data-tone="warn">Beda dari pengamat</span>}</td>
                  <td data-label="Tebakan ML">{guessCell(run, note)}</td>
                  <td data-label="Label pengamat">{run.sampleId ? <><span className="rn-select rn-label-select" data-label={note.label ?? undefined}>
                    <select value={note.label ?? ''} aria-label={`Label pengamat ${name}`} onChange={event => change(run, { label: event.target.value || null }, `Label ${run.sampleId} diubah ke ${event.target.value || 'Belum dinilai'}`)}>
                      <option value="">Belum dinilai</option>{labels.map(label => <option key={label}>{label}</option>)}
                    </select><Icon name="chevron" /></span>{trainingInfo && <span className="rn-cell-note rn-ml-note" key={trainingInfo.text} data-tone={trainingInfo.tone}>{trainingInfo.text}</span>}</> : <span className="rn-cell-note">Kontrol</span>}</td>
                  <td data-label="Catatan"><NoteInput run={run} note={note} onSave={patch => saveNote(run, patch)} /></td>
                  <td data-label="Valid"><label className="rn-valid"><input type="checkbox" checked={!note.invalid} onChange={event => change(run, { invalid: !event.target.checked }, `${run.sampleId ?? 'Kontrol'} ditandai ${event.target.checked ? 'valid' : 'tidak valid'}`)} />
                    <span>{note.invalid ? 'Tidak' : 'Valid'}</span><span className="visually-hidden"> {name}</span></label></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          {chosen.length > 0 && <div className="rn-batch" role="group" aria-label="Aksi sesi terpilih">
            <p><b className="numeric">{chosen.length}</b> sesi terpilih</p>
            <span className="rn-select"><select aria-label="Beri label sesi terpilih" value="" disabled={batchBusy} onChange={event => labelMany(event.target.value === 'none' ? null : event.target.value)}>
              <option value="" disabled>{batchBusy ? 'Menyimpan…' : 'Beri label terpilih…'}</option>{labels.map(label => <option key={label}>{label}</option>)}<option value="none">Belum dinilai</option>
            </select><Icon name="chevron" /></span>
            <button type="button" className="rn-button" onClick={() => setPicked(new Set())}>Batal pilih</button>
          </div>}
          {!visible.length && <Notice>Tidak ada sesi yang cocok. Ubah pencarian atau saringan.</Notice>}
          {visible.length > shown.length && <button type="button" className="rn-button rn-more" onClick={() => setLimit(value => value + pageSize())}>
            Tampilkan {Math.min(pageSize(), visible.length - shown.length)} sesi lagi</button>}
          <p className="rn-note">{shown.length} dari {rows.length} sesi ditampilkan. {!current && 'Pilih waktu sesi untuk melihat data mentah dan ekspor CSV.'} Label, catatan, dan Valid tersimpan saat diubah; sesi tidak valid tidak masuk Paket dataset.<span className="session-scroll-note"> Geser tabel untuk melihat kolom lain.</span></p>
        </>}
    </div>
    {undo && <div className="rn-snackbar" role="status"><p>{undo.text}</p><button type="button" className="rn-button" onClick={revert}>Batalkan</button></div>}
    {current && <RunDetail key={current.id} run={current} backend={backend} revision={key} active={captureState.id === current.id} heading={detailHeading} separator={separator}
      notes={notes} sampleRuns={current.sampleId ? rows.filter(run => run.sampleId === current.sampleId) : []}
      onDeleted={() => { setSelected(null); setRequest(value => value + 1); }} />}
    {backend.listNotes && packaging && <Suspense fallback={<p className="rn-note" role="status">Memuat paket dataset…</p>}>
      <DatasetDialog open onClose={() => setPackaging(false)} backend={backend} runs={visible} notes={notes} separator={separator}
        exportInvalid={exportInvalid} filterLabel={filters.find(([id]) => id === filter)[1]} />
    </Suspense>}
  </section>;
}
