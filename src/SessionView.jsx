import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { missingRanges, runState } from './acquisition.mjs';
import { downloadReadings } from './dataFormat.mjs';
import { formatDate, sensors } from './readings.mjs';
import { formatStorage, usbConditions } from './sampleMeta.mjs';
import { Icon, Notice, Pills } from './rn.jsx';
import { cleanNote, labels } from './workbench.mjs';
import { explainRunTraining } from './dayZeroTraining.mjs';
import { SampleTimeline } from './SamplePhotos.jsx';
const DatasetDialog = lazy(() => import('./DatasetDialog.jsx'));

const stateLabels = { none: 'Tidak dimulai', partial: 'Tidak lengkap', complete: 'Lengkap', explore: 'Eksplorasi' };
const explored = run => run.mode === 'eksplorasi';
const samplingCount = (run, count) => explored(run) ? `${count} detik` : `${count}/${run.samplingSeconds}`;
const sessionClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const group = run => JSON.stringify([run.sampleId, run.condition, run.trial]);
const filters = [['all', 'Semua'], ['valid', 'Valid'], ['invalid', 'Tidak valid'], ['unlabeled', 'Tanpa label']];
const emptyNote = cleanNote();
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
  const detailHeading = useRef(null);
  const key = `${request}:${captureState.revision}`;

  useEffect(() => {
    if (hidden) return;
    let ignore = false;
    async function load() {
      try {
        const [runs, loadedNotes] = await Promise.all([backend.listRuns(), backend.listNotes ? backend.listNotes().catch(() => null) : {}]);
        if (!ignore) {
          setNotes(loadedNotes ?? {});
          setNoteError(loadedNotes ? null : 'load');
        }
        const rows = [];
        for (let start = 0; start < runs.length && !ignore; start += 10) {
          rows.push(...await Promise.all(runs.slice(start, start + 10).map(async run => ({
            ...run, count: await backend.countRun(run.id).catch(() => null),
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
    try { await backend.saveNote(run.id, next); }
    catch {
      setNotes(value => ({ ...value, [run.id]: previous }));
      setNoteError(run.sampleId ?? 'kontrol');
    }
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
              <thead><tr>{['Waktu (WIB)', 'Sampel', 'Kelengkapan', 'Kondisi pengamatan', 'Ulangan', 'Penyimpanan', 'Label pengamat', 'Catatan', 'Valid'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>{visible.map(run => {
                const note = noteOf(run);
                const name = `${run.sampleId ?? 'kontrol'} ${sessionClock.format(new Date(run.time))}`;
                const state = run.count === null ? null : runState(run.count.sampling, run);
                const duplicate = (finished.get(group(run)) ?? 0) > Number(state === 'complete');
                const active = captureState.id === run.id;
                const trainingInfo = explainRunTraining(run, note, { dayZeroModel: dayZero?.stored, supervisedModel: dayZero?.supervised });
                return <tr key={run.id} data-selected={run.id === selected} data-invalid={note.invalid || undefined}>
                  <th scope="row"><button className="rn-session-pick" type="button" aria-current={run.id === selected ? 'true' : undefined} onClick={() => open(run)}>
                    <time dateTime={run.time}><span>{formatDate(run.time)}</span> <b>{sessionClock.format(new Date(run.time))}</b></time>
                  </button></th>
                  <td><strong className="numeric">{run.sampleId ?? 'Kontrol'}</strong>{run.breadType && <span className="rn-cell-note">{run.breadType}</span>}</td>
                  <td><span className="rn-run-line"><span className="rn-run-state" data-state={active ? 'active' : state ?? 'unknown'}>{active && <i aria-hidden="true" />}{active ? 'Sedang direkam di tab ini' : state ? stateLabels[state] : 'Belum diperiksa'}</span>
                    <span className="rn-data rn-run-count">{run.count === null ? '–' : samplingCount(run, run.count.sampling)}</span></span>
                    {duplicate && <span className="rn-cell-note">Ulangan sudah tercatat</span>}</td>
                  <td>{run.condition}</td><td className="numeric">{run.trial}</td><td>{formatStorage(run.storageDays)}</td>
                  <td>{run.sampleId ? <><span className="rn-select rn-label-select" data-label={note.label ?? undefined}>
                    <select value={note.label ?? ''} aria-label={`Label pengamat ${name}`} onChange={event => saveNote(run, { label: event.target.value || null })}>
                      <option value="">Belum dinilai</option>{labels.map(label => <option key={label}>{label}</option>)}
                    </select><Icon name="chevron" /></span>{trainingInfo && <span className="rn-cell-note" data-tone={trainingInfo.tone}>{trainingInfo.text}</span>}</> : <span className="rn-cell-note">Kontrol</span>}</td>
                  <td><NoteInput run={run} note={note} onSave={patch => saveNote(run, patch)} /></td>
                  <td><label className="rn-valid"><input type="checkbox" checked={!note.invalid} onChange={event => saveNote(run, { invalid: !event.target.checked })} />
                    <span>{note.invalid ? 'Tidak' : 'Valid'}</span><span className="visually-hidden"> {name}</span></label></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          {!visible.length && <Notice>Tidak ada sesi yang cocok. Ubah pencarian atau saringan.</Notice>}
          <p className="rn-note">{visible.length} dari {rows.length} sesi. {!current && 'Pilih waktu sesi untuk melihat data mentah dan ekspor CSV.'} Label, catatan, dan Valid tersimpan saat diubah; sesi tidak valid tidak masuk Paket dataset.<span className="session-scroll-note"> Geser tabel untuk melihat kolom lain.</span></p>
        </>}
    </div>
    {current && <RunDetail key={current.id} run={current} backend={backend} revision={key} active={captureState.id === current.id} heading={detailHeading} separator={separator}
      notes={notes} sampleRuns={current.sampleId ? rows.filter(run => run.sampleId === current.sampleId) : []}
      onDeleted={() => { setSelected(null); setRequest(value => value + 1); }} />}
    {backend.listNotes && packaging && <Suspense fallback={<p className="rn-note" role="status">Memuat paket dataset…</p>}>
      <DatasetDialog open onClose={() => setPackaging(false)} backend={backend} runs={visible} notes={notes} separator={separator}
        exportInvalid={exportInvalid} filterLabel={filters.find(([id]) => id === filter)[1]} />
    </Suspense>}
  </section>;
}
