import { frameSeconds } from './acquisition.mjs';

const medianInt = values => {
  const sorted = values.filter(Number.isFinite).toSorted((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
};

// Groups the board's 1 s readings into 10 s frames before they are stored.
// Sampling frames start at 0, 10, 20…; purge frames start where sampling ended, so the
// two phases never share a frame. A frame is emitted when it is full, when the phase or
// frame changes, when another stream starts, or after idleMs without a reading (run ended).
// timing(runId) returns { samplingSeconds, mode } for runs reserved in this tab.
export function createFramer({ emit, timing = () => null, idleMs = 3000, size = frameSeconds, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const streams = new Map();

  function startOf(state, serial, run) {
    if (serial.phase === 'SAMPLING') return Math.floor(serial.elapsed / size) * size;
    const purgeStart = run && run.mode !== 'eksplorasi' && Number.isInteger(run.samplingSeconds) ? run.samplingSeconds : state.purgeStart;
    return purgeStart + Math.floor((serial.elapsed - purgeStart) / size) * size;
  }

  function flush(state) {
    const frame = state.frame;
    clearTimer(state.timer);
    state.frame = null;
    if (!frame) return;
    const first = frame.rows[0];
    const last = frame.rows.at(-1);
    const values = Object.fromEntries(Object.keys(last.values)
      .map(name => [name, medianInt(frame.rows.map(row => row.values[name])) ?? last.values[name]]));
    emit({
      ...first,
      status: last.status,
      values,
      serial: { ...first.serial, elapsed: frame.start },
      span: frame.rows.length,
    }, frame.settles);
  }

  return {
    push(reading, settle) {
      const { serial, runId } = reading;
      const key = runId ?? `${reading.device}:${serial.session}:${serial.condition}:${serial.trial}`;
      const state = streams.get(key) ?? { purgeStart: null, frame: null, timer: null };
      streams.set(key, state);
      for (const [other, open] of streams) if (other !== key && open.frame) flush(open);
      if (serial.phase === 'PURGE' && state.purgeStart === null) state.purgeStart = serial.elapsed;
      const run = runId ? timing(runId) : null;
      const start = startOf(state, serial, run);
      if (state.frame && (state.frame.start !== start || state.frame.phase !== serial.phase)) flush(state);
      state.frame ??= { start, phase: serial.phase, rows: [], settles: [] };
      state.frame.rows.push(reading);
      state.frame.settles.push(settle);
      clearTimer(state.timer);
      const samplingEnds = serial.phase === 'SAMPLING' && run?.mode !== 'eksplorasi' && Number.isInteger(run?.samplingSeconds)
        && serial.elapsed >= run.samplingSeconds - 1;
      if (serial.elapsed - start >= size - 1 || samplingEnds) flush(state);
      else state.timer = setTimer(() => flush(state), idleMs);
    },
    flushAll() { for (const state of streams.values()) flush(state); },
  };
}
