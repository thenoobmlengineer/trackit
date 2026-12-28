// Elevation chart: an SVG area coloured by slope, with a cursor.
import { mergeStretches, readingAt } from './analysis.js';

const NS = 'http://www.w3.org/2000/svg';
const PAD = { left: 46, right: 14, top: 10, bottom: 22 };
const MIN_HEIGHT_RANGE_M = 30; // so that flat routes look flat

function el(name, attributes, parent, text) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  parent?.append(node);
  return node;
}

/** A round step giving at most `count` intervals over `range`. */
function niceStep(range, count) {
  const raw = range / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].find((m) => m * power >= raw) * power;
}

export function createChart(host, { onCursor }) {
  const svg = el('svg', {}, host);
  let analysis = null;
  let cursor = null; // distance in metres
  let scale = null;
  let cursorNodes = null;

  function draw() {
    svg.replaceChildren();
    scale = null;
    const { width, height } = host.getBoundingClientRect();
    if (!analysis || width < 100 || height < 60) return;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const { samples, sections, total } = analysis;
    const heights = samples.map((s) => s.ele).filter((e) => e !== null);
    if (!heights.length || !(total > 0)) return;

    let low = Math.min(...heights);
    let high = Math.max(...heights);
    const spare = Math.max(0, MIN_HEIGHT_RANGE_M - (high - low)) / 2;
    const yStep = niceStep(high - low + 2 * spare, height < 130 ? 2 : 4);
    low = Math.floor((low - spare) / yStep) * yStep;
    high = Math.ceil((high + spare) / yStep) * yStep;
    const bottom = height - PAD.bottom;
    const x = (d) => PAD.left + (d / total) * (width - PAD.left - PAD.right);
    const y = (e) => bottom - ((e - low) / (high - low)) * (bottom - PAD.top);
    scale = { x, y, width, bottom };

    for (let e = low; e <= high + 1e-6; e += yStep) {
      el('line', { class: 'grid', x1: PAD.left, x2: width - PAD.right, y1: y(e), y2: y(e) }, svg);
      el('text', { class: 'tick', x: PAD.left - 6, y: y(e) + 4, 'text-anchor': 'end' }, svg, `${Math.round(e)} m`);
    }
    const km = total / 1000;
    const xStep = niceStep(km, Math.max(2, Math.floor(width / 90)));
    const digits = Math.max(0, -Math.floor(Math.log10(xStep) + 1e-9));
    for (let i = 0; i * xStep <= km + 1e-9; i++) {
      const at = x(i * xStep * 1000);
      if (at > width - 24) break;
      el('text', { class: 'tick', x: at, y: height - 5, 'text-anchor': i ? 'middle' : 'start' }, svg,
        `${(i * xStep).toFixed(digits)}${i ? '' : ' km'}`);
    }

    // The outline of the samples between two distances.
    const outline = (d0, d1) => {
      const inner = samples.filter((s) => s.d > d0 && s.d < d1);
      const edge = (d) => ({ d, ele: readingAt(analysis, d).ele });
      return [edge(d0), ...inner, edge(d1)].filter((s) => s.ele !== null)
        .map((s) => `${x(s.d).toFixed(1)},${y(s.ele).toFixed(1)}`);
    };
    for (const { d0, d1, slope } of mergeStretches(sections)) {
      const color = `var(--slope-${slope})`; // set in app.js, differs in dark mode
      const top = outline(d0, d1);
      if (slope === 'unknown' || top.length < 2) {
        el('rect', { x: x(d0), y: PAD.top, width: x(d1) - x(d0), height: bottom - PAD.top, style: `fill:${color}`, opacity: 0.25 }, svg);
        continue;
      }
      el('polygon', { points: `${x(d0)},${bottom} ${top.join(' ')} ${x(d1)},${bottom}`, style: `fill:${color}`, opacity: 0.55 }, svg);
      el('polyline', { points: top.join(' '), style: `fill:none;stroke:${color}`, 'stroke-width': 2.5, 'stroke-linejoin': 'round' }, svg);
    }
    cursorNodes = el('g', { class: 'cursor', visibility: 'hidden' }, svg);
    el('line', { y1: PAD.top, y2: bottom }, cursorNodes);
    el('circle', { r: 5 }, cursorNodes);
    placeCursor();
  }

  function placeCursor() {
    const reading = cursor === null || !scale ? null : readingAt(analysis, cursor);
    if (scale) {
      cursorNodes.setAttribute('visibility', reading ? 'visible' : 'hidden');
      if (reading) {
        const [line, dot] = cursorNodes.children;
        const at = scale.x(reading.d);
        line.setAttribute('x1', at);
        line.setAttribute('x2', at);
        dot.setAttribute('cx', at);
        dot.setAttribute('cy', reading.ele === null ? scale.bottom : scale.y(reading.ele));
      }
    }
    onCursor(reading);
  }

  function setCursor(d) {
    cursor = d;
    placeCursor();
  }

  const follow = (e) => {
    if (!scale) return;
    const left = PAD.left;
    const t = (e.clientX - host.getBoundingClientRect().left - left) / (scale.width - left - PAD.right);
    setCursor(Math.min(1, Math.max(0, t)) * analysis.total);
  };
  host.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') host.setPointerCapture(e.pointerId); follow(e); });
  host.addEventListener('pointermove', follow);
  // After a touch the reading stays, so it can be read with the finger lifted.
  host.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') setCursor(null); });
  host.addEventListener('blur', () => setCursor(null));
  host.addEventListener('keydown', (e) => {
    if (!scale) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, PageDown: 10, PageUp: -10 }[e.key];
    if (step) {
      e.preventDefault();
      setCursor(Math.min(analysis.total, Math.max(0, (cursor ?? 0) + step * Math.max(20, analysis.total / 100))));
    } else if (e.key === 'Escape') setCursor(null);
  });
  new ResizeObserver(draw).observe(host);

  return {
    update(next) {
      analysis = next;
      cursor = null;
      draw();
      if (!scale) onCursor(null);
    },
  };
}
