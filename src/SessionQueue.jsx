import { useState } from 'react';
import { CardHead, Icon, Notice } from './rn.jsx';
import { usbConditions } from './sampleMeta.mjs';
import { parseIds, queueId, sinceControl } from './workbench.mjs';

const control = usbConditions[0];
const sessionClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });

export const queueTitle = item => item.condition === control ? 'Kontrol · Udara bersih'
  : `${item.sampleId ?? 'Sampel baru'} · ${item.condition.replace('Roti ', '')}`;

function Field({ label, children }) {
  return <label className="rn-field"><span>{label}</span>{children}</label>;
}

function PasteForm({ breadTypes, defaultBreadType, onAdd, onClose }) {
  const [raw, setRaw] = useState('');
  const [condition, setCondition] = useState(usbConditions[1]);
  const [breadType, setBreadType] = useState(defaultBreadType);
  const [storage, setStorage] = useState('');
  const [error, setError] = useState('');

  function submit(event) {
    event.preventDefault();
    const items = parseIds(raw, condition, breadType.trim() || null, storage === '' ? null : Number(storage));
    if (!items.length) { setError('Tidak ada ID yang dikenali. Tulis ID seperti H201, pisahkan dengan spasi, koma, atau baris baru.'); return; }
    onAdd(items);
    onClose();
  }

  return <form className="rn-queue-paste" onSubmit={submit} aria-label="Tempel daftar ID">
    <Field label="Daftar ID sampel"><textarea rows={3} value={raw} spellCheck={false} placeholder="H201 H202 H203"
      aria-invalid={Boolean(error)} aria-describedby={error ? 'queue-paste-error' : 'queue-paste-hint'} onChange={event => { setRaw(event.target.value); setError(''); }} /></Field>
    <p className="rn-note" id="queue-paste-hint">Satu baris antrean per ID. ID ganda diabaikan.</p>
    <div className="rn-queue-paste-row">
      <Field label="Kondisi"><span className="rn-select"><select value={condition} onChange={event => setCondition(event.target.value)}>
        {usbConditions.slice(1).map(label => <option key={label}>{label}</option>)}
      </select><Icon name="chevron" /></span></Field>
      <Field label="Jenis roti"><input value={breadType} maxLength={60} list="queue-bread" onChange={event => setBreadType(event.target.value)} />
        <datalist id="queue-bread">{breadTypes.map(item => <option key={item} value={item} />)}</datalist></Field>
      <Field label="Lama simpan (hari)"><input className="numeric" type="number" min="0" max="10000" step="any" value={storage} onChange={event => setStorage(event.target.value)} /></Field>
    </div>
    {error && <Notice tone="error" id="queue-paste-error" role="alert">{error}</Notice>}
    <div className="rn-queue-actions">
      <button type="submit" className="rn-button" data-tone="ink">Tambahkan ke antrean</button>
      <button type="button" className="rn-button" onClick={onClose}>Batal</button>
    </div>
  </form>;
}

