import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { useMemo, useState } from 'react';
import { CardHead, Icon, PhaseChip } from './rn.jsx';
import { describeSample, formatDate, formatTime } from './readings.mjs';
import { formatStorage } from './sampleMeta.mjs';
import { compareWithReference } from './dayZeroReference.mjs';
import { predictSupervised } from './supervisedModel.mjs';
import { labels } from './workbench.mjs';
import dayZeroModel from './dayZeroModel.json';

const referenceMessages = {
  similar: 'Mirip pola hari ke-0',
  different: 'Di luar pola hari ke-0',
  waiting: 'Menunggu 60 detik sampling',
  incomplete: '60 detik awal tidak lengkap dalam rentang ini',
};

function InlineObserverLabel({ entry, note, onSave }) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!entry?.runId || !entry.sampleId || (!onSave && !note?.label)) return null;
  const current = note?.label ?? '';
  async function change(event) {
    const next = event.target.value || null;
    setSaving(true);
    setFailed(false);
    try { await onSave(entry.runId, next); }
    catch { setFailed(true); }
    finally { setSaving(false); }
  }
  return <div className="rn-day-zero rn-observer-inline">
    <div className="rn-observer-row">
      <label htmlFor="status-observer-select" className="rn-label">Label pengamat</label>
      {onSave ? <span className="rn-select rn-label-select" data-label={current || undefined}>
        <select id="status-observer-select" value={current} disabled={saving} onChange={change}>
          <option value="">Belum dinilai</option>
          {labels.map(item => <option key={item} value={item}>{item}</option>)}
        </select><Icon name="chevron" /></span>
        : <p className="rn-day-zero-result">{current}</p>}
    </div>
    {note?.invalid && <p className="rn-note">Sesi ini ditandai tidak valid dan dilewati pelatihan model.</p>}
    {failed && <p className="rn-note" role="alert">Label belum tersimpan. Periksa koneksi lalu coba lagi.</p>}
    <p className="rn-note">Disimpan terpisah untuk evaluasi dan pelatihan model. Klasifikasi firmware berasal dari alat dan tidak diubah.</p>
  </div>;
}

function DayZeroReference({ result, model, supervised, supervisedResult }) {
  if (!result && !supervisedResult) return null;
  return <section className="rn-day-zero" aria-labelledby="day-zero-heading">
    <h3 id="day-zero-heading" className="rn-label">Acuan ML eksperimental</h3>
    {result && <p className="rn-day-zero-result">{referenceMessages[result.kind]}</p>}
    {supervisedResult?.kind === 'predicted' && <p className="rn-note"><b>Model 3-kelas eksperimental: {supervisedResult.label}</b> ({supervised.runCount} sesi berlabel pada {supervised.sampleCount} sampel).</p>}
    <p className="rn-note">Acuan: {model.sampleCount} sesi roti tawar hari ke-0{model.trainedAt ? `, dilatih ${trained.format(new Date(model.trainedAt))} WIB` : ''}. Bukan deteksi jamur atau penilaian keamanan pangan.</p>
  </section>;
}

const scale = [['Segar', 'segar', 'fresh'], ['Waspada', 'waspada', 'warning'], ['Berjamur', 'berjamur', 'mold']];
const seconds = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const longDate = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
const trained = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
const rangeLabels = { '0.05': '3 menit', 1: '1 jam', 6: '6 jam', 24: '24 jam' };

