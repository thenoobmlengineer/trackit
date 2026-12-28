// Connects the route, the leg loader, the map, the chart and the panel.
import * as C from './config.js';
import * as R from './route.js';
import * as store from './storage.js';
import { alignElevations, analyseRoute, positionAt, ridingMinutes } from './analysis.js';
import { fetchRoad, fetchStraight } from './api.js';
import { climbPerKm, compareRoutes, departure, distinctOptions } from './compare.js';
import { createLegLoader } from './legs.js';
import { createMapView } from './map.js';
import { createChart } from './chart.js';
import { toGpx, gpxFileName } from './gpx.js';

const $ = (id) => document.getElementById(id);
const km = (metres) => `${(metres / 1000).toFixed(2)} km`;
const percent = (grade) => `${grade > 0.05 ? '+' : grade < -0.05 ? '−' : ''}${Math.abs(grade).toFixed(1)}%`;
const setText = (id, text) => { $(id).textContent = text; };

let route = R.emptyRoute();
let history = []; // earlier { route, name }, newest last
let mode = 'road';
let analysis = null; // of the whole route; null while any leg is missing
let known = []; // analyses of each unbroken run of loaded legs
let legs = [];
let focus = 0; // the leg whose alternatives are compared
let comparing = false; // alternatives are requested only while this is true
let options = []; // of the focused leg: { option, mode, letter, analysis }
const optionCache = new WeakMap(); // points -> analysis
const settings = store.loadSettings();

const loader = createLegLoader({ fetchers: {
  straight: fetchStraight,
  ...Object.fromEntries(R.ROAD_MODES.map((m, i) => [m, (from, to, signal) => fetchRoad(from, to, signal, i)])),
}, onChange: refresh });

if (!window.L) {
  setText('hint', 'The map library could not load. Check your connection and reload the page.');
  throw new Error('Leaflet did not load');
}
const map = createMapView($('map'), {
  onAdd: (p) => edit(R.addWaypoint(route, p, mode), route.modes.length),
  onInsert: (leg, p) => edit(R.insertWaypoint(route, leg, p), leg),
  onMove: (i, p) => edit(R.moveWaypoint(route, i, p), i - 1),
  onChoose: choose,
  onDelete(i) {
    const loop = R.isLoop(route) && i === 0;
    edit(R.deleteWaypoint(route, i), i - 1);
    toast(loop ? 'Loop opened' : 'Point deleted', undo);
  },
});
const chart = createChart($('chart'), {
  onCursor(reading) {
    if (!reading) {
      map.hideSpot();
      setText('reading', analysis?.hasElevation ? 'Move along the chart to read the slope' : '');
      return;
    }
    const height = reading.ele === null ? 'no elevation' : `${Math.round(reading.ele)} m`;
    const slope = reading.grade === null ? '' : ` · ${percent(reading.grade)} ${C.SLOPES[reading.slope].label.toLowerCase()}`;
    setText('reading', `${km(reading.d)} · ${height}${slope}`);
    map.showSpot(positionAt(analysis.path, analysis.cum, reading.d), reading.slope);
  },
});

// --- Changing the route ---------------------------------------------------------
/** A change made on the map: also suggest alternatives for the leg it touched. */
function edit(next, leg) {
  if (next === route) return;
  focus = leg;
  comparing = true;
  commit(next);
}

function commit(next, name = $('route-name').value) {
  if (next === route) return;
  history.push({ route, name: $('route-name').value });
  if (history.length > C.UNDO_LIMIT) history.shift();
  show(next, name);
}

function show(next, name) {
  route = next;
  $('route-name').value = name;
  hideToast();
  load();
  refresh();
}

/** The focused leg in each of its road options, best first. */
function optionLegs() {
  const leg = R.routeLegs(route)[focus];
  if (!leg || leg.mode === 'straight') return [];
  return R.ROAD_MODES.map((m) => ({ ...leg, mode: m, key: R.legKey(m, leg.from, leg.to) }));
}

function load() {
  focus = Math.min(Math.max(0, focus), Math.max(0, route.modes.length - 1));
  loader.setLegs(R.routeLegs(route), comparing ? optionLegs() : []);
}

function undo() {
  const previous = history.pop();
  if (previous) show(previous.route, previous.name);
}

