import { useEffect, useRef } from 'react';
import { queueTitle } from './SessionQueue.jsx';

const prompts = {
  PEMANASAN: ['Kosongkan ruang uji', 'alat sedang pemanasan'],
  KALIBRASI: ['Jangan buka ruang uji', 'acuan udara bersih diukur'],
  SIAP: ['Masukkan sampel', 'lalu mulai sesi'],
  SAMPLING: ['Biarkan sampel', 'di ruang uji'],
  PURGE: ['Keluarkan sampel', 'dan buka ruang uji'],
  TAHAN: ['Sampling selesai', 'keluarkan sampel, lalu mulai purge'],
  GALAT_ADC: ['Periksa sensor', 'ADS1115 tidak terdeteksi'],
};
const clock = seconds => seconds == null ? '–:––' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// Full-screen view for the person at the bench: one instruction, readable from a distance.
export default function OperatorMode({ device, next, sound, canStart, onStart, onPurge, canPurge, pending, formReady, onClose }) {
  const exit = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  const dialog = useRef(null);
  const phase = device?.phase;
  const [title, detail] = device?.link !== 'open' ? ['USB terputus', 'sambungkan ulang alat'] : prompts[phase] ?? ['Menunggu alat', 'firmware belum mengirim status'];
  const row = device?.row;
  const sampling = row?.phase === 'SAMPLING';
  const share = sampling && device.sampling ? Math.min(1, row.elapsed / device.sampling) : row?.phase === 'PURGE' ? 1 : 0;

  useEffect(() => {
    exit.current?.focus();
    function key(event) {
      if (event.key === 'Escape') { event.preventDefault(); close.current(); }
      if (event.key === 'Tab') {
        const items = [...dialog.current.querySelectorAll('button:not([disabled])')];
        const first = items[0];
        const last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }
    document.addEventListener('keydown', key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = overflow; };
  }, []);

  return <div className="rn-operator" role="dialog" aria-modal="true" aria-labelledby="operator-title" ref={dialog} data-phase={phase ?? 'none'}>
    <div className="rn-operator-top">
      <p><span className="rn-operator-dot" aria-hidden="true" />RoNose · Mode operator</p>
      <span>{sound ? 'Bunyi menyala' : 'Bunyi mati'}</span>
      <button type="button" ref={exit} className="rn-operator-exit" onClick={onClose}>Keluar <kbd>Esc</kbd></button>
    </div>
    <div className="rn-operator-main" aria-live="polite">
      <span className="rn-operator-phase">{device?.label ?? 'Terputus'}</span>
      <h2 id="operator-title">{title}</h2>
      <p className="rn-operator-detail">{detail}</p>
      {phase === 'TAHAN' && <div className="rn-operator-start">
        <button type="button" className="rn-button" data-tone="signal" aria-disabled={!canPurge || pending === 'purge'} onClick={() => canPurge && pending !== 'purge' && onPurge()}>
          {pending === 'purge' ? 'Memulai purge…' : 'Mulai purge'}
        </button>
      </div>}
      {phase === 'SIAP' && <div className="rn-operator-start">
        <button type="button" className="rn-button" data-tone="signal" aria-disabled={!canStart || !formReady || Boolean(pending)} onClick={() => canStart && formReady && !pending && onStart()}>
          {pending === 'reserve' ? 'Menyiapkan sesi…' : pending === 'start' ? 'Memulai…' : 'Mulai sesi'}
        </button>
        {!formReady && <p>Isi form Kontrol akuisisi dulu, lalu kembali ke mode operator.</p>}
      </div>}
    </div>
    <div className="rn-operator-clock">
      <b className="numeric">{clock(row?.elapsed ?? null)}</b>
      <div>
        <span className="rn-operator-bar" style={{ '--share': share }} aria-hidden="true"><i /></span>
        <p><span>{sampling ? `Sampling ${row.elapsed}${device.sampling ? `/${device.sampling}` : ''}` : row?.phase === 'PURGE' ? 'Sampling selesai' : 'Belum ada sesi berjalan'}</span>
          {row?.phase === 'PURGE' && <span>Purge · detik {row.elapsed ?? '–'}{device.purge ? `/${device.purge}` : ' · berhenti saat sensor pulih'}</span>}</p>
      </div>
    </div>
    <dl className="rn-operator-cards">
      <div><dt>Sampel</dt><dd>{device?.sample ?? '–'}</dd></div>
      <div><dt>Tersimpan</dt><dd className="numeric">{device?.saved ?? '–'}</dd><p>{device?.lost ? `${device.lost} belum dikonfirmasi` : 'dikonfirmasi server'}</p></div>
      <div><dt>Berikutnya</dt><dd>{next ? next.sampleId ?? (next.condition.startsWith('Udara') ? 'Kontrol' : 'Baru') : '–'}</dd>{next && <p>{queueTitle(next)} · Ulangan {next.trial}</p>}</div>
    </dl>
  </div>;
}
