import { useEffect, useState } from 'react';
import { demoBaseline, demoRows } from '../db/demo.mjs';
import { readingWindow } from './dataFormat.mjs';

export function useReadings(source, hours, cloud) {
  const [request, setRequest] = useState(0);
  const [response, setResponse] = useState(null);
  const query = new URLSearchParams({ source, hours }).toString();
  const key = `${query}:${request}`;

  useEffect(() => {
    if (cloud) {
      if (source === 'demo') {
        setResponse({ key, phase:'ready', data: readingWindow(source, hours, demoRows(), demoBaseline) });
        return;
      }
      return cloud.watch(hours, data => setResponse({ key, phase:'ready', data }), () => {
        setResponse(previous => previous?.key === key && previous.data
          ? { ...previous, refreshFailed:true }
          : { key, phase:'error', data:null });
      });
    }
    const controller = new AbortController();
    let timer;
    let previous;
    async function load() {
      try {
        const reply = await fetch(`/api/readings?${query}`, { signal: controller.signal });
        if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
        const data = await reply.json();
        if (!controller.signal.aborted) {
          if (previous?.end !== data.end || previous?.rows.length !== data.rows.length) previous = data;
          setResponse(state => state?.key === key && state.data === previous && !state.refreshFailed ? state : { key, phase: 'ready', data: previous });
        }
      } catch {
        if (!controller.signal.aborted) setResponse(previous ? { key, phase: 'ready', data: previous, refreshFailed: true } : { key, phase: 'error', data: null });
      } finally {
        if (source === 'device' && !controller.signal.aborted) timer = setTimeout(load, 2_000);
      }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [cloud, hours, key, query, source]);

  return {
    phase: response?.key === key ? response.phase : 'loading',
    data: response?.key === key ? response.data : null,
    refreshFailed: response?.key === key && response.refreshFailed,
    exportUrl: `/api/export.csv?${query}`,
    reload: () => setRequest(previous => previous + 1),
  };
}