// --- Showing the route ----------------------------------------------------------
function refresh() {
  legs = R.routeLegs(route).map((leg) => ({ ...leg, ...loader.get(leg.key) }));

  // Never measure across a missing leg: analyse each unbroken run separately.
  const runs = [[]];
  for (const leg of legs) {
    if (leg.status === 'ready') runs.at(-1).push(leg);
    else if (runs.at(-1).length) runs.push([]);
  }
  known = runs.filter((run) => run.length).map((run) => analyseRoute(alignElevations(run)));
  const complete = legs.every((leg) => leg.status === 'ready');
  analysis = complete ? known[0] ?? null : null;

  findOptions();
  map.render(route, legs, known, options.filter((o) => o.mode !== legs[focus].mode).map((o) => ({
    mode: o.mode,
    path: o.analysis.path,
    text: [`${o.letter} · ${km(o.analysis.total)}`, ...o.steepness].join('\n'),
    label: departure(o.analysis, (options.find((x) => x.mode === legs[focus].mode) ?? options[0]).analysis).position,
  })));
  showCompare();
  $('chart-area').hidden = !legs.length;
  chart.update(analysis);
  if (legs.length && !analysis) setText('reading', 'The elevation chart appears when every leg is ready');
  else if (analysis && !analysis.hasElevation) setText('reading', 'No elevation data for this route');
  showSummary();
  showAlert();
  setText('hint', route.waypoints.length ? 'Click the map to add the next point' : 'Click the map to place your start');
  $('hint').hidden = legs.length > 0;

  $('undo').disabled = !history.length;
  $('clear').disabled = !route.waypoints.length;
  $('reverse').disabled = !legs.length;
  $('return').disabled = !legs.length || R.isLoop(route);
  $('export').disabled = !analysis;
  store.saveDraft(route, $('route-name').value, loader);
}

// --- Comparing alternatives -----------------------------------------------------
function findOptions() {
  const ready = optionLegs().map((leg) => ({ mode: leg.mode, ...loader.get(leg.key) })).filter((o) => o.status === 'ready');
  const current = legs[focus]?.mode;
  const all = ready.map(({ mode: m, points }) => {
    if (!optionCache.has(points)) optionCache.set(points, analyseRoute([points]));
    return { mode: m, analysis: optionCache.get(points) };
  });
  // The option in use is always kept, whichever others look the same.
  all.sort((a, b) => (b.mode === current) - (a.mode === current));
  options = distinctOptions(all).sort((a, b) => R.roadOption(a.mode) - R.roadOption(b.mode));
  const best = compareRoutes(options.map((o) => o.analysis));
  options.forEach((o, i) => {
    o.letter = 'ABCD'[R.roadOption(o.mode)];
    o.steepness = [i === best.leastSteep && 'Least steep', i === best.steepest && 'Steepest'].filter(Boolean);
    o.badges = [i === best.shortest && 'Shortest', ...o.steepness].filter(Boolean);
  });
  options.similar = best.similar;
}

function choose(m) {
  if (legs[focus] && legs[focus].mode !== m) commit(R.setLegMode(route, focus, m));
}

function showCompare() {
  const leg = legs[focus];
  $('compare').hidden = !leg;
  if (!leg) return;
  const name = (i) => (i === 0 ? 'S' : i === route.waypoints.length - 1 ? (R.isLoop(route) ? 'S' : 'F') : i + 1);
  setText('compare-title', legs.length > 1 ? `Routes for leg ${focus + 1} (${name(focus)} → ${name(focus + 1)})` : 'Compare routes');
  $('compare-prev').hidden = $('compare-next').hidden = legs.length < 2;
  $('compare-prev').disabled = focus === 0;
  $('compare-next').disabled = focus === legs.length - 1;

  const straight = leg.mode === 'straight';
  const steepest = Math.max(...options.map((o) => climbPerKm(o.analysis) ?? 0)) || 1;
  $('options').replaceChildren(...(comparing ? options : []).map((o) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(o.mode === leg.mode));
    const span = (className, ...content) => {
      const node = document.createElement('span');
      node.className = className;
      node.append(...content);
      return node;
    };
    const rate = climbPerKm(o.analysis);
    const bar = span('bar', span(''));
    bar.firstChild.style.width = `${((rate ?? 0) / steepest) * 100}%`;
    const fact = (value, label) => span('fact', span('value', value), ` ${label}`);
    button.append(
      span('shield', o.letter),
      span('distance', km(o.analysis.total)),
      span('badges', o.badges.join(', ')),
      ...(rate === null ? [span('facts', 'No complete elevation data')] : [
        ...(options.length > 1 ? [bar] : []), // one route has nothing to compare with
        span('facts',
          fact(`${rate.toFixed(1)} m`, 'per km'),
          fact(`${Math.round(o.analysis.climb)} m`, 'climb'),
          fact(percent(o.analysis.steepest?.grade ?? 0), 'max')),
      ]),
    );
    button.addEventListener('click', () => choose(o.mode));
    item.append(button);
    return item;
  }));

  // One or two routes is a normal result, so missing alternatives are not reported.
  const loading = comparing && optionLegs().some((l) => loader.get(l.key).status === 'pending');
  let note = '';
  if (straight) note = 'This leg is a straight line, so there are no other routes.';
  else if (comparing && leg.status !== 'failed') {
    if (loading) note = 'Looking for other routes…';
    else if (options.similar) note = 'These routes are about equally steep.';
    else if (options.length > 1) note = 'Bars compare metres climbed per km.';
  }
  setText('compare-note', note);
  $('compare-load').hidden = straight || leg.status !== 'ready' || comparing;
}

