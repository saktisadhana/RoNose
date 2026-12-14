import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import bundled from './dayZeroModel.json';
import bundledSupervised from './supervisedBundled.json';
import { candidateKey, trainDayZero, trainingCandidates } from './dayZeroTraining.mjs';
import { supervisedCandidateKey, supervisedCandidates, supervisedProgress, trainSupervised } from './supervisedModel.mjs';

const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => value === b[i]);
const summary = model => ({ sampleCount: model.sampleCount, cutoff: model.cutoff, trainedAt: model.trainedAt ?? null });
const supervisedSummary = model => model ? ({ sampleCount: model.sampleCount, runCount: model.runCount, trainedAt: model.trainedAt ?? null }) : null;

// Keeps the day-0 reference and 3-class supervised model in step with labelled sessions.
export function useDayZeroModel(backend) {
  const [stored, setStored] = useState(null);
  const [supervised, setSupervised] = useState(null);
  const [notesByRun, setNotesByRun] = useState({});
  const [knownRuns, setKnownRuns] = useState([]);
  const [coverage, setCoverage] = useState(null);
  const [status, setStatus] = useState(backend ? 'loading' : 'off');
  const [last, setLast] = useState(null);
  // True between a label change and the delayed auto retrain it schedules.
  const [pending, setPending] = useState(false);
  const current = useRef(null);
  const currentSup = useRef(null);
  const running = useRef(false);
  const queued = useRef(null);
  // Candidate keys that were last found too few, so repeated auto checks skip re-reading their readings.
  const short = useRef({ dayZero: null, supervised: null });
  const timer = useRef();

  const train = useCallback(async trigger => {
    if (!backend) return;
    setPending(false);
    if (running.current) { queued.current = queued.current === 'manual' ? 'manual' : trigger; return; }
    running.current = true;
    setStatus('training');
    const at = () => new Date().toISOString();
    try {
      const [runs, notes] = await Promise.all([backend.listRuns(), backend.listNotes()]);
      setKnownRuns(runs);
      setNotesByRun(notes);
      const cache = new Map();
      // Each run's features are extracted once and kept on the run, so retraining reads no frames.
      const load = (id, run) => {
        if (!cache.has(id)) cache.set(id, backend.runFeatures ? backend.runFeatures(run) : backend.runReadings(id));
        return cache.get(id);
      };

      const groups = trainingCandidates(runs, notes);
      const candidates = candidateKey(groups);
      const previous = current.current;
      if (trigger === 'auto' && previous && sameList(previous.candidates, candidates)) {
        setLast({ trigger, at: at(), outcome: 'unchanged', labelled: groups.length });
      } else if (trigger === 'auto' && !previous && sameList(short.current.dayZero?.candidates, candidates)) {
        setLast({ ...short.current.dayZero.last, trigger, at: at() });
      } else {
        const result = await trainDayZero(groups, load);
        if (result.outcome === 'short') {
          const outcome = { trigger, at: at(), outcome: 'short', samples: result.samples, labelled: result.labelled };
          if (previous) {
            await backend.clearModel();
            current.current = null;
            setStored(null);
          }
          short.current.dayZero = { candidates, last: outcome };
          setLast(outcome);
        } else {
          const model = { ...result.model, candidates, trigger, previous: summary(previous ?? bundled) };
          await backend.saveModel(model);
          current.current = { ...model, trainedAt: at() };
          setStored(current.current);
          setLast({ trigger, at: current.current.trainedAt, outcome: 'trained', samples: model.sampleCount });
        }
      }

      if (backend.saveSupervisedModel) {
        const supGroups = supervisedCandidates(runs, notes);
        const supCandidates = supervisedCandidateKey(supGroups);
        const prevSup = currentSup.current;
        const unchanged = trigger === 'auto' && (prevSup ? sameList(prevSup.candidates, supCandidates)
          : sameList(short.current.supervised, supCandidates));
        if (!unchanged) {
          const supResult = await trainSupervised(supGroups, notes, load);
          if (supResult.outcome === 'trained') {
            const supModel = { ...supResult.model, candidates: supCandidates, trigger, previous: supervisedSummary(prevSup) };
            await backend.saveSupervisedModel(supModel);
            currentSup.current = { ...supModel, trainedAt: at() };
            setSupervised(currentSup.current);
          } else {
            if (prevSup) {
              await backend.clearSupervisedModel();
              currentSup.current = null;
              setSupervised(null);
            }
            short.current.supervised = supCandidates;
          }
          setCoverage(supResult.coverage ?? supResult.model?.eval?.coverage ?? null);
        }
      }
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
    Promise.all([
      backend.getModel(),
      backend.getSupervisedModel ? backend.getSupervisedModel().catch(() => null) : null,
    ]).then(([model, supModel]) => {
      if (ignore) return;
      current.current = model;
      currentSup.current = supModel;
      setStored(model);
      setSupervised(supModel);
      setCoverage(supModel?.eval?.coverage ?? null);
      void train('auto');
    }).catch(() => { if (!ignore) setStatus('ready'); });
    return () => { ignore = true; clearTimeout(timer.current); };
  }, [backend, train]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    setPending(true);
    timer.current = setTimeout(() => void train('auto'), 2500);
  }, [train]);

  const rememberNote = useCallback((runId, note) => {
    setNotesByRun(prev => ({ ...prev, [runId]: { ...(prev[runId] ?? { label: null, invalid: false, note: '' }), ...note } }));
  }, []);

  const forgetNote = useCallback(runId => {
    setNotesByRun(prev => {
      const next = { ...prev };
      delete next[runId];
      return next;
    });
    setKnownRuns(prev => prev.filter(run => run.id !== runId));
  }, []);

  const progress = useMemo(() => supervisedProgress(knownRuns, notesByRun), [knownRuns, notesByRun]);

  return {
    model: stored ?? bundled, stored, bundled, supervised, bundledSupervised,
    // The account's own model once labels allow one, otherwise the model shipped from the lab workbook.
    activeSupervised: supervised ?? bundledSupervised, progress, coverage,
    notes: notesByRun, runs: knownRuns, rememberNote, forgetNote,
    status, pending, last, train, schedule,
  };
}
