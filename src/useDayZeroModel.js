import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import bundled from './dayZeroModel.json';
import { candidateKey, trainingCandidates } from './dayZeroTraining.mjs';
import { dayZeroExamples, dayZeroReady, featureLoader, supervisedExamples, supervisedReadiness } from './mlTraining.mjs';
import { supervisedCandidateKey, supervisedCandidates, supervisedProgress } from './supervisedModel.mjs';

const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => value === b[i]);
const summary = model => ({ sampleCount: model.sampleCount, cutoff: model.cutoff, trainedAt: model.trainedAt ?? null });
const supervisedSummary = model => model ? ({ sampleCount: model.sampleCount, runCount: model.runCount, trainedAt: model.trainedAt ?? null }) : null;
// The backend stamps the stored copy with the server time, so the service's own timestamp is dropped.
const withoutTime = ({ trainedAt, ...model }) => model;

// Keeps the day-0 reference and 3-class supervised model in step with labelled sessions. Training runs in the
// ML service; this hook picks the sessions, sends their 6-number features, and stores the models it returns.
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
  // Training features of finished runs never change: read from Firestore once per page load, computed once per run.
  const featureCache = useRef(null);

  // trigger: 'auto' (label change, page load), 'manual' (button), 'resync' (the service forgot its models).
  const train = useCallback(async trigger => {
    if (!backend) return;
    setPending(false);
    if (running.current) { queued.current = queued.current === 'manual' ? 'manual' : trigger; return; }
    running.current = true;
    setStatus('training');
    const at = () => new Date().toISOString();
    const kept = trigger === 'manual' ? 'manual' : 'auto';
    const skippable = trigger === 'auto';
    try {
      const [runs, notes] = await Promise.all([backend.listRuns(), backend.listNotes()]);
      setKnownRuns(runs);
      setNotesByRun(notes);
      featureCache.current ??= new Map(Object.entries(await backend.listFeatures().catch(() => ({}))));
      const featuresFor = featureLoader({
        cache: featureCache.current,
        loadRows: id => backend.runReadings(id),
        save: (id, entry) => backend.saveFeature(id, entry),
      });

      const dzGroups = trainingCandidates(runs, notes);
      const dzKey = candidateKey(dzGroups);
      const prevDz = current.current;
      const dzUnchanged = skippable && prevDz && sameList(prevDz.candidates, dzKey);
      const dzRepeat = skippable && !prevDz && sameList(short.current.dayZero?.candidates, dzKey);
      if (dzUnchanged) setLast({ trigger, at: at(), outcome: 'unchanged', labelled: dzGroups.length });
      else if (dzRepeat) setLast({ ...short.current.dayZero.last, trigger, at: at() });

      const supGroups = supervisedCandidates(runs, notes);
      const supKey = supervisedCandidateKey(supGroups);
      const prevSup = currentSup.current;
      const supSkip = !backend.saveSupervisedModel || (skippable && (prevSup ? sameList(prevSup.candidates, supKey)
        : sameList(short.current.supervised, supKey)));

      const dzExamples = dzUnchanged || dzRepeat ? null : await dayZeroExamples(dzGroups, featuresFor);
      const supExamples = supSkip ? null : await supervisedExamples(supGroups, notes, featuresFor);
      // Too little data to train is decided here, so it never wakes the service (unless an old model must be dropped).
      const dzLocalShort = Boolean(dzExamples) && !prevDz && !dayZeroReady(dzExamples);
      const supReady = supExamples && supervisedReadiness(supExamples);
      const supLocalShort = Boolean(supExamples) && !prevSup && !supReady.ready;
      const body = {};
      if (dzExamples && !dzLocalShort) body.dayzero = dzExamples;
      if (supExamples && !supLocalShort) body.supervised = supExamples;
      const result = Object.keys(body).length ? await backend.mlTrain(body) : {};

      if (dzExamples) {
        const dz = dzLocalShort ? { outcome: 'short' } : result.dayzero;
        if (dz.outcome === 'short') {
          const outcome = { trigger, at: at(), outcome: 'short', samples: dzExamples.length, labelled: dzGroups.length };
          if (prevDz) {
            await backend.clearModel();
            current.current = null;
            setStored(null);
          }
          short.current.dayZero = { candidates: dzKey, last: outcome };
          setLast(outcome);
        } else {
          const model = { ...withoutTime(dz.model), candidates: dzKey, trigger: kept, previous: summary(prevDz ?? bundled) };
          await backend.saveModel(model);
          current.current = { ...model, trainedAt: at() };
          setStored(current.current);
          setLast({ trigger, at: current.current.trainedAt, outcome: 'trained', samples: model.sampleCount });
        }
      }

      if (supExamples) {
        const sup = supLocalShort ? { outcome: 'short', coverage: supReady.coverage } : result.supervised;
        if (sup.outcome === 'trained') {
          const supModel = { ...withoutTime(sup.model), candidates: supKey, trigger: kept, previous: supervisedSummary(prevSup) };
          await backend.saveSupervisedModel(supModel);
          currentSup.current = { ...supModel, trainedAt: at() };
          setSupervised(currentSup.current);
        } else {
          if (prevSup) {
            await backend.clearSupervisedModel();
            currentSup.current = null;
            setSupervised(null);
          }
          short.current.supervised = supKey;
        }
        setCoverage(sup.coverage ?? sup.model?.eval?.coverage ?? null);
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
    featureCache.current = null;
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
    featureCache.current?.delete(runId);
  }, []);

  const progress = useMemo(() => supervisedProgress(knownRuns, notesByRun), [knownRuns, notesByRun]);

  return {
    model: stored ?? bundled, stored, bundled, supervised, progress, coverage,
    notes: notesByRun, runs: knownRuns, rememberNote, forgetNote,
    status, pending, last, train, schedule,
  };
}
