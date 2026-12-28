import test from 'node:test';
import assert from 'node:assert/strict';
import { createLegLoader } from '../js/legs.js';
import { fetchRoad, fetchStraight, straightPoints } from '../js/api.js';

const leg = (key, mode = 'road') => ({ key, mode, from: key, to: key });
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

function setup(road) {
  const calls = [];
  let active = 0;
  let peak = 0;
  const wrap = (fn) => async (key, _to, signal) => {
    calls.push(key);
    peak = Math.max(peak, ++active);
    try { await wait(5); return await fn(key, signal); } finally { active--; }
  };
  const loader = createLegLoader({
    fetchers: { road: wrap(road), straight: wrap(async () => ({ points: [[0, 0, 0]] })) },
    onChange() {}, debounce: 5, gap: 1,
  });
  return { loader, calls, peak: () => peak };
}

test('requests run one at a time and only for legs that changed', async () => {
  const { loader, calls, peak } = setup(async () => ({ points: [] }));
  loader.setLegs([leg('a')]);
  loader.setLegs([leg('a'), leg('b'), leg('c')]);
  await wait(80);
  assert.deepEqual(calls, ['a', 'b', 'c']);
  loader.setLegs([leg('a'), leg('x'), leg('c')]);
  await wait(40);
  assert.deepEqual(calls, ['a', 'b', 'c', 'x']);
  assert.equal(peak(), 1);
});

test('one bad leg fails alone; a server failure stops the queue until retry', async () => {
  let down = false;
  const { loader, calls } = setup(async (key) => {
    if (down) throw Object.assign(new Error('down'), { serverDown: true });
    if (key === 'bad') throw new Error('no road');
    return { points: [] };
  });
  loader.setLegs([leg('bad'), leg('b')]);
  await wait(50);
  assert.equal(loader.get('bad').error, 'no road');
  assert.equal(loader.get('b').status, 'ready');
  down = true;
  loader.setLegs([leg('p'), leg('q'), leg('s', 'straight')]);
  await wait(50);
  assert.deepEqual(calls, ['bad', 'b', 'p', 's'], 'q is not sent to a failing server');
  assert.equal(loader.get('q').status, 'failed');
  down = false;
  loader.retry();
  await wait(50);
  assert.equal(loader.get('p').status, 'ready');
  assert.equal(loader.get('q').status, 'ready');
});

test('a leg that is no longer wanted is cancelled, not reported as failed', async () => {
  const { loader } = setup((key, signal) => (key === 'slow'
    ? new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); })
    : Promise.resolve({ points: [] })));
  loader.setLegs([leg('slow')]);
  await wait(30);
  loader.setLegs([leg('new')]);
  await wait(40);
  assert.equal(loader.get('new').status, 'ready');
  assert.equal(loader.get('slow').status, 'pending');
});

const from = { lat: 24.86, lon: 67.01 };
const to = { lat: 24.87, lon: 67.02 };
const withFetch = async (reply, run) => {
  const original = globalThis.fetch;
  globalThis.fetch = reply;
  try { return await run(new AbortController().signal); } finally { globalThis.fetch = original; }
};

test('BRouter answers and errors are handled', async () => {
  const error = await withFetch(async () => new Response('from-position not mapped in existing datafile', { status: 400 }),
    (s) => fetchRoad(from, to, s).catch((e) => e));
  assert.match(error.message, /no mapped road/);
  assert.equal(error.serverDown, false);
  const busy = await withFetch(async () => new Response('', { status: 503 }), (s) => fetchRoad(from, to, s).catch((e) => e));
  assert.equal(busy.serverDown, true);
  const junk = await withFetch(async () => new Response('{}'), (s) => fetchRoad(from, to, s).catch((e) => e));
  assert.match(junk.message, /unreadable/);
});

test('straight legs respect the API limit and survive an elevation failure', async () => {
  assert.equal(straightPoints(from, { lat: 26, lon: 68 }).length, 100);
  assert.equal(straightPoints(from, { lat: 24.8601, lon: 67.01 }).length, 2);
  const leg = await withFetch(async () => { throw new TypeError('network'); }, (s) => fetchStraight(from, to, s));
  assert.ok(leg.elevationError);
  assert.ok(leg.points.every((p) => p[2] === null));
});

test('alternatives load after the route, without repeats', async () => {
  const { loader, calls } = setup(async () => ({ points: [] }));
  loader.setLegs([leg('a'), leg('b')], [leg('a'), leg('a1', 'road')]);
  await wait(60);
  assert.deepEqual(calls, ['a', 'b', 'a1']);
});
