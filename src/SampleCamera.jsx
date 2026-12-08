import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './rn.jsx';

export default function SampleCamera({ title, sampleId, reference, backend, onClose, onUnavailable, onCapture }) {
  const dialog = useRef(null);
  const video = useRef(null);
  const titleId = useId();
  const [size, setSize] = useState(null);
  const [previous, setPrevious] = useState(null);
  const ghost = reference === undefined ? previous : reference;

  useLayoutEffect(() => {
    const modal = dialog.current;
    const preview = video.current;
    let stream;
    let cancelled = false;
    modal.showModal();
    window.addEventListener('hashchange', onClose);

    function unavailable() {
      if (cancelled) return;
      modal.close();
      onUnavailable();
    }
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment' } });
        if (cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
        stream.getVideoTracks().forEach(track => track.addEventListener('ended', unavailable, { once: true }));
        preview.srcObject = stream;
        await preview.play();
      } catch { unavailable(); }
    }
    // Strict Mode discards the first setup before asking for permission.
    queueMicrotask(() => { if (!cancelled) void start(); });
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', onClose);
      stream?.getTracks().forEach(track => {
        track.removeEventListener('ended', unavailable);
        track.stop();
      });
      preview.srcObject = null;
      if (modal.open) modal.close();
    };
  }, [onClose, onUnavailable]);

  useEffect(() => {
    if (reference !== undefined || !backend.listPhotos) return;
    let ignore = false;
    backend.listPhotos(sampleId).then(list => { if (!ignore) setPrevious(list.at(-1) ?? null); }).catch(() => {});
    return () => { ignore = true; };
  }, [backend, sampleId, reference]);

  function close() {
    dialog.current.close();
    onClose();
  }

  function readSize() {
    const { videoWidth, videoHeight } = video.current;
    if (videoWidth && videoHeight && video.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      setSize({ width: videoWidth, height: videoHeight });
    }
  }

  function capture() {
    const { videoWidth, videoHeight, readyState } = video.current;
    if (!videoWidth || !videoHeight || readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    try {
      const frame = document.createElement('canvas');
      frame.width = videoWidth;
      frame.height = videoHeight;
      frame.getContext('2d').drawImage(video.current, 0, 0);
      dialog.current.close();
      onCapture(frame);
    } catch {
      dialog.current.close();
      onUnavailable();
    }
  }

  return <dialog ref={dialog} className="rn-dialog rn-sample-camera" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close(); }}>
    <h2 id={titleId}>{title}</h2>
    <div className="rn-sample-camera-frame" style={{ '--camera-ratio': size ? size.width / size.height : 4 / 3 }}>
      <video ref={video} autoPlay playsInline muted onCanPlay={readSize} onResize={readSize} aria-label="Pratinjau kamera" />
      {size && ghost && <img className="rn-sample-camera-ghost" src={ghost.data} alt="" />}
    </div>
    {!size ? <p className="rn-note" role="status">Menunggu kamera dan izin browser…</p>
      : ghost && <p className="rn-note">Foto sebelumnya ({ghost.condition.replace('Roti ', '')}) ditumpangkan untuk membantu menyamakan posisi.</p>}
    <div className="rn-dialog-actions">
      <button className="rn-button" type="button" autoFocus onClick={close}>Tutup kamera</button>
      <button className="rn-button" data-tone="ink" type="button" disabled={!size} onClick={capture}><Icon name="kamera" size={18} />Ambil dan simpan</button>
    </div>
  </dialog>;
}
