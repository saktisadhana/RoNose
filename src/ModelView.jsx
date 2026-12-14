import { useEffect, useState } from 'react';
import { CardHead, Icon, Notice } from './rn.jsx';
import { minSamples } from './dayZeroTraining.mjs';
import { classOrder, minSamplesPerClass } from './supervisedModel.mjs';
import { labelOptions } from './workbench.mjs';

const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const stamp = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
const when = iso => iso ? `${stamp.format(new Date(iso))} WIB` : '';
const toneOf = Object.fromEntries(labelOptions.map(([name, tone]) => [name, tone]));
// Below this many loaves an agreement count swings with every new loaf, so it is not an accuracy.
export const minLoavesForTrust = 20;

export function modelState({ status, pending, supervised, activeSupervised }) {
  if (status === 'loading') return { tone: 'quiet', text: 'Memeriksa model…' };
  if (status === 'training') return { tone: 'busy', text: 'Melatih…' };
  if (pending) return { tone: 'busy', text: 'Label berubah · melatih sebentar lagi' };
  if (supervised) return { tone: 'ok', text: 'Model aktif' };
  return activeSupervised ? { tone: 'ok', text: 'Model bawaan aktif' } : { tone: 'quiet', text: 'Model belum aktif' };
}

function Step({ n, title, state, children }) {
  return <li className="rn-pipe-step" data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
    <span className="rn-pipe-node" aria-hidden="true">{state === 'done' ? <Icon name="segar" size={18} /> : n}</span>
    <div className="rn-pipe-body"><h3>{title}</h3>{children}</div>
  </li>;
}

function LastRun({ last }) {
  if (!last) return null;
  const by = last.trigger === 'manual' ? 'manual' : 'otomatis';
  if (last.outcome === 'error') return <Notice tone="error" role="alert">
    Pelatihan {by} gagal {when(last.at)}. Periksa koneksi lalu tekan Latih ulang.
    <details className="rn-model-error"><summary>Detail teknis</summary><code>{last.message}</code></details>
  </Notice>;
  const text = { trained: 'Model diperbarui', unchanged: 'Tidak ada data baru, model tetap', short: 'Data belum cukup, model belum dilatih' }[last.outcome];
  return <p className="rn-note" role="status">Terakhir: {text} · {by} · {when(last.at)}</p>;
}