export function StatusCard({ source, phase, rows, reload, model = dayZeroModel, supervised = null, notes = {}, onSaveLabel = null }) {
  const { label, note, entry } = describeSample(source, phase, rows);
  const reference = useMemo(() => source === 'device' ? compareWithReference(entry, rows, model) : null, [source, entry, rows, model]);
  const supervisedResult = useMemo(() => source === 'device' ? predictSupervised(entry, rows, supervised) : null, [source, entry, rows, supervised]);
  const observerNote = entry?.runId ? notes[entry.runId] : null;
  const known = scale.find(([name]) => name === entry?.status);
  const sourceName = source === 'demo' ? 'Data simulasi' : 'Perangkat USB';
  const stamp = entry && <time dateTime={entry.time}>{formatDate(entry.time)} · {formatTime(entry.time)} WIB</time>;
  // A plain header: the card holds the session's main reading, so it never collapses.
  const head = <CardHead icon="sampel" title="Status sampel" id="sample-heading" />;

  if (!known) {
    const icon = phase === 'error' ? 'berjamur-merah' : phase === 'loading' ? null : 'info-redup';
    return (
      <section className="rn-card rn-status rn-status-state" aria-labelledby="sample-heading" aria-busy={phase === 'loading'}>
        {head}
        <div className="rn-status-body">
          <p className="rn-status-label" data-tone={phase === 'error' ? 'danger' : undefined}>
            {icon ? <Icon name={icon} /> : <span className="rn-status-dot" aria-hidden="true" />}{label}
          </p>
          <p className="rn-note">{source === 'device' && phase === 'ready' && !entry ? 'Rekaman akan muncul setelah sesi pengukuran dimulai.' : note}</p>
          {phase === 'error' && <button type="button" className="rn-button" onClick={reload}><Icon name="muat-ulang" size={18} />Coba lagi</button>}
          <dl className="rn-meta"><div><dt>Rekaman terakhir</dt><dd>{stamp ?? 'Belum tersedia'}</dd></div></dl>
          {source === 'device' && <InlineObserverLabel entry={entry} note={observerNote} onSave={onSaveLabel} />}
          <DayZeroReference result={reference} model={model} supervised={supervised} supervisedResult={supervisedResult} />
        </div>
      </section>
    );
  }

  return (
    <section className="rn-card rn-status" aria-labelledby="sample-heading">
      {head}
      <div className="rn-status-body">
        <div className="rn-status-main">
          <ol className="rn-scale" aria-label="Skala klasifikasi">
            {scale.map(([name, icon, tone]) => {
              const active = name === entry.status;
              return <li key={name} data-tone={tone} aria-current={active ? 'true' : undefined}>
                <span className="rn-capsule"><Icon name={`${icon}-lg`} size={24} /></span><span className="rn-micro">{name}</span>
              </li>;
            })}
          </ol>
          <div className="rn-status-summary">
            <p className="rn-label">{source === 'device' ? 'Klasifikasi firmware' : 'Klasifikasi terakhir'}</p>
            <p className="rn-status-value" key={label}>{label}</p>
            <dl className="rn-facts">
              <div className="rn-fact-source"><dt>Sumber</dt><dd>{sourceName}</dd></div>
              <div><dt>Rekaman terakhir</dt><dd>{stamp}</dd></div>
              <div><dt>ID perangkat</dt><dd>{entry.device ?? '–'}</dd></div>
              {source === 'device' && entry.condition && <>
                <div><dt>ID sampel</dt><dd>{entry.sampleId ?? '–'}</dd></div>
                <div><dt>Kondisi</dt><dd>{entry.condition} · Ulangan {entry.trial}</dd></div>
                <div><dt>Lama penyimpanan</dt><dd>{formatStorage(entry.storageDays)}</dd></div>
              </>}
            </dl>
          </div>
        </div>
        {source === 'device' && <InlineObserverLabel entry={entry} note={observerNote} onSave={onSaveLabel} />}
        <DayZeroReference result={reference} model={model} supervised={supervised} supervisedResult={supervisedResult} />
        <p className="rn-note">{note}</p>
        {entry.phase && <p className="rn-note">{entry.phase === 'PURGE' ? 'Purge' : 'Sampling'} · Sesi {entry.session} · {entry.condition} · Ulangan {entry.trial}</p>}
      </div>
    </section>
  );
}

export function CursorCard({ points, index, onSelect }) {
  const [focused, setFocused] = useState(false);
  const cursor = points?.[index];
  const count = points?.length ?? 0;
  const value = cursor && `${formatDate(cursor.time)} ${seconds.format(cursor.time)} WIB`;
  return (
    <section className="rn-card rn-cursor" aria-labelledby="cursor-heading">
      <div className="rn-cursor-head">
        <span className="rn-card-head-id"><span className="rn-icon-tile"><Icon name="grafik" /></span><h2 id="cursor-heading" className="rn-card-title">Kursor bersama</h2></span>
        <span className="rn-chip-data numeric">{count ? `Titik ${index + 1}/${count}` : 'Belum ada titik'}</span>
      </div>
      <div className="rn-cursor-time">
        <p className="rn-clock numeric">{cursor ? <time dateTime={new Date(cursor.time).toISOString()}>{seconds.format(cursor.time)}</time> : '--:--:--'}</p>
        <p className="rn-cursor-date">{cursor ? `WIB · ${longDate.format(cursor.time)}` : 'Kursor aktif setelah ada rekaman'}</p>
      </div>
      <div className="rn-slider">
        <label htmlFor="sample-cursor" className="visually-hidden">Titik sampel</label>
        <input id="sample-cursor" type="range" min="0" max={Math.max(count - 1, 0)} value={count ? index : 0} disabled={count < 2}
          style={{ '--progress': `${count > 1 ? index / (count - 1) * 100 : 100}%` }}
          aria-valuetext={value} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onChange={event => onSelect(Number(event.target.value))} />
        <p className="visually-hidden" aria-live={focused ? 'polite' : 'off'} aria-atomic="true">{value}</p>
        <div className="rn-slider-ends">
          <span className="numeric">{count ? formatTime(points[0].time) : '–'}</span>
          <span className="rn-slider-hint">Geser untuk memindahkan semua kanal</span>
          <span className="numeric">{count ? formatTime(points.at(-1).time) : '–'}</span>
        </div>
      </div>
    </section>
  );
}

const phaseOrder = { PEMANASAN: 0, KALIBRASI: 0, SIAP: 1, SAMPLING: 2, PURGE: 3 };
const segments = ['Kalibrasi', 'Siap', 'Sampling', 'Purge'];

