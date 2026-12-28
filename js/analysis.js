// Pure distance and slope calculations. No DOM, no network.
// A point is [lon, lat, elevation]; elevation is null when unknown.
import * as C from './config.js';

const EARTH_RADIUS_M = 6371008.8;
const rad = (deg) => (deg * Math.PI) / 180;
const known = (v) => typeof v === 'number' && Number.isFinite(v);
const lerp = (a, b, t) => a + (b - a) * t;

export function haversine(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Join legs into one path, dropping the repeated point where they meet. */
export function mergeLegs(legs) {
  const path = [];
  for (const leg of legs) {
    for (const [lon, lat, ele] of leg) {
      const point = [lon, lat, known(ele) ? ele : null];
      const last = path[path.length - 1];
      if (last && haversine(last, point) < C.DUPLICATE_POINT_M) {
        if (last[2] === null) last[2] = point[2];
      } else {
        path.push(point);
      }
    }
  }
  return path;
}

export function cumulativeDistances(path) {
  const cum = path.length ? [0] : [];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + haversine(path[i - 1], path[i]));
  return cum;
}

/** Limit false height jumps in the first and last segment of a road leg. */
export function fixLegEnds(points) {
  const out = points.map((p) => [...p]);
  if (out.length < 3) return out;
  const hold = (end, inner) => {
    if (!known(end[2]) || !known(inner[2])) return;
    const limit = (haversine(end, inner) * C.MAX_LEG_END_GRADE) / 100;
    end[2] = inner[2] + Math.max(-limit, Math.min(limit, end[2] - inner[2]));
  };
  hold(out[0], out[1]);
  hold(out.at(-1), out.at(-2));
  return out;
}

/**
 * Shift the heights of straight legs so they meet the road legs beside them.
 * legs: [{ mode: 'road'|'straight', points }]. Returns new point arrays.
 */
export function alignElevations(legs) {
  const out = legs.map((leg) => leg.points);
  const usable = (delta) => (known(delta) && Math.abs(delta) <= C.MAX_MODEL_OFFSET_M ? delta : null);
  for (let i = 0; i < legs.length; i++) {
    if (legs[i].mode !== 'straight') continue;
    let end = i;
    while (end + 1 < legs.length && legs[end + 1].mode === 'straight') end++;

    const before = i > 0 ? legs[i - 1].points.at(-1)?.[2] : null;
    const after = end + 1 < legs.length ? legs[end + 1].points[0]?.[2] : null;
    const first = legs[i].points[0]?.[2];
    const last = legs[end].points.at(-1)?.[2];
    let start = known(before) && known(first) ? usable(before - first) : null;
    let stop = known(after) && known(last) ? usable(after - last) : null;
    if (start !== null || stop !== null) {
      start ??= stop;
      stop ??= start;
      const run = legs.slice(i, end + 1).map((leg) => cumulativeDistances(leg.points));
      const total = run.reduce((sum, cum) => sum + (cum.at(-1) ?? 0), 0) || 1;
      let base = 0;
      run.forEach((cum, k) => {
        out[i + k] = legs[i + k].points.map(([lon, lat, ele], j) => [
          lon, lat, known(ele) ? ele + lerp(start, stop, (base + cum[j]) / total) : null,
        ]);
        base += cum.at(-1) ?? 0;
      });
    }
    i = end;
  }
  return out;
}

/** Evenly spaced samples, about RESAMPLE_STEP_M apart, including both ends. */
export function resample(path, cum) {
  const total = cum.at(-1) ?? 0;
  if (!(total > 0)) return [];
  const heights = [];
  path.forEach((p, i) => { if (known(p[2])) heights.push({ i, d: cum[i], ele: p[2] }); });

  // Never shorter than the nominal step, so five steps always reach 100 m.
  const steps = Math.max(1, Math.floor(total / C.RESAMPLE_STEP_M + 1e-9));
  const samples = [];
  let k = 0;
  for (let s = 0; s <= steps; s++) {
    const d = s === steps ? total : (total * s) / steps;
    while (k < heights.length && heights[k].d < d) k++;
    const a = heights[k - 1];
    const b = heights[k];
    let ele = null;
    if (b && b.d === d) ele = b.ele;
    else if (a && b) {
      const bridged = b.i === a.i + 1 || b.d - a.d <= C.MAX_ELEVATION_GAP_M;
      if (bridged) ele = lerp(a.ele, b.ele, (d - a.d) / (b.d - a.d));
    } else {
      // Before the first or after the last known height: hold it briefly.
      const near = a ?? b;
      if (near && Math.abs(near.d - d) < C.SECTION_LENGTH_M) ele = near.ele;
    }
    samples.push({ d, ele });
  }
  return samples;
}

