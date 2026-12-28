import test from 'node:test';
import assert from 'node:assert/strict';
import {
  haversine, mergeLegs, analyseRoute, alignElevations, classifyGrade, readingAt, slicePath,
  cumulativeDistances, climbAndDescent, fixLegEnds, ridingMinutes,
} from '../js/analysis.js';

const M_PER_DEG = (Math.PI / 180) * 6371008.8;
// A path due north. heightAt(distance in m) gives each point's elevation.
const line = (length, heightAt, step = 10) => {
  const n = Math.round(length / step);
  return Array.from({ length: n + 1 }, (_, i) => [67, 24 + (i * step) / M_PER_DEG, heightAt(i * step)]);
};
const close = (actual, expected, tolerance, what) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what ?? 'value'}: ${actual}, expected ${expected} ± ${tolerance}`);
const noBadNumbers = (value) => JSON.stringify(value, (_, v) => {
  if (typeof v === 'number') assert.ok(Number.isFinite(v), 'found NaN or Infinity');
  return v;
});
function invariants(a) {
  noBadNumbers(a);
  const sum = Object.values(a.lengths).reduce((x, y) => x + y, 0);
  close(sum, a.sections.length ? a.total : 0, 1e-6, 'sections cover the route');
  if (a.total >= 100 && !a.missingElevation) {
    for (const s of a.sections) assert.ok(s.d1 - s.d0 >= 100 - 1e-6, `short section ${s.d1 - s.d0}`);
  }
}

test('haversine: one degree of latitude', () => close(haversine([0, 0], [0, 1]), 111195, 1));

test('flat route', () => {
  const a = analyseRoute([line(3000, () => 12)]);
  invariants(a);
  close(a.total, 3000, 0.01);
  assert.equal(a.climb, 0);
  assert.equal(a.descent, 0);
  assert.equal(a.steepest, null);
  close(a.lengths.flat, 3000, 0.01);
});

test('steady 5% climb keeps its grade right to both ends', () => {
  const a = analyseRoute([line(2000, (d) => 100 + d * 0.05)]);
  invariants(a);
  for (const s of a.sections) close(s.grade, 5, 0.001, 'grade');
  close(a.climb, 100, 0.01, 'climb');
  assert.equal(a.descent, 0);
  close(a.lengths.up, 2000, 0.01);
  assert.ok(a.sections.every((s) => s.slope === 'up'), 'exactly 5% is a climb, not steep');
});

test('climb then descent', () => {
  const a = analyseRoute([line(2000, (d) => (d <= 1000 ? d * 0.06 : 60 - (d - 1000) * 0.03))]);
  invariants(a);
  close(a.climb, 60, 1.5, 'climb');
  close(a.descent, 30, 1.5, 'descent');
  close(a.steepest.grade, 6, 0.01, 'steepest');
  assert.equal(a.sections[0].slope, 'steepUp');
  assert.equal(a.sections.at(-1).slope, 'down');
});

test('noisy flat data does not become hills', () => {
  let seed = 7; // deterministic noise, ±1.5 m
  const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 3; };
  const a = analyseRoute([line(5000, () => 20 + noise())]);
  invariants(a);
  assert.equal(a.climb, 0);
  assert.equal(a.descent, 0);
  assert.ok(a.lengths.flat / a.total > 0.9, `only ${a.lengths.flat} m flat`);
  assert.equal(a.bySlope.steepUp + a.bySlope.steepDown, 0);
});

test('all elevation missing', () => {
  for (const missing of [null, undefined, NaN]) {
    const a = analyseRoute([line(1000, () => missing)]);
    invariants(a);
    close(a.total, 1000, 0.01);
    assert.equal(a.hasElevation, false);
    assert.equal(a.climb, 0);
    close(a.lengths.unknown, 1000, 0.01);
    assert.equal(readingAt(a, 500).ele, null);
  }
});

test('a short elevation gap is bridged, a long one is marked unknown', () => {
  const short = analyseRoute([line(2000, (d) => (d > 900 && d < 1000 ? null : d * 0.03))]);
  invariants(short);
  assert.equal(short.missingElevation, false);
  close(short.climb, 60, 0.01);
  const long = analyseRoute([line(3000, (d) => (d > 1000 && d < 2000 ? null : d * 0.03))]);
  invariants(long);
  assert.equal(long.missingElevation, true);
  close(long.lengths.unknown, 1000, 50);
  close(long.climb, 60, 2, 'the unknown part is not counted');
});

test('two-point route, normal and very short', () => {
  const normal = analyseRoute([[[67, 24, 10], [67, 24 + 200 / M_PER_DEG, 16]]]);
  invariants(normal);
  close(normal.total, 200, 0.01);
  close(normal.steepest.grade, 3, 0.01);
  const tiny = analyseRoute([[[67, 24, 10], [67, 24 + 8 / M_PER_DEG, 16]]]);
  invariants(tiny);
  close(tiny.total, 8, 0.01);
  assert.equal(tiny.sections[0].grade, null, 'too short to give a meaningful grade');
});

test('degenerate input', () => {
  for (const legs of [[], [[]], [[[67, 24, 5]]], [[[67, 24, 5], [67, 24, 9]]]]) {
    const a = analyseRoute(legs);
    invariants(a);
    assert.equal(a.total, 0);
    assert.equal(readingAt(a, 0), null);
  }
});

test('section rules hold for awkward lengths', () => {
  for (const length of [50, 99, 101, 119, 120, 199, 201, 1234, 1990, 2000]) {
    invariants(analyseRoute([line(length, (d) => Math.sin(d / 80) * 5, 1)]));
  }
});

test('merging legs removes the duplicate join and keeps its height', () => {
  const merged = mergeLegs([[[0, 0, 1], [0, 0.01, null]], [[0, 0.01, 7], [0, 0.02, 3]]]);
  assert.deepEqual(merged, [[0, 0, 1], [0, 0.01, 7], [0, 0.02, 3]]);
});

test('grade class boundaries', () => {
  const cases = [[5.1, 'steepUp'], [5, 'up'], [1.6, 'up'], [1.5, 'flat'], [0, 'flat'], [-1.5, 'flat'],
    [-1.6, 'down'], [-5, 'down'], [-5.1, 'steepDown'], [NaN, 'unknown'], [null, 'unknown']];
  for (const [grade, slope] of cases) assert.equal(classifyGrade(grade), slope, String(grade));
});

test('wobbles under 3 m are ignored but real climbs count in full', () => {
  const s = (heights) => heights.map((ele, d) => ({ d, ele }));
  assert.deepEqual(climbAndDescent(s([0, 2, 0, 2, 0])), { climb: 0, descent: 0 });
  assert.deepEqual(climbAndDescent(s([0, 5, 4, 10, 9])), { climb: 10, descent: 0 });
  assert.deepEqual(climbAndDescent(s([10, 0, 1, 8])), { climb: 8, descent: 10 });
});

test('straight legs are shifted to meet road legs, without a false step', () => {
  const at = (from, to, ele) => [[67, 24 + from / M_PER_DEG, ele], [67, 24 + to / M_PER_DEG, ele]];
  const legs = [
    { mode: 'road', points: at(0, 500, 100) },
    { mode: 'straight', points: at(500, 1000, 108) },
    { mode: 'road', points: at(1000, 1500, 100) },
  ];
  assert.ok(analyseRoute(legs.map((l) => l.points)).climb > 5, 'unaligned data has the false step');
  const fixed = analyseRoute(alignElevations(legs));
  assert.equal(fixed.climb, 0);
  assert.equal(legs[1].points[0][2], 108, 'input is not modified');
});

test('slicePath covers exactly the requested part', () => {
  const path = line(1000, () => 0, 300);
  const cum = cumulativeDistances(path);
  const piece = cumulativeDistances(slicePath(path, cum, 100, 750));
  close(piece.at(-1), 650, 0.01);
});

test('riding time', () => {
  assert.equal(ridingMinutes(15000, 15), 60);
  for (const bad of [0, -3, NaN]) assert.equal(ridingMinutes(1000, bad), null);
});

test('false height jumps at the ends of a road leg are limited', () => {
  // Heights as really returned by BRouter near Pir Sohawa: +20 m in the last 4 m.
  const at = (d, ele) => [73, 33 + d / M_PER_DEG, ele];
  const real = [at(0, 742), at(26, 747.75), at(61, 753.5), at(65, 773.75)];
  const fixed = fixLegEnds(real);
  close(fixed.at(-1)[2], 754.1, 0.01);
  assert.equal(real.at(-1)[2], 773.75, 'input is not modified');
  const gentle = [at(0, 10), at(50, 12), at(100, 13)];
  assert.deepEqual(fixLegEnds(gentle), gentle);
  const gap = [at(0, null), at(5, 12), at(10, null)];
  assert.deepEqual(fixLegEnds(gap), gap);
});
