// Saved routes, the unfinished draft and settings, all in localStorage.
import { parseRoute, routeLegs } from './route.js';

const ROUTES = 'trackit.routes';
const DRAFT = 'trackit.draft';
const SETTINGS = 'trackit.settings';

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    throw new Error(error?.name === 'QuotaExceededError'
      ? 'Browser storage is full. Delete a saved route first.'
      : 'This browser is blocking storage, so routes cannot be saved.');
  }
}

/** Geometry is stored with the route, so loading it needs no requests. */
const packGeometry = (route, loader) => routeLegs(route).map(({ key }) => {
  const leg = loader.get(key);
  if (leg.status !== 'ready' || leg.elevationError) return null;
  return {
    snap: leg.snap,
    points: leg.points.map(([lon, lat, ele]) => [+lon.toFixed(6), +lat.toFixed(6), ele === null ? null : +ele.toFixed(2)]),
  };
});

function unpack(entry, loader) {
  const route = parseRoute(entry);
  if (!route) return null;
  const isPoint = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
    && (p[2] === null || Number.isFinite(p[2]));
  routeLegs(route).forEach(({ key }, i) => {
    const leg = entry.geometry?.[i];
    if (Array.isArray(leg?.points) && leg.points.length && leg.points.every(isPoint)) {
      loader.remember(key, { points: leg.points, snap: Number.isFinite(leg.snap) ? leg.snap : undefined });
    }
  });
  return route;
}

export function listRoutes() {
  const list = read(ROUTES, []);
  return Array.isArray(list) ? list.filter((r) => typeof r?.name === 'string' && r.id && parseRoute(r)) : [];
}

export function saveRoute(name, route, loader, km) {
  const list = listRoutes();
  const existing = list.find((r) => r.name === name);
  const entry = {
    id: existing?.id ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name, km, savedAt: Date.now(), ...route, geometry: packGeometry(route, loader),
  };
  write(ROUTES, [entry, ...list.filter((r) => r !== existing)]);
}

export function loadRoute(id, loader) {
  const entry = listRoutes().find((r) => r.id === id);
  return entry ? unpack(entry, loader) : null;
}

export const renameRoute = (id, name) => write(ROUTES, listRoutes().map((r) => (r.id === id ? { ...r, name } : r)));

/** Removes a route and returns a function that puts it back. */
export function deleteRoute(id) {
  const list = listRoutes();
  const index = list.findIndex((r) => r.id === id);
  if (index < 0) return () => {};
  write(ROUTES, list.toSpliced(index, 1));
  return () => write(ROUTES, listRoutes().toSpliced(index, 0, list[index]));
}

export function saveDraft(route, name, loader) {
  try { write(DRAFT, { ...route, name, geometry: packGeometry(route, loader) }); } catch { /* the draft is only a convenience */ }
}
export function loadDraft(loader) {
  const entry = read(DRAFT, null);
  const route = unpack(entry, loader);
  return route && { route, name: typeof entry.name === 'string' ? entry.name : '' };
}

export const loadSettings = () => {
  const settings = read(SETTINGS, {});
  return typeof settings === 'object' ? settings : {};
};
export function saveSettings(settings) {
  try { write(SETTINGS, settings); } catch { /* settings are only a convenience */ }
}
