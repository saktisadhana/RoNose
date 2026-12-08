import { useEffect, useRef, useState } from 'react';
import { ArrowClockwise, DownloadSimple } from '@phosphor-icons/react';
import { missingRanges, runState } from './acquisition.mjs';
import { downloadReadings } from './dataFormat.mjs';
import { formatDate, sensors } from './readings.mjs';
import { formatStorage } from './sampleMeta.mjs';

const stateLabels = { none: 'Tidak dimulai', partial: 'Tidak lengkap', complete: 'Lengkap', explore: 'Eksplorasi' };
const explored = run => run.mode === 'eksplorasi';
const samplingCount = (run, count) => explored(run) ? `${count} detik` : `${count}/${run.samplingSeconds}`;
const sessionClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const group = run => JSON.stringify([run.sampleId, run.condition, run.trial]);

function RunDetail({ run, backend, revision, active, heading }) {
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

  return <section className="session-detail" aria-labelledby="session-detail-title">
    <div className="section-title session-title">
      <div>
        <h3 id="session-detail-title" tabIndex={-1} ref={heading}>Data mentah · {run.sampleId ?? 'Kontrol'}</h3>
        <p>{run.condition} · Ulangan {run.trial} · {formatStorage(run.storageDays)} · {explored(run) ? 'Eksplorasi' : `Dataset ${run.samplingSeconds} detik`}</p>
      </div>
      <div className="session-actions">
        <button className="button export" type="button" disabled={!rows?.length} onClick={() => downloadReadings(rows, `ronose-sesi-${run.id}.csv`)}>
          <DownloadSimple size={18} aria-hidden="true" /> Ekspor sesi{rows ? ` (${rows.length} baris)` : ''}
        </button>
        {run.sampleId && <button className="button quiet" type="button" disabled={prepared?.loading || (prepared?.rows && !prepared.rows.length)}
          onClick={prepared?.rows ? () => downloadReadings(prepared.rows, `ronose-sampel-${run.sampleId}.csv`) : prepareExport}>
          {prepared?.loading ? 'Menghitung baris…' : prepared?.rows ? `Unduh CSV sampel (${prepared.rows.length} baris)` : 'Ekspor semua sesi sampel'}
        </button>}
      </div>
    </div>
    {prepared?.error && <p className="usb-error" role="alert">Rekaman sampel gagal dimuat. Coba ekspor lagi.</p>}
    {prepared?.rows && <p className="sample-note" role="status">{prepared.rows.length} baris siap diekspor.{prepared.capped && ' Kueri mencapai batas 5.000 baris. CSV mungkin tidak memuat semua rekaman.'}</p>}
    {failed ? <p className="log-empty" role="alert">Data mentah gagal dimuat. Pilih Muat ulang sesi.</p> : !rows ? <p className="log-empty" role="status">Memuat data mentah…</p> : <>
      <p className="session-quality"><strong className="numeric">{explored(run) ? sampling : `${sampling}/${run.samplingSeconds}`}</strong> detik sampling dan <strong className="numeric">{rows.length - sampling}</strong> detik purge dikonfirmasi.
        {active ? ' Akuisisi di tab ini masih berjalan.' : explored(run) ? ' Sesi eksplorasi tidak diperiksa kelengkapannya.' : missing.length ? ` Detik tanpa rekaman: ${missing.join(', ')}.` : ' Semua detik sampling terekam.'}
      </p>
      {rows.length ? <div className="table-scroll" role="region" tabIndex={0} aria-label="Rekaman mentah per detik">
        <table className="raw-table">
          <caption className="visually-hidden">Posisi waktu dan enam kanal MQ untuk sesi yang dipilih</caption>
          <thead><tr><th scope="col">Detik ke-</th><th scope="col">Fase</th>{sensors.map(({ key, name }) => <th scope="col" className="numeric" key={key}>{name} (mV)</th>)}<th scope="col">Status alat</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.elapsed}><th scope="row" className="numeric">{row.elapsed}</th>
            <td>{row.phase === 'PURGE' ? 'Purge' : 'Sampling'}</td>
            {sensors.map(({ key }) => <td className="numeric" key={key}>{row[key] ?? '–'}</td>)}<td>{row.status ?? '–'}</td></tr>)}</tbody>
        </table>
      </div> : <p className="log-empty">Belum ada bacaan yang dikaitkan dengan sesi ini.</p>}
    </>}
  </section>;
}

