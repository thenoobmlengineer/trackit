import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../js/route.js';
import { toGpx, gpxFileName } from '../js/gpx.js';

const p = (n) => ({ lat: 24 + n / 100, lon: 67 });
const build = (...modes) => modes.reduce((r, m, i) => R.addWaypoint(r, p(i + 1), m), R.addWaypoint(R.emptyRoute(), p(0), 'road'));

test('each leg keeps its own mode through edits', () => {
  const r = build('road', 'straight', 'road');
  assert.deepEqual(r.modes, ['road', 'straight', 'road']);
  assert.deepEqual(R.insertWaypoint(r, 1, p(9)).modes, ['road', 'straight', 'straight', 'road']);
  assert.deepEqual(R.insertWaypoint(r, 1, p(9)).waypoints[2], p(9));
  assert.deepEqual(R.reverseRoute(build('road', 'straight')).modes, ['straight', 'road']);
});

test('deleting first, middle and last waypoints', () => {
  const r = build('road', 'straight', 'straight');
  assert.deepEqual(R.deleteWaypoint(r, 0).modes, ['straight', 'straight']);
  assert.deepEqual(R.deleteWaypoint(r, 1).modes, ['road', 'straight']);
  assert.deepEqual(R.deleteWaypoint(r, 2).modes, ['road', 'straight']);
  assert.deepEqual(R.deleteWaypoint(r, 3).modes, ['road', 'straight']);
  assert.deepEqual(R.deleteWaypoint(R.addWaypoint(R.emptyRoute(), p(0)), 0), R.emptyRoute());
});

test('a loop moves its start and finish together', () => {
  const loop = R.addWaypoint(build('road', 'road'), p(0), 'road');
  assert.ok(R.isLoop(loop));
  const moved = R.moveWaypoint(loop, 0, p(7));
  assert.deepEqual([moved.waypoints[0], moved.waypoints.at(-1)], [p(7), p(7)]);
  const opened = R.deleteWaypoint(loop, 0);
  assert.deepEqual(opened.waypoints, [p(0), p(1), p(2)]);
  assert.equal(opened.modes.length, 2);
});

test('deleting the turning point of an out-and-back leaves no zero-length leg', () => {
  const r = R.addWaypoint(build('road', 'road'), p(1), 'road'); // 0 1 2 1
  const after = R.deleteWaypoint(r, 2);
  assert.deepEqual(after, { waypoints: [p(0), p(1)], modes: ['road'] });
});

test('clicking the same spot twice adds nothing', () => {
  const r = build('road');
  assert.equal(R.addWaypoint(r, p(1), 'road'), r);
});

test('damaged stored routes are rejected', () => {
  for (const bad of [null, {}, { waypoints: [p(0), p(1)], modes: [] }, { waypoints: [{ lat: 'x', lon: 1 }], modes: [] }]) {
    assert.equal(R.parseRoute(bad), null);
  }
  assert.deepEqual(R.parseRoute(build('straight')), build('straight'));
});

test('GPX escapes names and leaves out unknown heights', () => {
  const gpx = toGpx('A & <B>', [[67, 24, 10], [67.1, 24.1, null]]);
  assert.match(gpx, /<name>A &amp; &lt;B&gt;<\/name>/);
  assert.match(gpx, /<trkpt lat="24.000000" lon="67.000000"><ele>10.0<\/ele><\/trkpt>/);
  assert.match(gpx, /lon="67.100000"><\/trkpt>/);
  assert.equal(gpxFileName('Sea View / loop!'), 'sea-view-loop.gpx');
  assert.equal(gpxFileName('///'), 'route.gpx');
});