/** [first, last] index pairs of consecutive samples that have elevation. */
function knownRuns(samples) {
  const runs = [];
  let start = -1;
  for (let i = 0; i <= samples.length; i++) {
    const ok = i < samples.length && samples[i].ele !== null;
    if (ok && start < 0) start = i;
    if (!ok && start >= 0) { runs.push([start, i - 1]); start = -1; }
  }
  return runs;
}

/**
 * Moving average of SMOOTHING_WINDOW_M. Near the ends the window cannot be
 * centred, so a straight line is fitted through it instead; a plain average
 * there would flatten the first and last metres of every climb.
 */
export function smooth(samples) {
  const half = Math.floor(C.SMOOTHING_WINDOW_M / C.RESAMPLE_STEP_M / 2);
  const out = samples.map((s) => ({ ...s }));
  for (const [start, end] of knownRuns(samples)) {
    const width = Math.min(2 * half, end - start);
    for (let i = start; i <= end; i++) {
      const from = Math.max(start, Math.min(i - half, end - width));
      const n = width + 1;
      let sum = 0;
      for (let j = from; j <= from + width; j++) sum += samples[j].ele;
      const mid = from + width / 2;
      let num = 0;
      let den = 0;
      for (let j = from; j <= from + width; j++) {
        num += (j - mid) * samples[j].ele;
        den += (j - mid) ** 2;
      }
      out[i].ele = sum / n + (den ? (num / den) * (i - mid) : 0);
    }
  }
  return out;
}

export function classifyGrade(grade) {
  if (!known(grade)) return 'unknown';
  const g = Math.round(grade * 100) / 100;
  if (g > C.STEEP_GRADE) return 'steepUp';
  if (g > C.GENTLE_GRADE) return 'up';
  if (g >= -C.GENTLE_GRADE) return 'flat';
  if (g >= -C.STEEP_GRADE) return 'down';
  return 'steepDown';
}

/** Sections of at least SECTION_LENGTH_M; a short remainder joins its neighbour. */
export function gradeSections(samples) {
  if (samples.length < 2) return [];
  const total = samples.at(-1).d;
  const sections = [];
  const add = (from, to, isKnown) => {
    const d0 = samples[from].d;
    const d1 = samples[to].d;
    if (!(d1 > d0)) return;
    const grade = isKnown && total >= C.MIN_GRADE_DISTANCE_M
      ? ((samples[to].ele - samples[from].ele) / (d1 - d0)) * 100 : null;
    sections.push({ d0, d1, grade, slope: classifyGrade(grade) });
  };

  const size = Math.max(1, Math.ceil(C.SECTION_LENGTH_M / samples[1].d - 1e-6));
  let done = 0;
  for (const [start, end] of knownRuns(samples)) {
    if (start === end) continue;
    if (start > done) add(done, start, false);
    const count = Math.max(1, Math.floor((end - start) / size));
    for (let k = 0; k < count; k++) {
      add(start + k * size, k === count - 1 ? end : start + (k + 1) * size, true);
    }
    done = end;
  }
  if (done < samples.length - 1) add(done, samples.length - 1, false);
  return sections;
}

/** Total climb and descent, ignoring reversals under CLIMB_THRESHOLD_M. */
export function climbAndDescent(samples) {
  let climb = 0;
  let descent = 0;
  const T = C.CLIMB_THRESHOLD_M;
  for (const [first, last] of knownRuns(samples)) {
    let dir = 0;
    let low = samples[first].ele;
    let high = low;
    for (let i = first; i <= last; i++) {
      const e = samples[i].ele;
      if (dir >= 0 && e > high) high = e;
      if (dir <= 0 && e < low) low = e;
      if (dir > 0 && high - e >= T) { climb += high - low; dir = -1; low = e; }
      else if (dir < 0 && e - low >= T) { descent += high - low; dir = 1; high = e; }
      else if (dir === 0 && e - low >= T) { dir = 1; high = e; }
      else if (dir === 0 && high - e >= T) { dir = -1; low = e; }
    }
    if (dir > 0) climb += high - low;
    if (dir < 0) descent += high - low;
  }
  return { climb, descent };
}