export default function SessionView({ backend, hidden, captureState }) {
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [request, setRequest] = useState(0);
  const detailHeading = useRef(null);
  const key = `${request}:${captureState.revision}`;

  useEffect(() => {
    if (hidden) return;
    let ignore = false;
    async function load() {
      try {
        const runs = await backend.listRuns();
        const rows = [];
        for (let start = 0; start < runs.length && !ignore; start += 10) {
          rows.push(...await Promise.all(runs.slice(start, start + 10).map(async run => ({
            ...run, count: await backend.countRun(run.id).catch(() => null),
          }))));
        }
        if (!ignore) setResult({ key, rows });
      } catch { if (!ignore) setResult({ key, error: true }); }
    }
    void load();
    return () => { ignore = true; };
  }, [backend, hidden, key]);

  const rows = result?.key === key ? result.rows : null;
  const failed = result?.key === key && result.error;
  const current = rows?.find(run => run.id === selected);
  const finished = new Map();
  for (const run of rows ?? []) {
    if (run.sampleId && run.count && runState(run.count.sampling, run) === 'complete') finished.set(group(run), (finished.get(group(run)) ?? 0) + 1);
  }

  function open(run) {
    setSelected(run.id);
    requestAnimationFrame(() => detailHeading.current?.focus());
  }

  return <section hidden={hidden} className="session-view" aria-labelledby="session-title" id="sesi">
    <div className="section-title session-title">
      <div><h2 id="session-title">Daftar sesi</h2><p>100 sesi terbaru, berdasarkan waktu penetapan ID (WIB).</p></div>
      <button type="button" className="button quiet" onClick={() => setRequest(value => value + 1)}><ArrowClockwise size={17} aria-hidden="true" /> Muat ulang sesi</button>
    </div>
    {failed ? <p className="log-empty" role="alert">Daftar sesi gagal dimuat. Periksa koneksi lalu muat ulang.</p>
      : !rows ? <p className="log-empty" role="status">Memuat daftar sesi…</p>
      : !rows.length ? <p className="log-empty">Belum ada sesi. Mulai sesi lewat kontrol akuisisi untuk membuat rekaman pertama.</p>
      : <>
        {rows.some(run => run.count === null) && <p className="usb-error" role="status">Jumlah rekaman beberapa sesi belum dapat diperiksa. Muat ulang untuk mencoba lagi.</p>}
        <div className="table-scroll" role="region" tabIndex={0} aria-label="Tabel sesi akuisisi">
          <table className="session-table">
            <caption className="visually-hidden">Sesi akuisisi dari yang terbaru. Pilih waktu sesi untuk melihat data mentah.</caption>
            <thead><tr>{['Waktu (WIB)', 'Sampel', 'Kelengkapan', 'Kondisi pengamatan', 'Ulangan', 'Penyimpanan'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{rows.map(run => {
              const state = run.count === null ? null : runState(run.count.sampling, run);
              const duplicate = (finished.get(group(run)) ?? 0) > Number(state === 'complete');
              const active = captureState.id === run.id;
              return <tr key={run.id} data-selected={run.id === selected}>
                <th scope="row"><button className="button quiet session-pick" type="button" aria-current={run.id === selected ? 'true' : undefined} onClick={() => open(run)}>
                  <time dateTime={run.time}>{formatDate(run.time)} <b>{sessionClock.format(new Date(run.time))}</b></time>
                </button></th>
                <td><strong className="numeric">{run.sampleId ?? 'Kontrol'}</strong>{run.breadType && <span className="reading-phase">{run.breadType}</span>}</td>
                <td><span className="run-state" data-state={active ? undefined : state}>{active ? 'Sedang direkam di tab ini' : state ? stateLabels[state] : 'Belum diperiksa'}</span>
                  <span className="reading-phase numeric">{run.count === null ? '–' : samplingCount(run, run.count.sampling)}</span>
                  {duplicate && <span className="reading-phase">Ulangan sudah tercatat</span>}</td>
                <td>{run.condition}</td><td className="numeric">{run.trial}</td><td>{formatStorage(run.storageDays)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <p className="sample-note session-hint">{!current && 'Pilih waktu sesi untuk melihat data mentah dan ekspor CSV.'}<span className="session-scroll-note"> Geser tabel untuk melihat kolom lain.</span></p>
      </>}
    {current && <RunDetail key={current.id} run={current} backend={backend} revision={key} active={captureState.id === current.id} heading={detailHeading} />}
  </section>;
}
