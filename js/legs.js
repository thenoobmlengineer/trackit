// Loads leg geometry: one request at a time, only for legs that need it.
import * as C from './config.js';

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function createLegLoader({ fetchers, onChange, debounce = C.REQUEST_DEBOUNCE_MS, gap = C.REQUEST_GAP_MS }) {
  const cache = new Map(); // key -> { points, snap?, elevationError? }
  const failures = new Map(); // key -> message
  let wanted = []; // most urgent first
  let current = null; // { key, controller }
  let timer = 0;
  let running = false;

  const needsLoading = (leg) => !cache.has(leg.key) && !failures.has(leg.key);

  async function pump() {
    if (running) return;
    running = true;
    try {
      for (let leg; (leg = wanted.find(needsLoading));) {
        const controller = new AbortController();
        current = { key: leg.key, controller };
        try {
          remember(leg.key, await fetchers[leg.mode](leg.from, leg.to, controller.signal));
        } catch (error) {
          if (!controller.signal.aborted) {
            failures.set(leg.key, error.message);
            // Don't queue more requests at a server that is not coping.
            if (error.serverDown) {
              for (const other of wanted) {
                if ((other.mode === 'straight') === (leg.mode === 'straight') && needsLoading(other)) failures.set(other.key, error.message);
              }
            }
          }
        }
        current = null;
        onChange();
        await sleep(gap);
      }
    } finally {
      running = false;
    }
  }

  function remember(key, leg) {
    cache.delete(key);
    cache.set(key, leg);
    for (const old of cache.keys()) {
      if (cache.size <= C.CACHE_MAX_LEGS) break;
      if (!wanted.some((w) => w.key === old)) cache.delete(old);
    }
  }

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(pump, delay);
  }

  return {
    /** Tell the loader which legs the route has now, plus extras to load after them. */
    setLegs(routeLegs, extras = []) {
      const legs = [...routeLegs, ...extras];
      wanted = legs;
      for (const key of failures.keys()) if (!legs.some((l) => l.key === key)) failures.delete(key);
      if (current && !legs.some((l) => l.key === current.key)) current.controller.abort();
      if (legs.some(needsLoading)) schedule(debounce);
    },
    /** Try failed legs, and straight legs without elevation, once more. */
    retry() {
      for (const { key } of wanted) {
        failures.delete(key);
        if (cache.get(key)?.elevationError) cache.delete(key);
      }
      schedule(0);
      onChange();
    },
    get(key) {
      if (cache.has(key)) return { status: 'ready', ...cache.get(key) };
      if (failures.has(key)) return { status: 'failed', error: failures.get(key) };
      return { status: 'pending' };
    },
    remember,
  };
}