/** Join neighbouring sections of the same slope class, for drawing. */
export function mergeStretches(sections) {
  const out = [];
  for (const { d0, d1, slope } of sections) {
    const last = out.at(-1);
    if (last && last.slope === slope) last.d1 = d1;
    else out.push({ d0, d1, slope });
  }
  return out;
}

/** Index i such that list[i] <= d <= list[i + 1]. */
function segmentIndex(list, d) {
  let lo = 0;
  let hi = list.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (list[mid] <= d) lo = mid; else hi = mid;
  }
  return lo;
}

/** The [lon, lat] at a distance along the path, plus the travel bearing there. */
export function positionAt(path, cum, d) {
  if (!path.length) return null;
  if (path.length === 1) return { lon: path[0][0], lat: path[0][1], bearing: 0 };
  const i = segmentIndex(cum, d);
  const [a, b] = [path[i], path[i + 1]];
  const t = Math.min(1, Math.max(0, (d - cum[i]) / (cum[i + 1] - cum[i] || 1)));
  const dx = (b[0] - a[0]) * Math.cos(rad((a[1] + b[1]) / 2));
  return {
    lon: lerp(a[0], b[0], t),
    lat: lerp(a[1], b[1], t),
    bearing: (Math.atan2(dx, b[1] - a[1]) * 180) / Math.PI,
  };
}

/** The piece of path between two distances, as [lon, lat] points. */
export function slicePath(path, cum, d0, d1) {
  const at = (d) => { const p = positionAt(path, cum, d); return [p.lon, p.lat]; };
  const middle = path.filter((_, i) => cum[i] > d0 && cum[i] < d1).map((p) => [p[0], p[1]]);
  return [at(d0), ...middle, at(d1)];
}

/** Smoothed elevation and section grade at a distance, for the chart cursor. */
export function readingAt(analysis, d) {
  const { samples, sections } = analysis;
  if (samples.length < 2) return null;
  const at = Math.min(samples.at(-1).d, Math.max(0, d));
  const i = Math.min(samples.length - 2, Math.floor(at / samples[1].d));
  const [a, b] = [samples[i], samples[i + 1]];
  const ele = a.ele !== null && b.ele !== null
    ? lerp(a.ele, b.ele, (at - a.d) / (b.d - a.d)) : null;
  const section = sections.find((s) => at <= s.d1) ?? sections.at(-1);
  return { d: at, ele, grade: section?.grade ?? null, slope: section?.slope ?? 'unknown' };
}

/** Full analysis of a list of legs (arrays of points) that join end to end. */
export function analyseRoute(legs) {
  const path = mergeLegs(legs);
  const cum = cumulativeDistances(path);
  const samples = smooth(resample(path, cum));
  const sections = gradeSections(samples);
  const { climb, descent } = climbAndDescent(samples);

  const lengths = { up: 0, flat: 0, down: 0, unknown: 0 };
  const bySlope = Object.fromEntries(Object.keys(C.SLOPES).map((key) => [key, 0]));
  let steepest = null;
  for (const s of sections) {
    const length = s.d1 - s.d0;
    bySlope[s.slope] += length;
    if (s.slope === 'unknown') lengths.unknown += length;
    else if (s.slope === 'flat') lengths.flat += length;
    else lengths[s.grade > 0 ? 'up' : 'down'] += length;
    if ((s.slope === 'up' || s.slope === 'steepUp') && s.grade > (steepest?.grade ?? 0)) steepest = s;
  }
  return {
    path, cum, samples, sections, climb, descent, lengths, bySlope, steepest,
    total: cum.at(-1) ?? 0,
    hasElevation: samples.some((s) => s.ele !== null),
    missingElevation: samples.some((s) => s.ele === null),
  };
}

/** Riding time in minutes, or null if the speed makes no sense. */
export function ridingMinutes(metres, kmh) {
  return known(kmh) && kmh > 0 && known(metres) ? (metres / 1000 / kmh) * 60 : null;
}
