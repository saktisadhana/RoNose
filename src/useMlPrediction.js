import { useEffect, useMemo, useRef, useState } from 'react';
import { windowFeatures } from './dayZeroReference.mjs';

// What the two models say about the session on screen. The window's 6 features are computed here
// (cheap); the ML service does the model maths, one request per distinct window and model version.
export function useMlPrediction({ source, entry, rows, predict, epoch, expectSupervised, expectDayZero, resync }) {
  const extracted = useMemo(() => source === 'device' ? windowFeatures(entry, rows) : null, [source, entry, rows]);
  const key = extracted?.kind === 'ready' ? `${extracted.vector.join(',')}|${epoch}` : '';
  const [answer, setAnswer] = useState({ key: '' });
  const resynced = useRef(false);

  useEffect(() => {
    if (!key || !predict) return undefined;
    let ignore = false;
    predict(extracted.vector).then(
      result => { if (!ignore) setAnswer({ key, result }); },
      error => { if (!ignore) setAnswer({ key, error }); },
    );
    return () => { ignore = true; };
    // `key` already encodes the vector and the model version.
  }, [key, predict]); // eslint-disable-line react-hooks/exhaustive-deps

  // The service keeps models on a disk that a free Space loses when it restarts. If it forgot a model this
  // site still has stored, train again once; the new model version changes `epoch` and asks for a fresh answer.
  const forgot = answer.key === key && answer.result
    && ((expectSupervised && !answer.result.supervised) || (expectDayZero && answer.result.dayzero?.source !== 'trained'));
  useEffect(() => {
    if (forgot && !resynced.current && resync) { resynced.current = true; resync(); }
  }, [forgot, resync]);

  if (!extracted) return { reference: null, supervisedResult: null };
  if (extracted.kind !== 'ready') return { reference: extracted, supervisedResult: extracted };
  if (!predict) return { reference: { kind: 'unavailable' }, supervisedResult: { kind: 'unavailable' } };
  if (answer.key !== key) return { reference: { kind: 'pending' }, supervisedResult: { kind: 'pending' } };
  if (answer.error) return { reference: { kind: 'unavailable', message: answer.error.message }, supervisedResult: { kind: 'unavailable', message: answer.error.message } };
  const { supervised, dayzero } = answer.result;
  return {
    reference: { kind: dayzero.kind, score: dayzero.score },
    supervisedResult: supervised ? { kind: 'predicted', label: supervised.label } : null,
  };
}