$('compare-load').addEventListener('click', () => {
  comparing = true;
  load();
  refresh();
});
for (const [id, step] of [['compare-prev', -1], ['compare-next', 1]]) {
  $(id).addEventListener('click', () => {
    focus += step;
    load();
    refresh();
  });
}

function showSummary() {
  const metres = known.reduce((sum, a) => sum + a.total, 0);
  const pending = legs.filter((l) => l.status === 'pending').length;
  const failed = legs.filter((l) => l.status === 'failed').length;
  setText('total', (metres / 1000).toFixed(2));
  const count = (n) => `${n} ${n === 1 ? 'leg' : 'legs'}`;
  setText('total-note', failed ? `incomplete, ${count(failed)} missing` : pending ? `so far, loading ${count(pending)}…` : '');
  $('total-note').classList.toggle('busy', !failed);

  const a = analysis?.hasElevation ? analysis : null;
  const partial = a?.missingElevation ? '≥ ' : ''; // some heights are missing
  setText('climb', a ? `${partial}${Math.round(a.climb)} m` : '–');
  setText('descent', a ? `${partial}${Math.round(a.descent)} m` : '–');
  setText('km-up', a ? km(a.lengths.up) : '–');
  setText('km-flat', a ? km(a.lengths.flat) : '–');
  setText('km-down', a ? km(a.lengths.down) : '–');
  setText('steepest', !a ? '–' : a.steepest ? `${percent(a.steepest.grade)} at ${km(a.steepest.d0)}` : 'none');
  for (const [slope, row] of Object.entries(legendRows)) {
    row.lastChild.textContent = analysis ? km(analysis.bySlope[slope]) : '–';
    if (slope === 'unknown') row.hidden = !analysis?.bySlope.unknown;
    stripParts[slope].style.flexGrow = analysis?.bySlope[slope] ?? 0;
    stripParts[slope].hidden = !analysis?.bySlope[slope];
  }
  showTime();
}

function showTime() {
  const minutes = analysis ? ridingMinutes(analysis.total, settings.speed) : null;
  if (minutes === null) { setText('time', '–'); return; }
  const whole = Math.round(minutes);
  setText('time', whole < 60 ? `${whole} min` : `${Math.floor(whole / 60)} h ${String(whole % 60).padStart(2, '0')}`);
}

function showAlert() {
  const failed = legs.filter((l) => l.status === 'failed');
  const flat = legs.filter((l) => l.elevationError);
  const far = legs.filter((l) => l.snap > C.SNAP_WARNING_M);
  let text = '';
  if (failed.length) {
    const more = failed.length > 1 ? ` ${failed.length - 1} more also failed.` : '';
    text = `Leg ${failed[0].index + 1} has no route. ${failed[0].error}${more} The distance shown is incomplete.`;
  } else if (flat.length) {
    text = `No elevation for leg ${flat.map((l) => l.index + 1).join(', ')}. ${flat[0].elevationError} The distance is right, but climb and descent are not complete.`;
  } else if (far.length) {
    text = `On leg ${far[0].index + 1}, the nearest road is ${Math.round(far[0].snap)} m from your point. Move the point or use a straight line.`;
  }
  $('alert').hidden = !text;
  setText('alert-text', text);
  $('alert-retry').hidden = !failed.length && !flat.length;
  const target = failed[0] ?? far[0];
  $('alert-straight').hidden = flat.length > 0 && !failed.length;
  $('alert-straight').textContent = target ? `Straight line for leg ${target.index + 1}` : '';
  $('alert-straight').onclick = () => commit(R.setLegMode(route, target.index, 'straight'));
}
$('alert-retry').addEventListener('click', () => loader.retry());

