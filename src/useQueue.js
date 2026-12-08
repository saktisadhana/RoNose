import { useCallback, useEffect, useRef, useState } from 'react';

// Shared session queue (queue/current). Writes are optimistic; the snapshot confirms them.
export function useQueue(acquisition) {
  const [state, setState] = useState({ items: [], loaded: false, error: null });
  const latest = useRef([]);
  latest.current = state.items;

  useEffect(() => {
    if (!acquisition?.watchQueue) return undefined;
    return acquisition.watchQueue(
      items => setState({ items, loaded: true, error: null }),
      () => setState(current => ({ ...current, loaded: true, error: 'load' })),
    );
  }, [acquisition]);

  const save = useCallback(async change => {
    const items = typeof change === 'function' ? change(latest.current) : change;
    const previous = latest.current;
    latest.current = items;
    setState(current => ({ ...current, items, error: null }));
    try { await acquisition.saveQueue(items); }
    catch {
      latest.current = previous;
      setState(current => ({ ...current, items: previous, error: 'save' }));
    }
  }, [acquisition]);

  const markDone = useCallback(id => save(items => items.map(item => item.id === id ? { ...item, done: true } : item)), [save]);
  const next = state.items.find(item => !item.done) ?? null;

  return { ...state, next, save, markDone, enabled: Boolean(acquisition?.watchQueue) };
}
