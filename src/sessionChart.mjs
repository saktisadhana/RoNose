// Shapes one run's stored frames for the six-lane session chart. No rendering here, so it can be tested.
const phaseOrder = { SAMPLING: 0, PURGE: 1 };

const median = values => {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// Points sit at the start of their frame (elapsed second); a frame of span 10 holds the median of 10 seconds.
export function sessionPoints(rows, keys) {
  const points = rows.filter(row => Number.isFinite(row.elapsed) && phaseOrder[row.phase] !== undefined)
    .map(row => ({
      elapsed: row.elapsed, phase: row.phase, span: Number.isInteger(row.span) && row.span > 0 ? row.span : 1, status: row.status ?? null,
      values: Object.fromEntries(keys.map(key => [key, Number.isFinite(row[key]) ? row[key] : null])),
    }))
    .sort((a, b) => a.elapsed - b.elapsed || phaseOrder[a.phase] - phaseOrder[b.phase]);
  const steps = points.slice(1).map((point, i) => point.elapsed - points[i].elapsed).filter(step => step > 0);
  const step = steps.length ? median(steps) : 1;
  const last = points.at(-1);
  const firstPurge = points.find(point => point.phase === 'PURGE');
  const lastSampling = points.findLast(point => point.phase === 'SAMPLING');
  const samplingEnd = firstPurge ? firstPurge.elapsed : lastSampling ? lastSampling.elapsed + lastSampling.span : 0;
  return {
    points, step,
    // Points sit at frame starts, so the axis ends at the last one; a run still sampling shows its whole sampling window.
    end: last ? firstPurge ? last.elapsed : Math.max(last.elapsed, samplingEnd) : 0,
    // Sampling ends where purge frames begin; with no purge yet, at the end of the last sampling frame.
    purgeAt: firstPurge ? firstPurge.elapsed : null,
    samplingEnd,
  };
}

// Lines break across a missing frame instead of connecting over it.
export function laneSegments(series, key, mode) {
  const { points, step } = series;
  const reference = points.find(point => point.phase === 'SAMPLING' && point.values[key] != null)?.values[key] ?? null;
  const shift = mode === 'delta' ? reference : 0;
  const segments = [];
  let current = null;
  let previous = null;
  let values = 0;
  for (const point of points) {
    const raw = point.values[key];
    if (raw == null || shift == null) { current = null; previous = point; continue; }
    if (!current || point.elapsed - previous.elapsed > step * 1.5) { current = []; segments.push(current); }
    current.push({ elapsed: point.elapsed, value: raw - shift, raw, phase: point.phase });
    previous = point;
    values += 1;
  }
  const flat = segments.flat();
  const low = flat.length ? Math.min(...flat.map(point => point.value)) : null;
  const high = flat.length ? Math.max(...flat.map(point => point.value)) : null;
  return { key, segments, count: values, missing: points.length - values, reference, low, high };
}

// A flat trace must not be magnified into noise, so a lane always spans at least minSpan.
export function laneDomain({ low, high }, mode, minSpan = 40) {
  if (low === null) return null;
  let min = mode === 'delta' ? Math.min(low, 0) : low;
  let max = mode === 'delta' ? Math.max(high, 0) : high;
  const pad = Math.max((max - min) * 0.1, 2);
  min -= pad;
  max += pad;
  if (max - min < minSpan) {
    const mid = (max + min) / 2;
    min = mid - minSpan / 2;
    max = mid + minSpan / 2;
  }
  return [min, max];
}

export function nearestPoint(points, elapsed) {
  let best = 0;
  for (let i = 1; i < points.length; i++) if (Math.abs(points[i].elapsed - elapsed) < Math.abs(points[best].elapsed - elapsed)) best = i;
  return best;
}

// Round tick seconds: about five labels, steps of 1, 2, 5, 10, 20, 30, 60, 120…
export function secondTicks(end, target = 5) {
  const steps = [1, 2, 5, 10, 20, 30, 60, 120, 300, 600];
  const step = steps.find(value => end / value <= target) ?? 600;
  const ticks = [];
  for (let tick = 0; tick <= end; tick += step) ticks.push(tick);
  return ticks;
}
