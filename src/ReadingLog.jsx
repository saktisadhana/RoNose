import { useState } from 'react';
import { CardHead, Icon } from './rn.jsx';
import { formatDate, formatNumber, formatTime, sensors } from './readings.mjs';
import { formatStorage } from './sampleMeta.mjs';

const previewCount = 6;
const statusTone = { Segar: ['fresh', 'segar'], Waspada: ['warning', 'waspada'], Berjamur: ['mold', 'berjamur'] };

function StatusChip({ status }) {
  const [tone, icon] = statusTone[status] ?? [];
  return <span className="rn-status-chip" data-tone={tone}>{icon && <Icon name={icon} size={16} />}{status ?? 'Belum diklasifikasi'}</span>;
}

// Frames from one run share a timestamp when seeded or batched, so the run position keeps keys unique.
const rowKey = row => row.runId ? `${row.runId}:${row.phase}:${row.elapsed}` : `${row.device}:${row.time}`;

export default function ReadingLog({ rows, source, phase, reload, notes = {} }) {
  const [expanded, setExpanded] = useState(false);
  const newestFirst = rows.toReversed();
  const shown = expanded ? newestFirst : newestFirst.slice(0, previewCount);
  const description = phase === 'loading' ? 'Membaca pengukuran yang tersimpan…'
    : phase === 'error' ? 'Gagal membaca riwayat. Coba muat ulang.'
    : `${rows.length} rekaman ${source === 'demo' ? 'simulasi' : 'perangkat'} · terbaru dulu`;
  const unit = row => source === 'device' && row.unit ? ` ${row.unit}` : '';

  return (
    <section className="rn-card rn-log" id="riwayat" aria-labelledby="log-title">
      <div className="rn-card-row">
        <CardHead icon="tabel" title="Riwayat pengukuran" id="log-title" />
        <p className="rn-data rn-log-description" role="status">{description}</p>
        <button className="rn-button" type="button" onClick={() => phase !== 'loading' && reload()} aria-disabled={phase === 'loading'}><Icon name="muat-ulang" />Muat ulang</button>
      </div>
      {shown.length ? (
        <>
          <div className="rn-table-wrap table-scroll" role="region" aria-label="Tabel pembacaan sensor, dapat digulir" tabIndex={0}>
            <table className="rn-table">
              <caption className="visually-hidden">Pembacaan mentah. Satuan ditampilkan untuk tiap rekaman.</caption>
              <thead><tr><th scope="col">Waktu (WIB)</th><th scope="col">{source === 'device' ? 'Sampel / perangkat' : 'Perangkat'}</th><th scope="col">{source === 'device' ? 'Status firmware' : 'Status sampel'}</th>{sensors.map(({ key, name }) => <th className="numeric" key={key} scope="col">{name}</th>)}</tr></thead>
              <tbody id="log-rows">
                {shown.map(row => {
                  const observer = source === 'device' && row.runId ? notes[row.runId]?.label : null;
                  return (
                  <tr key={rowKey(row)}>
                    <th scope="row"><time dateTime={row.time}>{formatTime(row.time)}  {formatDate(row.time)}</time></th>
                    <td>{row.sampleId && <b className="numeric">{row.sampleId} · </b>}<span className="numeric">{row.device}</span>{row.condition && <small className="reading-phase">{row.condition} · Ulangan {row.trial}{row.storageDays != null && ` · ${formatStorage(row.storageDays)} disimpan`}</small>}</td>
                    <td>{row.status ?? 'Belum diklasifikasi'}{observer && <small className="reading-observer">Label pengamat: <b>{observer}</b></small>}{row.phase && <small className="reading-phase">{row.phase === 'PURGE' ? 'Purge' : 'Sampling'} · Sesi {row.session} · {row.elapsed} dtk</small>}</td>
                    {sensors.map(({ key }) => <td className="numeric" key={key}>{formatNumber(row[key])}{row[key] != null && <small className={unit(row) ? 'reading-unit' : 'visually-hidden'}>{unit(row) || ' ADC'}</small>}</td>)}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="rn-log-cards" aria-label="Rekaman terbaru">
            {shown.map(row => {
              const observer = source === 'device' && row.runId ? notes[row.runId]?.label : null;
              return (
              <li key={rowKey(row)} className="rn-log-card">
                <div className="rn-log-card-head">
                  <time className="rn-data" dateTime={row.time}>{formatTime(row.time)} WIB · {formatDate(row.time)}</time>
                  <StatusChip status={row.status} />
                </div>
                {(row.sampleId || row.condition || observer) && <p className="rn-note">{row.sampleId && <b className="numeric">{row.sampleId}</b>}{row.condition && ` ${row.condition} · Ulangan ${row.trial}`}{observer && <> · Pengamat: <b>{observer}</b></>}</p>}
                <dl className="rn-log-values">{sensors.map(({ key, name }) => <div key={key}><dt>{name}</dt><dd className="numeric">{formatNumber(row[key])}{unit(row) && <small>{unit(row)}</small>}</dd></div>)}</dl>
              </li>
              );
            })}
          </ul>
          {rows.length > previewCount && <button className="rn-button rn-log-more" type="button" aria-expanded={expanded} aria-controls="log-rows" onClick={() => setExpanded(!expanded)}><Icon name="chevron" className={expanded ? 'rn-flip' : undefined} />{expanded ? 'Ringkas tabel' : `Lihat semua ${rows.length} rekaman`}</button>}
        </>
      ) : <p className="log-empty">{phase === 'ready' ? 'Tidak ada baris untuk ditampilkan dari sumber ini.' : 'Tabel belum tersedia.'}</p>}
    </section>
  );
}