// --- Messages -------------------------------------------------------------------
let toastTimer = 0;
function toast(text, onUndo) {
  setText('toast-text', text);
  $('toast-undo').hidden = !onUndo;
  $('toast-undo').onclick = () => { hideToast(); onUndo(); };
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 6000);
}
function hideToast() { $('toast').hidden = true; }

/** Ask for confirmation, or for text when `value` is given. Resolves to null on cancel. */
function ask(text, okLabel, value) {
  const dialog = $('ask');
  const input = $('ask-input');
  setText('ask-text', text);
  setText('ask-ok', okLabel);
  input.hidden = value === undefined;
  input.required = !input.hidden;
  input.value = value ?? '';
  dialog.returnValue = '';
  dialog.showModal();
  if (input.hidden) $('ask-ok').focus(); else input.select();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok' ? input.value.trim() : null), { once: true });
  });
}
// Enter in the text field must mean OK, not the first (Cancel) button.
$('ask-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('ask-ok').click(); }
});

// --- Toolbar --------------------------------------------------------------------
$('undo').addEventListener('click', undo);
$('clear').addEventListener('click', () => { commit(R.emptyRoute(), ''); toast('Route cleared', undo); });
$('reverse').addEventListener('click', () => commit(R.reverseRoute(route)));
$('return').addEventListener('click', () => edit(R.addWaypoint(route, route.waypoints[0], mode), route.modes.length));
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !e.target.closest('input, dialog')) {
    e.preventDefault();
    undo();
  }
});
const modeButtons = document.querySelectorAll('[data-mode]');
for (const button of modeButtons) {
  button.addEventListener('click', () => {
    mode = button.dataset.mode;
    for (const b of modeButtons) b.setAttribute('aria-pressed', String(b === button));
  });
}

/** Find the user. On opening, never move the map away from a route. */
function locate({ opening = false } = {}) {
  const otherwise = opening && !route.waypoints.length ? ` Showing ${C.CITY.name}.` : '';
  if (!window.isSecureContext || !navigator.geolocation) {
    toast(`Location only works on https or localhost.${otherwise}`);
    return;
  }
  if (!opening) toast('Finding your location…');
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      if (!opening) hideToast();
      map.locate(coords, !opening || !route.waypoints.length);
    },
    (error) => toast((error.code === error.PERMISSION_DENIED
      ? 'Location is blocked. Allow it in your browser settings.' : 'Your location could not be found.') + otherwise),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
  );
}
$('locate').addEventListener('click', () => locate());

// --- Legend, speed and theme ----------------------------------------------------
const legendRows = {};
const stripParts = {}; // one bar showing how much of the route has each slope
const ink = [];
for (const [slope, { label, range, color, dark }] of Object.entries(C.SLOPES)) {
  const row = document.createElement('li');
  row.innerHTML = '<i></i><span></span><span class="range"></span><b></b>';
  row.children[0].style.background = `var(--slope-${slope})`;
  row.children[1].textContent = label;
  row.children[2].textContent = range;
  $('legend').append(row);
  legendRows[slope] = row;
  stripParts[slope] = document.createElement('i');
  stripParts[slope].style.background = `var(--slope-${slope})`;
  stripParts[slope].hidden = true;
  $('strip').append(stripParts[slope]);
  ink.push([`--slope-${slope}`, color, dark ?? color]);
}

function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  for (const [name, light, darker] of ink) document.documentElement.style.setProperty(name, dark ? darker : light);
  document.querySelector('meta[name="theme-color"]').content = dark ? '#202224' : '#ffffff';
  $('theme').setAttribute('aria-pressed', String(dark));
}
setTheme(settings.dark ?? matchMedia('(prefers-color-scheme: dark)').matches);
$('theme').addEventListener('click', () => {
  settings.dark = document.documentElement.dataset.theme !== 'dark';
  setTheme(settings.dark);
  store.saveSettings(settings);
});

