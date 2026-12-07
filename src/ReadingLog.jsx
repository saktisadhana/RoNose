import { useState } from 'react';
import { ArrowClockwise, CaretDown } from '@phosphor-icons/react';
import { formatDate, formatNumber, formatTime, sensors } from './readings.mjs';
import { formatStorage } from './sampleMeta.mjs';

const previewCount = 6;

export default function ReadingLog({ rows, source, phase, reload }) {
  const [expanded, setExpanded] = useState(false);
  const newestFirst = rows.toReversed();
  const shown = expanded ? newestFirst : newestFirst.slice(0, previewCount);
  const description = phase === 'loading' ? 'Membaca pengukuran yang tersimpan…'
    : phase === 'error' ? 'Gagal membaca riwayat. Coba muat ulang.'
    : `${rows.length} rekaman ${source === 'demo' ? 'simulasi' : 'perangkat'} · Terbaru dulu`;

  return (
    <section className="log" id="riwayat" aria-labelledby="log-title">
      <div className="section-title log-title">
        <div><h2 id="log-title">Riwayat pengukuran</h2><p>{description}</p></div>
        <button className="button quiet" type="button" onClick={() => phase !== 'loading' && reload()} aria-disabled={phase === 'loading'}><ArrowClockwise size={17} aria-hidden="true" /> Muat ulang</button>
      </div>
      {shown.length ? (
        <>
          <div className="table-scroll" role="region" aria-label="Tabel pembacaan sensor, dapat digulir" tabIndex={0}>
            <table>
              <caption className="visually-hidden">Pembacaan mentah. Satuan ditampilkan untuk tiap rekaman.</caption>
              <thead><tr><th scope="col">Waktu (WIB)</th><th scope="col">{source === 'device' ? 'Sampel / perangkat' : 'Perangkat'}</th><th scope="col">Status sampel</th>{sensors.map(({ key, name }) => <th className="numeric" key={key} scope="col">{name}</th>)}</tr></thead>
              <tbody id="log-rows">
                {shown.map(row => (
                  <tr key={`${row.device}:${row.time}`}>
                    <th scope="row"><time dateTime={row.time}><b>{formatTime(row.time)}</b> {formatDate(row.time)}</time></th>
                    <td>{row.sampleId && <b className="numeric">{row.sampleId} · </b>}<span className="numeric">{row.device}</span>{row.condition && <small className="reading-phase">{row.condition} · Ulangan {row.trial}{row.storageDays != null && ` · ${formatStorage(row.storageDays)} disimpan`}</small>}</td>
                    <td>{row.status ?? 'Belum diklasifikasi'}{row.phase && <small className="reading-phase">{row.phase === 'PURGE' ? 'Purge' : 'Sampling'} · Sesi {row.session} · {row.elapsed} dtk</small>}</td>
                    {sensors.map(({ key }) => <td className="numeric" key={key}>{formatNumber(row[key])}{row[key] != null && <small className={source === 'device' ? 'reading-unit' : 'visually-hidden'}> {row.unit ?? 'ADC'}</small>}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > previewCount && <button className="button log-more" type="button" aria-expanded={expanded} aria-controls="log-rows" onClick={() => setExpanded(!expanded)}><CaretDown size={15} aria-hidden="true" />{expanded ? 'Ringkas tabel' : `Lihat semua ${rows.length} rekaman`}</button>}
        </>
      ) : <p className="log-empty">{phase === 'ready' ? 'Tidak ada baris untuk ditampilkan dari sumber ini.' : 'Tabel belum tersedia.'}</p>}
    </section>
  );
}
