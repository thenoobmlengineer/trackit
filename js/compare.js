// Comparing alternative routes for one leg. Pure functions.
import * as C from './config.js';
import { positionAt } from './analysis.js';

/** Metres climbed per km: how steep a route is overall. Null if unknown. */
export const climbPerKm = (a) => (a.hasElevation && !a.missingElevation && a.total > 0
  ? a.climb / (a.total / 1000) : null);

/** Distance in metres from a position to the nearest part of a path. */
function distanceToPath({ lon, lat }, path) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  const ky = 111195;
  let best = Infinity;
  for (let i = 0; i < path.length; i++) {
    const [ax, ay] = [(path[i][0] - lon) * kx, (path[i][1] - lat) * ky];
    const next = path[i + 1] ?? path[i];
    const [dx, dy] = [(next[0] - lon) * kx - ax, (next[1] - lat) * ky - ay];
    const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** How route `a` departs from `b`: the share of it that is elsewhere, and where most. */
export function departure(a, b) {
  const COUNT = 60;
  let away = 0;
  let farthest = { distance: -1, position: null };
  for (let i = 0; i <= COUNT; i++) {
    const position = positionAt(a.path, a.cum, (a.total * i) / COUNT);
    const distance = distanceToPath(position, b.path);
    if (distance > C.SAME_ROAD_M) away++;
    if (distance > farthest.distance) farthest = { distance, position };
  }
  return { share: away / (COUNT + 1), position: farthest.position };
}

/** Drop options that are nearly the same as an earlier one. */
export function distinctOptions(options) {
  const kept = [];
  for (const option of options) {
    const isNew = kept.every(({ analysis }) => departure(option.analysis, analysis).share >= C.MIN_DIFFERENT_SHARE
      || departure(analysis, option.analysis).share >= C.MIN_DIFFERENT_SHARE);
    if (isNew) kept.push(option);
  }
  return kept;
}

/**
 * Which analysis is shortest, least steep and steepest, as indexes.
 * An index is null when the difference is too small to mean anything.
 */
export function compareRoutes(analyses) {
  const none = { shortest: null, leastSteep: null, steepest: null, similar: false };
  if (analyses.length < 2) return none;
  const lowest = (values) => values.indexOf(Math.min(...values));
  const totals = analyses.map((a) => a.total);
  const result = { ...none };
  if (Math.max(...totals) - Math.min(...totals) >= C.MIN_DISTANCE_DIFFERENCE_M) result.shortest = lowest(totals);

  const steepness = analyses.map(climbPerKm);
  if (steepness.includes(null)) return result;
  const low = Math.min(...steepness);
  const high = Math.max(...steepness);
  if (high - low < Math.max(C.MIN_STEEPNESS_DIFFERENCE, high * 0.1)) result.similar = true;
  else {
    result.leastSteep = steepness.indexOf(low);
    result.steepest = steepness.indexOf(high);
  }
  return result;
}
