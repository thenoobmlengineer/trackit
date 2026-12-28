import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseRoute } from '../js/analysis.js';
import { climbPerKm, compareRoutes, departure, distinctOptions } from '../js/compare.js';
import * as R from '../js/route.js';

const DEG = 111195;
// North along the meridian, bulging `side` metres to the east in the middle.
const road = (length, grade, side = 0) => analyseRoute([Array.from({ length: 101 }, (_, i) => {
  const d = (length * i) / 100;
  const east = i > 10 && i < 90 ? side : 0;
  return [73 + east / (DEG * Math.cos((33.7 * Math.PI) / 180)), 33.7 + d / DEG, 500 + (d * grade) / 100];
})]);

test('finds the shortest, least steep and steepest', () => {
  const result = compareRoutes([road(5000, 2), road(6000, 1), road(5500, 4)]);
  assert.deepEqual(result, { shortest: 0, leastSteep: 1, steepest: 2, similar: false });
});

test('tiny differences are not called steepest or shortest', () => {
  assert.deepEqual(compareRoutes([road(5000, 2), road(5010, 2.02)]),
    { shortest: null, leastSteep: null, steepest: null, similar: true });
});

test('one route, flat routes and missing elevation do not break the comparison', () => {
  assert.equal(compareRoutes([]).shortest, null);
  assert.equal(compareRoutes([road(5000, 2)]).steepest, null);
  assert.equal(compareRoutes([road(5000, 0), road(6000, 0)]).similar, true);
  assert.equal(climbPerKm(road(5000, NaN)), null);
  const missing = compareRoutes([road(5000, NaN), road(6000, 2)]);
  assert.deepEqual(missing, { shortest: 0, leastSteep: null, steepest: null, similar: false });
});

test('near-identical options are hidden', () => {
  const options = [road(5000, 1), road(5000, 1, 10), road(5000, 1, 300)].map((analysis, id) => ({ id, analysis }));
  assert.deepEqual(distinctOptions(options).map((o) => o.id), [0, 2]);
  assert.ok(departure(options[2].analysis, options[0].analysis).share > 0.7);
});

test('a chosen alternative is kept, but reset when its leg changes', () => {
  const p = (n) => ({ lat: 33.7 + n / 100, lon: 73 });
  const r = { waypoints: [p(0), p(1), p(2), p(3)], modes: ['road1', 'road2', 'straight'] };
  assert.deepEqual(R.parseRoute(JSON.parse(JSON.stringify(r))), r);
  assert.deepEqual(R.moveWaypoint(r, 0, p(9)).modes, ['road', 'road2', 'straight']);
  assert.deepEqual(R.insertWaypoint(r, 1, p(9)).modes, ['road1', 'road', 'road', 'straight']);
  assert.deepEqual(R.deleteWaypoint(r, 1).modes, ['road', 'straight']);
  assert.deepEqual(R.parseRoute({ ...r, modes: ['road9', 'x', 'straight'] }).modes, ['road', 'road', 'straight']);
});