const validSpeed = (v) => v >= C.MIN_SPEED_KMH && v <= C.MAX_SPEED_KMH;
if (!validSpeed(settings.speed)) settings.speed = C.DEFAULT_SPEED_KMH;
$('speed').min = C.MIN_SPEED_KMH;
$('speed').max = C.MAX_SPEED_KMH;
$('speed').value = settings.speed;
$('speed').addEventListener('input', () => {
  const value = $('speed').valueAsNumber;
  if (!validSpeed(value)) return;
  settings.speed = value;
  store.saveSettings(settings);
  showTime();
});
$('speed').addEventListener('change', () => { $('speed').value = settings.speed; });

// --- Saved routes and export ----------------------------------------------------
function attempt(action) {
  try { return action(); } catch (error) { toast(error.message); return undefined; }
}

function showSaved() {
  const items = store.listRoutes().map(({ id, name, km: length }) => {
    const item = document.createElement('li');
    const button = (text, label, action, className = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = className;
      b.textContent = text;
      b.setAttribute('aria-label', label);
      b.addEventListener('click', action);
      item.append(b);
      return b;
    };
    const load = button('', `Load ${name}`, () => {
      const loaded = store.loadRoute(id, loader);
      if (!loaded) return;
      comparing = false; // a saved route needs no requests
      focus = 0;
      commit(loaded, name);
      map.fit(route, legs);
      setSheet(false);
      toast(`Loaded ${name}`, undo);
    }, 'load');
    const title = document.createElement('b');
    title.textContent = name;
    const size = document.createElement('small');
    size.textContent = Number.isFinite(length) ? `${length.toFixed(2)} km` : 'Distance incomplete';
    load.append(title, size);
    button('Rename', `Rename ${name}`, async () => {
      const next = await ask('New name for this route', 'Rename', name);
      if (!next || next === name) return;
      if (store.listRoutes().some((r) => r.name === next)) { toast(`You already have a route called ${next}.`); return; }
      attempt(() => store.renameRoute(id, next));
      if ($('route-name').value === name) $('route-name').value = next;
      showSaved();
    });
    button('Delete', `Delete ${name}`, () => {
      const restore = attempt(() => store.deleteRoute(id));
      showSaved();
      if (restore) toast(`Deleted ${name}`, () => { attempt(restore); showSaved(); });
    });
    return item;
  });
  $('saved').replaceChildren(...items);
}

$('save-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!legs.length) { toast('Add at least two points first.'); return; }
  const name = $('route-name').value.trim();
  if (!name) { toast('Give the route a name first.'); $('route-name').focus(); return; }
  if (store.listRoutes().some((r) => r.name === name)
    && await ask(`Replace the saved route “${name}”?`, 'Replace') === null) return;
  $('route-name').value = name;
  attempt(() => {
    store.saveRoute(name, route, loader, analysis ? analysis.total / 1000 : null);
    toast(analysis ? `Saved ${name}` : `Saved ${name}. Some legs are still missing.`);
  });
  showSaved();
});

$('export').addEventListener('click', () => {
  if (!analysis) return;
  const name = $('route-name').value.trim() || 'Cycling route';
  const url = URL.createObjectURL(new Blob([toGpx(name, analysis.path)], { type: 'application/gpx+xml' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: gpxFileName(name) });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  if (analysis.missingElevation) toast('Exported. Parts without elevation data have no heights.');
});

// --- Bottom sheet on phones -----------------------------------------------------
function setSheet(open) {
  $('panel').classList.toggle('open', open);
  if (!open) $('panel').scrollTop = 0;
  $('sheet-handle').setAttribute('aria-expanded', String(open));
  setText('sheet-label', open ? 'Hide details' : 'Show details');
}
let swipeFrom = null;
let swiped = false;
$('sheet-handle').addEventListener('pointerdown', (e) => {
  swipeFrom = e.clientY;
  swiped = false;
  $('sheet-handle').setPointerCapture(e.pointerId);
});
$('sheet-handle').addEventListener('pointermove', (e) => {
  if (swipeFrom === null || Math.abs(e.clientY - swipeFrom) < 24) return;
  setSheet(e.clientY < swipeFrom);
  swiped = true;
  swipeFrom = null;
});
$('sheet-handle').addEventListener('pointerup', () => { swipeFrom = null; });
$('sheet-handle').addEventListener('click', () => {
  if (!swiped) setSheet(!$('panel').classList.contains('open'));
  swiped = false;
});

// --- Start ----------------------------------------------------------------------
showSaved();
const draft = store.loadDraft(loader);
if (draft) {
  show(draft.route, draft.name);
  map.fit(route, legs);
} else {
  refresh();
}
locate({ opening: true });
