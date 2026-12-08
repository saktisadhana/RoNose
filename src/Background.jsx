import { lazy, Suspense, useEffect, useState } from 'react';

const Threads = lazy(() => import('./Threads.jsx'));

function useDark(theme) {
  const [systemDark, setSystemDark] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return theme === 'dark' || (theme === 'system' && systemDark);
}

// Decorative threads behind the worksheet. Loaded after first paint, never behind the instrument bay
// (the bay is opaque), paused off-screen by Threads itself, and skipped entirely when motion is off.
export default function Background({ settings, motion }) {
  const dark = useDark(settings.theme);
  const [ready, setReady] = useState(false);
  // motion.css reads this, so the Pengaturan switch also stops interface motion, not just the threads.
  useEffect(() => { document.documentElement.dataset.motion = motion ? 'on' : 'off'; }, [motion]);
  useEffect(() => {
    if (!motion) return;
    const idle = window.requestIdleCallback ?? (callback => setTimeout(callback, 600));
    const cancel = window.cancelIdleCallback ?? clearTimeout;
    const id = idle(() => setReady(true));
    return () => cancel(id);
  }, [motion]);
  if (!ready || !motion) return null;
  const narrow = window.innerWidth < 640;
  return (
    <div className="backdrop" aria-hidden="true">
      <Suspense fallback={null}>
        <Threads color={dark ? '#87e4cd' : '#086b5a'} accentColor={dark ? '#2f7f70' : '#87e4cd'}
          opacity={dark ? 0.46 : 0.34} fade={0.55} amplitude={1.4} distance={0.35} speed={0.35}
          lineCount={narrow ? 36 : 64} angle={-12} brightness={1.1} />
      </Suspense>
    </div>
  );
}
