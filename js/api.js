// The two network services. Each function returns { points, notice? } or throws
// a ServiceError with a message that can be shown to the user.
import * as C from './config.js';
import { fixLegEnds, haversine } from './analysis.js';

export class ServiceError extends Error {
  /** serverDown: the service itself is failing, so other legs would fail too. */
  constructor(message, { serverDown = false } = {}) {
    super(message);
    this.serverDown = serverDown;
  }
}

async function request(url, signal, service) {
  const timeout = AbortSignal.timeout(C.REQUEST_TIMEOUT_MS);
  let response;
  let body;
  try {
    response = await fetch(url, { signal: AbortSignal.any([signal, timeout]) });
    body = await response.text();
  } catch (error) {
    if (signal.aborted) throw error;
    if (timeout.aborted) throw new ServiceError(`${service} took too long to answer.`, { serverDown: true });
    const offline = globalThis.navigator?.onLine === false;
    throw new ServiceError(offline ? 'You appear to be offline.' : `${service} could not be reached.`, { serverDown: true });
  }
  if (response.status === 429) {
    throw new ServiceError(`${service} is limiting requests. Wait a minute, then retry.`, { serverDown: true });
  }
  if (response.status >= 500) {
    throw new ServiceError(`${service} has a problem (error ${response.status}).`, { serverDown: true });
  }
  return { ok: response.ok, body };
}

function explainBrouter(text) {
  if (/not mapped/.test(text)) return 'There is no mapped road near one end.';
  if (/no track found|island/.test(text)) return 'No rideable road connects these points.';
  if (/timeout|watchdog/i.test(text)) return 'The route is too long or complex to calculate.';
  return `The routing service refused it: ${text.trim().slice(0, 120) || 'no reason given'}`;
}

const isPosition = (c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]);

/** option 0 is the best route; 1 and up are BRouter's alternatives. */
export async function fetchRoad(from, to, signal, option = 0) {
  const at = (p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`;
  const query = new URLSearchParams({
    lonlats: `${at(from)}|${at(to)}`, profile: C.BROUTER_PROFILE, alternativeidx: String(option), format: 'geojson',
  });
  const { ok, body } = await request(`${C.BROUTER_URL}?${query}`, signal, 'The routing service');
  if (!ok) throw new ServiceError(explainBrouter(body));

  let coordinates;
  try { coordinates = JSON.parse(body).features[0].geometry.coordinates; } catch { /* checked below */ }
  if (!Array.isArray(coordinates) || !coordinates.length || !coordinates.every(isPosition)) {
    // BRouter can report some errors as plain text with status 200.
    throw new ServiceError(body.startsWith('{') ? 'The routing service sent an unreadable answer.' : explainBrouter(body));
  }
  const points = fixLegEnds(coordinates.map(([lon, lat, ele]) => [lon, lat, Number.isFinite(ele) ? ele : null]));
  const snap = Math.max(
    haversine([from.lon, from.lat], points[0]),
    haversine([to.lon, to.lat], points.at(-1)),
  );
  return { points, snap };
}

/** Points along a straight leg, spaced to suit the terrain model. */
export function straightPoints(from, to) {
  const length = haversine([from.lon, from.lat], [to.lon, to.lat]);
  const steps = Math.min(C.ELEVATION_MAX_POINTS - 1, Math.max(1, Math.ceil(length / C.ELEVATION_SPACING_M)));
  return Array.from({ length: steps + 1 }, (_, i) => [
    from.lon + ((to.lon - from.lon) * i) / steps,
    from.lat + ((to.lat - from.lat) * i) / steps,
    null,
  ]);
}

export async function fetchStraight(from, to, signal) {
  const points = straightPoints(from, to);
  try {
    const list = (i) => points.map((p) => p[i].toFixed(5)).join(',');
    const url = `${C.ELEVATION_URL}?latitude=${list(1)}&longitude=${list(0)}`;
    const { ok, body } = await request(url, signal, 'The elevation service');
    let elevation;
    try { ({ elevation } = JSON.parse(body)); } catch { /* checked below */ }
    if (!ok || !Array.isArray(elevation) || elevation.length !== points.length) {
      throw new ServiceError('The elevation service sent an unreadable answer.');
    }
    return { points: points.map(([lon, lat], i) => [lon, lat, Number.isFinite(elevation[i]) ? elevation[i] : null]) };
  } catch (error) {
    if (signal.aborted) throw error;
    // The distance of a straight line is still right; only its heights are missing.
    return { points, elevationError: error.message };
  }
}