export default function SessionQueue({ queue, runs, controlEvery, breadTypes, defaultBreadType, onFill, canFill, hidden }) {
  const [pasting, setPasting] = useState(false);
  const { items, next } = queue;
  const done = items.filter(item => item.done).length;
  const since = runs ? sinceControl(runs) : null;
  const needsControl = controlEvery > 0 && since && since.count >= controlEvery && next?.condition !== control;
  const full = items.length >= 60;

  const move = (index, step) => queue.save(list => {
    const copy = [...list];
    const [item] = copy.splice(index, 1);
    copy.splice(index + step, 0, item);
    return copy;
  });
  const controlItem = () => ({ id: queueId(), sampleId: null, breadType: null, storageDays: null, condition: control, trial: 1, done: false });
  const insertControl = () => queue.save(list => {
    const at = list.findIndex(item => !item.done);
    const copy = [...list];
    copy.splice(at < 0 ? copy.length : at, 0, controlItem());
    return copy;
  });

  return <section className="rn-card rn-queue" aria-labelledby="queue-title" hidden={hidden}>
    <div className="rn-section-head">
      <div className="rn-section-title">
        <CardHead icon="sampel" title="Antrean sesi" id="queue-title" />
        <p>{items.length ? `${done} dari ${items.length} selesai. Isi form dari baris berikutnya, lalu tandai selesai otomatis setelah sesi lengkap.` : 'Susun urutan sampel untuk hari ini. Antrean tersimpan di akun dan terlihat di setiap tab.'}</p>
      </div>
      {done > 0 && <button type="button" className="rn-button" onClick={() => queue.save(list => list.filter(item => !item.done))}>Hapus yang selesai</button>}
    </div>
    {queue.error === 'load' && <Notice tone="error" role="alert">Antrean gagal dimuat. Periksa koneksi lalu muat ulang halaman.</Notice>}
    {queue.error === 'save' && <Notice tone="error" role="alert">Perubahan antrean belum tersimpan. Coba lagi.</Notice>}
    {needsControl && <Notice tone="warn" role="status" action={!full && <button type="button" className="rn-button" onClick={insertControl}>Sisipkan kontrol</button>}>
      <b>Sudah {since.count} sesi sejak sesi kontrol terakhir.</b> {since.last ? `Kontrol terakhir ${sessionClock.format(new Date(since.last))} WIB.` : 'Belum ada sesi kontrol.'} Sesi udara bersih membantu melacak pergeseran acuan.
    </Notice>}
    {items.length > 0 && <ol className="rn-queue-list">
      {items.map((item, index) => {
        const state = item.done ? 'done' : item === next ? 'next' : 'todo';
        return <li key={item.id} className="rn-queue-item" data-state={state}>
          <button type="button" className="rn-queue-check" role="checkbox" aria-checked={item.done}
            aria-label={`${queueTitle(item)}, ulangan ${item.trial}: ${item.done ? 'selesai' : 'belum selesai'}`}
            onClick={() => queue.save(list => list.map(entry => entry.id === item.id ? { ...entry, done: !entry.done } : entry))}>
            {item.done && <Icon name="segar" size={22} />}
          </button>
          <div className="rn-queue-text">
            <span className="rn-queue-title"><b>{queueTitle(item)}</b>{state === 'next' && <span className="rn-queue-badge">Berikutnya</span>}</span>
            <span className="rn-queue-meta">Ulangan {item.trial}{item.breadType ? ` · ${item.breadType}` : ''}{item.storageDays != null ? ` · ${item.storageDays} hari` : ''}</span>
          </div>
          <div className="rn-queue-tools">
            {state === 'next' && onFill && <button type="button" className="rn-button" data-tone="ink" disabled={!canFill} onClick={() => onFill(item)}>Isi form</button>}
            {items.length > 1 && <>
              <button type="button" className="rn-icon-button" title="Naikkan" aria-label={`Naikkan ${queueTitle(item)}`} disabled={index === 0} onClick={() => move(index, -1)}><Icon name="chevron" size={18} className="rn-up" /></button>
              <button type="button" className="rn-icon-button" title="Turunkan" aria-label={`Turunkan ${queueTitle(item)}`} disabled={index === items.length - 1} onClick={() => move(index, 1)}><Icon name="chevron" size={18} /></button>
            </>}
            <button type="button" className="rn-icon-button" title="Hapus dari antrean" aria-label={`Hapus ${queueTitle(item)} dari antrean`} onClick={() => queue.save(list => list.filter(entry => entry.id !== item.id))}><span className="rn-queue-x" aria-hidden="true">×</span></button>
          </div>
        </li>;
      })}
    </ol>}
    {pasting ? <PasteForm breadTypes={breadTypes} defaultBreadType={defaultBreadType} onClose={() => setPasting(false)}
      onAdd={added => queue.save(list => [...list, ...added].slice(0, 60))} />
      : <div className="rn-queue-actions">
        <button type="button" className="rn-button" disabled={full} onClick={() => setPasting(true)}>Tempel daftar ID</button>
        <button type="button" className="rn-button" disabled={full} onClick={() => queue.save(list => [...list, controlItem()])}>Tambah kontrol</button>
        {full && <p className="rn-note">Antrean penuh (60 baris).</p>}
      </div>}
  </section>;
}
