// The editable route: waypoints plus one mode per leg. Pure functions that
// return a new route, so undo is just a list of earlier routes.
import { haversine } from './analysis.js';

export const emptyRoute = () => ({ waypoints: [], modes: [] });

const near = (a, b) => haversine([a.lon, a.lat], [b.lon, b.lat]) < 1;

export const isLoop = ({ waypoints }) => waypoints.length > 2 && near(waypoints[0], waypoints.at(-1));

export function addWaypoint(route, point, mode) {
  const last = route.waypoints.at(-1);
  if (last && near(last, point)) return route;
  return {
    waypoints: [...route.waypoints, point],
    modes: last ? [...route.modes, mode] : [],
  };
}

/** Split leg `index` at a new point. Both halves keep the leg's mode. */
export function insertWaypoint(route, index, point) {
  return {
    waypoints: route.waypoints.toSpliced(index + 1, 0, point),
    modes: route.modes.toSpliced(index, 1, route.modes[index], route.modes[index]),
  };
}

/** Move a waypoint. The shared start/finish of a loop moves as one. */
export function moveWaypoint(route, index, point) {
  const waypoints = route.waypoints.with(index, point);
  const end = waypoints.length - 1;
  if (isLoop(route) && (index === 0 || index === end)) { waypoints[0] = point; waypoints[end] = point; }
  return { waypoints, modes: route.modes };
}

/** Delete a waypoint. On a loop, deleting the start only opens the loop. */
export function deleteWaypoint(route, index) {
  const end = route.waypoints.length - 1;
  const at = isLoop(route) && index === 0 ? end : index;
  const waypoints = route.waypoints.toSpliced(at, 1);
  let modes;
  if (at === 0) modes = route.modes.slice(1);
  else if (at === end) modes = route.modes.slice(0, -1);
  else {
    const joined = route.modes[at - 1] === 'straight' && route.modes[at] === 'straight' ? 'straight' : 'road';
    modes = route.modes.toSpliced(at - 1, 2, joined);
  }
  // Removing the point between two identical ones must not leave a zero leg.
  if (at > 0 && at < end && near(waypoints[at - 1], waypoints[at])) {
    return { waypoints: waypoints.toSpliced(at, 1), modes: modes.toSpliced(at - 1, 1) };
  }
  return { waypoints, modes };
}

export const reverseRoute = ({ waypoints, modes }) => ({
  waypoints: waypoints.toReversed(), modes: modes.toReversed(),
});

export const setLegMode = (route, index, mode) => ({ ...route, modes: route.modes.with(index, mode) });

export function legKey(mode, a, b) {
  const f = (p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`;
  return `${mode}|${f(a)}|${f(b)}`;
}

export const routeLegs = ({ waypoints, modes }) => modes.map((mode, i) => ({
  index: i, mode, from: waypoints[i], to: waypoints[i + 1],
  key: legKey(mode, waypoints[i], waypoints[i + 1]),
}));

/** Check data read from storage. Returns a clean route or null. */
export function parseRoute(data) {
  const { waypoints, modes } = data ?? {};
  if (!Array.isArray(waypoints) || !Array.isArray(modes)) return null;
  if (modes.length !== Math.max(0, waypoints.length - 1)) return null;
  const ok = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon)
    && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
  if (!waypoints.every(ok)) return null;
  return {
    waypoints: waypoints.map(({ lat, lon }) => ({ lat, lon })),
    modes: modes.map((m) => (m === 'straight' ? 'straight' : 'road')),
  };
}
