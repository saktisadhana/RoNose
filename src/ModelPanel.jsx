import { CardHead, Notice } from './rn.jsx';
import { minSamples } from './dayZeroTraining.mjs';
import { classOrder, minSamplesPerClass } from './supervisedModel.mjs';

const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const stamp = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
const when = iso => iso ? `${stamp.format(new Date(iso))} WIB` : '';
const triggers = { auto: 'Otomatis', manual: 'Manual' };

function Outcome({ last }) {
  if (!last) return null;
  const text = {
    trained: `Model diperbarui dari ${last.samples} sampel.`,
    unchanged: `Tidak ada data baru untuk acuan hari ke-0 (${last.labelled} sampel hari ke-0 berlabel Segar).`,
    short: `Belum dilatih. ${last.samples} dari minimal ${minSamples} sampel hari ke-0 punya 60 detik sampling lengkap (${last.labelled} sampel berlabel Segar).`,
    error: `Gagal: ${last.message}`,
  }[last.outcome];
  return <Notice tone={last.outcome === 'trained' ? 'ok' : last.outcome === 'error' ? 'error' : 'info'} role="status">
    <b>Pelatihan terakhir · {triggers[last.trigger]} · {when(last.at)}.</b> {text}
  </Notice>;
}

// Shows what the automatic retraining did, the day-0 and 3-class models now in use, and lets the operator retrain on demand.
export default function ModelPanel({ dayZero }) {
  const { stored, bundled, supervised, progress, coverage, status, last, train } = dayZero;
  const model = stored ?? bundled;
  const previous = stored?.previous;
  const counts = progress?.counts ?? {};
  const ev = supervised?.eval;
  return <section className="rn-card rn-model" aria-labelledby="model-title">
    <CardHead icon="grafik" id="model-title" title="Model acuan hari ke-0" />
    <p className="rn-note">Dilatih dari sesi roti tawar <b>hari ke-0</b> berlabel pengamat <b>Segar</b> yang tidak ditandai tidak valid, satu sesi lengkap per sampel. Berjalan otomatis saat halaman dibuka dan beberapa detik setelah label atau validitas sesi berubah.</p>
    <dl className="rn-model-facts">
      <div><dt>Model aktif</dt><dd>{stored ? `Dilatih ${triggers[stored.trigger].toLowerCase()} · ${when(stored.trainedAt)}` : 'Acuan bawaan (arsip K1–K5)'}</dd></div>
      <div><dt>Sampel</dt><dd className="numeric">{model.sampleCount}{previous && <span> · sebelumnya {previous.sampleCount}</span>}</dd></div>
      <div><dt>Ambang skor</dt><dd className="numeric">{number.format(model.cutoff)}{previous && <span> · sebelumnya {number.format(previous.cutoff)}</span>}</dd></div>
    </dl>
    {status === 'loading' ? <p className="rn-note" role="status">Memeriksa model tersimpan…</p> : <Outcome last={last} />}
    {stored?.runs && <table className="rn-model-runs">
      <caption>Skor uji-silang per sampel (lebih kecil = lebih mirip sampel lain)</caption>
      <thead><tr><th scope="col">Sampel</th><th scope="col">Sesi</th><th scope="col">Skor</th></tr></thead>
      <tbody>{stored.runs.map(run => <tr key={run.runId}>
        <th scope="row" className="rn-data">{run.sampleId}</th>
        <td className="rn-data">{run.runId.slice(0, 8)}</td>
        <td><span className="rn-model-score"><span aria-hidden="true"><i style={{ width: `${Math.min(100, run.score / model.cutoff * 100)}%` }} /></span>
          <span className="numeric">{number.format(run.score)}</span></span></td>
      </tr>)}</tbody>
    </table>}

    <div className="rn-model-sub">
      <h3 className="rn-card-title">Model klasifikasi 3 kelas (Segar, Waspada, Berjamur)</h3>
      <p className="rn-note">Memakai seluruh sesi roti tawar 60 detik berlabel pengamat dari hari ke-0 sampai hari ke-7 (maksimal satu sesi per sampel per hari). Aktif otomatis setelah minimal dua kelas masing-masing memiliki {minSamplesPerClass} sampel fisik berbeda yang siap latih. Siap latih berarti sesi berlabel, valid, dan memiliki 60 detik sampling lengkap; angka ini diperbarui setelah pelatihan otomatis berjalan.</p>
      <dl className="rn-model-facts">
        {classOrder.map(name => {
          const labelled = counts[name] ?? { samples: 0, runs: 0 };
          const usable = coverage?.[name];
          return <div key={name}><dt>Label {name}</dt><dd className="numeric">{usable ? usable.samples : '–'}/{minSamplesPerClass} sampel siap latih
            <span> · {labelled.samples} sampel berlabel ({labelled.runs} sesi)</span></dd></div>;
        })}
      </dl>
      {supervised ? <p className="rn-note">
        <b>Model 3-kelas aktif</b> ({supervised.classes.join(' / ')} · {supervised.runCount} sesi pada {supervised.sampleCount} sampel{supervised.trainedAt ? ` · ${when(supervised.trainedAt)}` : ''}).
        {ev && <> Uji-silang antar-sampel: cocok {ev.modelCorrect}/{ev.total} sesi (firmware {ev.firmwareCorrect}/{ev.total}); alarm palsu pada Segar {ev.modelFreshFalseAlarm}/{ev.freshTotal} (firmware {ev.firmwareFreshFalseAlarm}/{ev.freshTotal}){ev.moldTotal > 0 ? `; Berjamur terlewat ${ev.modelMoldMissed}/${ev.moldTotal} (firmware ${ev.firmwareMoldMissed}/${ev.moldTotal})` : ''}.</>}
      </p> : <p className="rn-note">Belum cukup variasi kelas untuk klasifikasi 3 kelas. Setiap label pengamat baru langsung tercatat pada hitungan di atas.</p>}
    </div>

    <div><button className="rn-button" data-tone="ink" type="button" disabled={status !== 'ready'} onClick={() => void train('manual')}>
      {status === 'training' ? 'Melatih…' : 'Latih ulang sekarang'}</button></div>
    <p className="rn-note">Skor uji-silang adalah jarak tiap sampel dari model yang dilatih tanpa sampel itu; ambang adalah skor tertinggi (minimal 1). Keluaran ML bersifat eksperimental dan bukan penilaian keamanan pangan.</p>
  </section>;
}
