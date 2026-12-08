import { useEffect, useState } from 'react';

/* global __RELEASE__ */
export const release = __RELEASE__;
const stamp = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
const built = iso => `${stamp.format(new Date(iso))} WIB`;

// Polls the deployed version.json so an open tab knows when Hosting has a newer build than the one it is running.
function useLatest() {
  const [latest, setLatest] = useState(null);
  useEffect(() => {
    if (import.meta.env.DEV) return undefined;
    const check = () => fetch('/version.json', { cache: 'no-store' }).then(res => res.ok ? res.json() : null)
      .then(next => next?.builtAt && setLatest(next)).catch(() => {});
    const onVisible = () => document.visibilityState === 'visible' && check();
    check();
    const timer = setInterval(check, 5 * 60_000);
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, []);
  return latest;
}

export function Release() {
  const latest = useLatest();
  const outdated = latest && latest.builtAt !== release.builtAt;
  const state = import.meta.env.DEV ? 'Mode pengembangan' : !latest ? 'Memeriksa versi…' : outdated ? 'Ada versi lebih baru' : 'Versi terbaru';
  return <>
    <section className="rn-release" aria-label="Versi situs" data-outdated={outdated || undefined}>
      <strong className="rn-release-name">v{release.version} · {release.name}</strong>
      <span className="rn-data">Build {built(release.builtAt)} · {release.commit}</span>
      <span className="rn-release-state" role="status">{state}</span>
    </section>
    {outdated && <div className="rn-update" role="alert">
      <p><b>Versi baru tersedia:</b> v{latest.version} · {latest.name} ({built(latest.builtAt)}).</p>
      <button type="button" className="rn-button" data-tone="ink" onClick={() => location.reload()}>Muat ulang</button>
    </div>}
  </>;
}