// The ML workflow on one page: what a label has to pass to be learned, how far each label is, and what the models know.
export default function ModelView({ dayZero }) {
  const { stored, bundled, supervised, bundledSupervised, progress, coverage, status, last, train, runs, notes } = dayZero;
  const counts = progress?.counts ?? {};
  const labelled = runs.filter(run => run.sampleId && notes[run.id]?.label && !notes[run.id].invalid).length;
  const eligible = classOrder.reduce((sum, name) => sum + (counts[name]?.runs ?? 0), 0);
  const ready = name => coverage?.[name]?.samples ?? 0;
  const readyClasses = classOrder.filter(name => ready(name) >= minSamplesPerClass).length;
  const state = modelState(dayZero);
  const steps = [labelled > 0, eligible > 0, readyClasses >= 2, Boolean(supervised)];
  const at = steps.indexOf(false);
  const stepState = i => steps[i] ? 'done' : i === at ? 'now' : 'todo';
  const ev = supervised?.eval;
  const missing = classOrder.filter(name => !supervised?.classes.includes(name));
  const dz = stored ?? bundled;
  const timeOf = Object.fromEntries(runs.map(run => [run.id, run.time]));
  const top = Math.max(dz.cutoff * 1.5, ...(stored?.runs ?? []).map(run => run.score));

  return <div className="rn-model-view">
    <section className="rn-card rn-model-status" aria-labelledby="model-pipe-title">
      <div className="rn-card-row">
        <CardHead icon="grafik" id="model-pipe-title" title="Alur pelatihan" />
        <span className="rn-model-chip" data-tone={state.tone} role="status"><span aria-hidden="true" />{state.text}</span>
        <button className="rn-button" data-tone="ink" type="button" disabled={status !== 'ready'} onClick={() => void train('manual')}>
          <Icon name="muat-ulang" size={18} />{status === 'training' ? 'Melatih…' : 'Latih ulang sekarang'}</button>
      </div>
      <p className="rn-model-lede">Model belajar dari <b>label pengamat</b> di tab Sesi. Pelatihan berjalan sendiri beberapa detik setelah label berubah; tombol di atas hanya untuk memaksa ulang.</p>
      <ol className="rn-pipe" style={{ '--done': steps.filter(Boolean).length }}>
        <Step n={1} title="Beri label" state={stepState(0)}>
          <p><b className="numeric">{labelled}</b> sesi berlabel</p>
          <p className="rn-note">Pilih Segar, Waspada, atau Berjamur di tab Sesi atau kartu Status.</p>
        </Step>
        <Step n={2} title="Sesi layak" state={stepState(1)}>
          <p><b className="numeric">{eligible}</b> dari {labelled} layak</p>
          <p className="rn-note">Roti tawar, mode Dataset, sampling 60 detik, tidak ditandai tidak valid. Dipakai setelah rotinya cukup di langkah 3.</p>
        </Step>
        <Step n={3} title={`${minSamplesPerClass} roti per label`} state={stepState(2)}>
          <ul className="rn-pipe-bars">
            {classOrder.map(name => {
              const value = ready(name);
              return <li key={name} data-tone={toneOf[name]}>
                <span>{name}</span>
                <span className="rn-pipe-bar" aria-hidden="true"><i style={{ '--fill': Math.min(value / minSamplesPerClass, 1) }} /></span>
                <span className="numeric">{value >= minSamplesPerClass ? `${value} ✓` : `${value}/${minSamplesPerClass}`}</span>
              </li>;
            })}
          </ul>
          <p className="rn-note">Butuh minimal 2 label yang masing-masing punya {minSamplesPerClass} roti berbeda.</p>
        </Step>
        <Step n={4} title="Model aktif" state={stepState(3)}>
          <p>{supervised ? <>Mengenal <b>{supervised.classes.join(', ')}</b></> : bundledSupervised ? <>Bawaan: <b>{bundledSupervised.classes.join(', ')}</b></> : 'Belum'}</p>
          <p className="rn-note">{supervised ? 'Tebakan muncul di kartu Status sampel dan kolom Tebakan ML di tab Sesi.' : 'Model bawaan menebak sementara. Model akun ini aktif otomatis setelah langkah 3 terpenuhi.'}</p>
        </Step>
      </ol>
      <LastRun last={last} />
    </section>

    <div className="rn-model-grid">
      <section className="rn-card rn-model-card" aria-labelledby="sup-title">
        <CardHead icon="sampel" id="sup-title" title="Penebak label" />
        <p className="rn-model-q">Menjawab: <b>label apa yang akan diberikan pengamat untuk sesi ini?</b></p>
        {!supervised && bundledSupervised && <>
          <dl className="rn-model-facts">
            <div><dt>Model bawaan</dt><dd>Dari workbook lab: <span className="numeric">{bundledSupervised.coverage.Segar.samples}</span> roti Segar, <span className="numeric">{bundledSupervised.coverage.Berjamur.samples}</span> roti Berjamur</dd></div>
            <div><dt>Mengenal</dt><dd>{bundledSupervised.classes.join(', ')}</dd></div>
          </dl>
          <Notice tone="warn">Eksperimental. Berjamur hanya diajarkan dari satu roti (J4) dan tidak ada contoh Waspada, jadi roti itu tidak bisa disembunyikan untuk menguji. Pada lima sesi J4 sendiri, model menebak Berjamur untuk {bundledSupervised.check.moldCaught} sesi, jadi tebakan Segar belum berarti aman. Model ini diganti model akun ini setelah label pengamat cukup ({minSamplesPerClass} roti per label).</Notice>
        </>}
        {supervised ? <>
          <dl className="rn-model-facts">
            <div><dt>Dilatih dari</dt><dd><span className="numeric">{supervised.runCount}</span> sesi · <span className="numeric">{supervised.sampleCount}</span> roti</dd></div>
            <div><dt>Diperbarui</dt><dd>{when(supervised.trainedAt) || 'Baru saja'}</dd></div>
          </dl>
          {missing.length > 0 && <p className="rn-note">Belum mengenal <b>{missing.join(', ')}</b>: perlu {minSamplesPerClass} roti berlabel itu.</p>}
          {ev && <div className="rn-agree">
            <p className="rn-agree-big"><b className="numeric">{ev.modelCorrect}</b><span className="numeric">/{ev.total}</span></p>
            <p>sesi cocok dengan label pengamat saat roti itu disembunyikan dari pelatihan. Klasifikasi firmware: <span className="numeric">{ev.firmwareCorrect}/{ev.total}</span>.</p>
          </div>}
          {supervised.sampleCount < minLoavesForTrust && <Notice tone="warn">Data masih sedikit ({supervised.sampleCount} roti). Angka cocok bisa berubah besar setiap roti baru, jadi belum bisa disebut akurasi. Kumpulkan minimal {minLoavesForTrust} roti.</Notice>}
        </> : !bundledSupervised && <p className="rn-note">Belum aktif. Ikuti langkah 3 di atas.</p>}
      </section>

      <section className="rn-card rn-model-card" aria-labelledby="dz-title">
        <CardHead icon="sampel" id="dz-title" title="Pemeriksa kemiripan hari ke-0" />
        <p className="rn-model-q">Menjawab: <b>apakah pola sesi ini mirip roti tawar segar hari ke-0?</b></p>
        <dl className="rn-model-facts">
          <div><dt>Acuan</dt><dd>{stored ? <><span className="numeric">{dz.sampleCount}</span> roti hari ke-0 berlabel Segar</> : 'Bawaan (arsip K1–K5)'}</dd></div>
          <div><dt>Diperbarui</dt><dd>{stored ? when(stored.trainedAt) || 'Baru saja' : `Perlu ${minSamples} roti hari ke-0`}</dd></div>
        </dl>
        {stored?.runs && <figure className="rn-dz-plot">
          <figcaption>Jarak tiap roti dari acuan (diuji tanpa roti itu). Titik di kiri garis <b>Batas mirip</b> berarti mirip.</figcaption>
          <ul style={{ '--cut': dz.cutoff / top }}>
            {stored.runs.map(run => <li key={run.runId}>
              <span className="rn-data">{run.sampleId}</span>
              <span className="rn-note">{timeOf[run.runId] ? when(timeOf[run.runId]) : ''}</span>
              <span className="rn-dz-track" aria-hidden="true"><i style={{ '--x': Math.min(run.score / top, 1) }} /></span>
              <span className="numeric">{number.format(run.score)}</span>
            </li>)}
          </ul>
          <p className="rn-note">Batas mirip: <span className="numeric">{number.format(dz.cutoff)}</span>. Roti hari ke-3 atau lebih yang berada di luar batas itu wajar.</p>
        </figure>}
      </section>
    </div>
    <p className="rn-note rn-model-foot">Kedua model eksperimental dan dilatih ulang dari data akun ini. Bukan deteksi jamur atau penilaian keamanan pangan.</p>
  </div>;
}

// Floating cue on other tabs: a label change is being learned, then what came of it.
export function ModelPill({ dayZero, onOpen }) {
  const { status, pending, last } = dayZero;
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (!last || last.trigger !== 'auto' || last.outcome === 'unchanged') return;
    setShown(last.at);
    const timer = setTimeout(() => setShown(null), 6000);
    return () => clearTimeout(timer);
  }, [last]);
  const busy = pending || status === 'training';
  if (!busy && shown !== last?.at) return null;
  const text = busy ? modelState(dayZero).text
    : { trained: 'Model diperbarui', short: 'Data belum cukup untuk melatih', error: 'Pelatihan gagal' }[last.outcome];
  return <button type="button" className="rn-model-pill" data-busy={busy || undefined} data-tone={last?.outcome === 'error' && !busy ? 'error' : undefined} onClick={onOpen}>
    <span aria-hidden="true" /><span role="status">{text}</span><b>Lihat Model</b>
  </button>;
}
