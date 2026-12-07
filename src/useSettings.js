import { useCallback, useEffect, useState } from 'react';
import { cleanSettings, defaultSettings, localSettings } from './settings.mjs';

// Cloud accounts keep settings in Firestore (users/{uid}/settings/app); local mode keeps them in this browser.
export function useSettings(cloud) {
  const [settings, setSettings] = useState(() => localSettings.load());
  const [status, setStatus] = useState(cloud ? 'loading' : 'ready');

  useEffect(() => {
    if (!cloud) return;
    let ignore = false;
    cloud.getSettings().then(remote => {
      if (ignore) return;
      if (remote) { setSettings(remote); localSettings.save(remote); }
      setStatus('ready');
    }).catch(() => { if (!ignore) setStatus('offline'); });
    return () => { ignore = true; };
  }, [cloud]);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'system') root.removeAttribute('data-theme');
    else root.dataset.theme = settings.theme;
  }, [settings.theme]);

  const save = useCallback(async next => {
    const clean = cleanSettings(next);
    setSettings(clean);
    await localSettings.save(clean);
    if (!cloud) return 'local';
    setStatus('saving');
    try { await cloud.saveSettings(clean); setStatus('ready'); return 'cloud'; }
    catch (error) { setStatus('offline'); throw error; }
  }, [cloud]);

  return { settings, save, status, reset: () => save(defaultSettings) };
}

// Motion is off when the OS asks for it or when the user turns it off in Pengaturan.
export function useMotion(setting) {
  const [reduced, setReduced] = useState(() => typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return setting !== 'off' && !reduced;
}
