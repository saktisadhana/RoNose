import { useCallback, useEffect, useRef, useState } from 'react';
import bundled from './dayZeroModel.json';
import { candidateKey, trainDayZero, trainingCandidates } from './dayZeroTraining.mjs';

const sameList = (a = [], b = []) => a.length === b.length && a.every((value, i) => value === b[i]);
const summary = model => ({ sampleCount: model.sampleCount, cutoff: model.cutoff, trainedAt: model.trainedAt ?? null });

// Keeps the day-0 reference in step with labelled sessions. It retrains on load and a few seconds after a label
// or validity change ('auto'), or on request ('manual'), and remembers the outcome of the last attempt.
export function useDayZeroModel(backend) {
  const [stored, setStored] = useState(null);
  const [status, setStatus] = useState(backend ? 'loading' : 'off');
  const [last, setLast] = useState(null);
  const current = useRef(null);
  const running = useRef(false);
  const queued = useRef(null);
  const timer = useRef();

  const train = useCallback(async trigger => {
    if (!backend) return;
    if (running.current) { queued.current = queued.current === 'manual' ? 'manual' : trigger; return; }
    running.current = true;
    setStatus('training');
    const at = () => new Date().toISOString();
    try {
      const [runs, notes] = await Promise.all([backend.listRuns(), backend.listNotes()]);
      const groups = trainingCandidates(runs, notes);
      const candidates = candidateKey(groups);
      const previous = current.current;
      if (trigger === 'auto' && previous && sameList(previous.candidates, candidates)) {
        setLast({ trigger, at: at(), outcome: 'unchanged', labelled: groups.length });
        return;
      }
      const result = await trainDayZero(groups, id => backend.runReadings(id));
      if (result.outcome === 'short') {
        setLast({ trigger, at: at(), outcome: 'short', samples: result.samples, labelled: result.labelled });
        return;
      }
      const model = { ...result.model, candidates, trigger, previous: summary(previous ?? bundled) };
      await backend.saveModel(model);
      current.current = { ...model, trainedAt: at() };
      setStored(current.current);
      setLast({ trigger, at: current.current.trainedAt, outcome: 'trained', samples: model.sampleCount });
    } catch (error) {
      setLast({ trigger, at: at(), outcome: 'error', message: error.message });
    } finally {
      running.current = false;
      setStatus('ready');
      const next = queued.current;
      queued.current = null;
      if (next) void train(next);
    }
  }, [backend]);

  useEffect(() => {
    if (!backend) return;
    let ignore = false;
    backend.getModel().then(model => {
      if (ignore) return;
      current.current = model;
      setStored(model);
      void train('auto');
    }).catch(() => { if (!ignore) setStatus('ready'); });
    return () => { ignore = true; clearTimeout(timer.current); };
  }, [backend, train]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void train('auto'), 2500);
  }, [train]);

  return { model: stored ?? bundled, stored, bundled, status, last, train, schedule };
}