export function PhaseCard({ device }) {
  const { row, sampling, purge, warmup } = device;
  const current = phaseOrder[device.phase] ?? -1;
  const limit = row?.phase === 'SAMPLING' ? sampling : row?.phase === 'PURGE' ? purge : null;
  const share = row?.elapsed == null ? (current === 1 ? 1 : .5) : limit ? Math.min(row.elapsed / limit, 1) : .5;
  const expected = sampling && purge ? sampling + purge : null;
  return (
    <section className="rn-card rn-phase" aria-labelledby="phase-heading">
      <div className="rn-phase-head">
        <span className="rn-card-head-id"><span className="rn-icon-tile"><Icon name="usb" /></span><h2 id="phase-heading" className="rn-card-title">Fase alat</h2></span>
        <PhaseChip phase={device.phase} link={device.link} label={device.label} blynk={device.blynk} />
      </div>
      <div className="rn-phase-time">
        {row ? <p className="rn-phase-count"><b className="numeric">{row.elapsed ?? '–'}</b><span className="numeric">{limit ? `/${limit} ` : ''}detik {row.phase === 'PURGE' ? 'purge' : 'sampling'}</span></p>
          : warmup != null ? <p className="rn-phase-count"><b className="numeric">{warmup}</b><span>detik pemanasan tersisa</span></p>
            : <p className="rn-phase-count"><b>{device.label}</b></p>}
        <p className="rn-note">{row?.phase === 'SAMPLING' ? purge ? `Purge ${purge} detik setelah sampling selesai.` : 'Purge berhenti saat sensor pulih.' : device.instruction}</p>
      </div>
      <div className="rn-phase-steps">
        <ol aria-label="Urutan fase">
          {segments.map((name, i) => <li key={name} data-state={i < current ? 'done' : i === current ? 'now' : undefined} aria-current={i === current ? 'step' : undefined}
            style={i === current ? { '--share': `${share * 100}%` } : undefined}><span aria-hidden="true" /><span>{i === 0 && device.phase === 'PEMANASAN' ? 'Pemanasan' : name}</span></li>)}
        </ol>
      </div>
      <dl className="rn-phase-confirm">
        <div><dt>Tersimpan di server</dt><dd className="numeric">{device.saved ?? '–'}{device.saved != null && expected ? `/${expected}` : ''}</dd></div>
        {device.waiting > 0 && <div><dt>Menunggu internet</dt><dd className="numeric">{device.waiting}</dd></div>}
        {(!device.waiting || device.lost > 0) && <div><dt>Belum dikonfirmasi</dt><dd className="numeric">{device.lost}</dd></div>}
      </dl>
    </section>
  );
}

const deviceRows = device => [
  ['usb', 'USB', device.link === 'open' ? 'Tersambung' : device.link === 'opening' ? 'Membuka port…' : 'Terputus'],
  ['info', 'Firmware', device.blynk ? 'CSV Blynk' : device.version ? `RoNose USB V${device.version}` : '–'],
  ...(device.baseline ? [['kalibrasi', 'Baseline', device.baseline]] : []),
  ...(device.pump ? [['pompa', 'Pompa (relay)', device.pump]] : []),
  ...(device.wifi ? [['wifi', 'Wi-Fi alat', device.wifi]] : []),
];

export function SourceCard({ source, onSource, count, hours, cloud, device }) {
  const connected = source === 'device' && device && device.link !== 'closed';
  const note = source === 'demo' ? 'Data dari generator demo. Pilih Perangkat untuk merekam dari RoNose USB.'
    : connected && device.locked ? 'Putuskan USB terkunci sampai alat kembali Siap.'
      : cloud ? 'Rekaman RoNose USB yang tersimpan di akun ini.' : 'Rekaman RoNose USB di server lokal.';
  return (
    <section className="rn-card rn-source" aria-labelledby="source-heading">
      <div className="rn-card-head-id"><span className="rn-icon-tile" data-tone="scope"><Icon name="logo-gelap" /></span><h2 id="source-heading" className="rn-card-title">Sumber data</h2></div>
      <ToggleGroup.Root type="single" className="rn-source-choice" aria-label="Sumber data" value={source} onValueChange={next => next && onSource(next)}>
        <ToggleGroup.Item className="rn-source-option" value="demo">Simulasi</ToggleGroup.Item>
        <ToggleGroup.Item className="rn-source-option" value="device">Perangkat</ToggleGroup.Item>
      </ToggleGroup.Root>
      {connected ? <div className="rn-source-summary">
        <dl className="rn-device-rows">{deviceRows(device).map(([icon, name, value]) => <div key={name}><dt><Icon name={icon} size={18} />{name}</dt><dd>{value}</dd></div>)}</dl>
        <p className="rn-note">{note}</p>
      </div> : <div className="rn-source-summary">
        <p><b className="numeric">{count ?? '–'}</b><span className="numeric">rekaman / {rangeLabels[hours] ?? `${hours} jam`}</span></p>
        <p className="rn-note">{note}</p>
      </div>}
    </section>
  );
}
