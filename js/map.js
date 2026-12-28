// Everything drawn on the Leaflet map, and the gestures on it.
/* global L */
import * as C from './config.js';
import { positionAt, slicePath, mergeStretches } from './analysis.js';
import { isLoop } from './route.js';

const toLatLngs = (points) => points.map(([lon, lat]) => [lat, lon]);

export function createMapView(element, handlers) {
  const map = L.map(element, { doubleClickZoom: false, zoomControl: false })
    .setView([C.CITY.lat, C.CITY.lon], C.CITY.zoom);
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      + ' | Routing <a href="https://brouter.de">BRouter</a>'
      + ' | Elevation <a href="https://open-meteo.com">Open-Meteo</a>',
  }).addTo(map);
  map.createPane('arrows').style.zIndex = 450;
  map.getPane('arrows').style.pointerEvents = 'none';

  const routeLayer = L.layerGroup().addTo(map);
  const arrowLayer = L.layerGroup().addTo(map);
  const markerLayer = L.layerGroup().addTo(map);
  const preview = L.polyline([], { color: '#111827', weight: 3, dashArray: '4 7', interactive: false }).addTo(map);
  map.createPane('spot').style.zIndex = 650; // above arrows and waypoints
  map.getPane('spot').style.pointerEvents = 'none';
  const spot = L.marker([0, 0], {
    pane: 'spot', interactive: false, keyboard: false,
    icon: L.divIcon({ className: 'spot', html: '<i></i>', iconSize: [24, 24] }),
  });
  let me = null;
  let chunks = [];
  let ignoreClicksUntil = 0;

  const point = (latlng) => {
    const { lat, lng } = latlng.wrap();
    return { lat: +lat.toFixed(6), lon: +lng.toFixed(6) };
  };

  map.on('click', (e) => { if (Date.now() > ignoreClicksUntil) handlers.onAdd(point(e.latlng)); });
  map.on('zoomend moveend', drawArrows);
  new ResizeObserver(() => map.invalidateSize({ pan: false })).observe(element);

  // --- Dragging the route line ------------------------------------------------
  // Mouse: press and drag. Touch: hold briefly first, so panning still works.
  function makeDraggable(line, leg) {
    line.getElement()?.addEventListener('pointerdown', (down) => {
      if (down.button !== 0 || !down.isPrimary) return;
      const touch = down.pointerType !== 'mouse';
      let ghost = null;
      let armed = !touch;
      const start = [down.clientX, down.clientY];
      const latLngOf = (e) => map.mouseEventToLatLng(e);
      const begin = (e) => {
        ghost = L.marker(latLngOf(e), { icon: waypointIcon('ghost', ''), interactive: false }).addTo(map);
      };
      const hold = touch && setTimeout(() => {
        armed = true;
        map.dragging.disable();
        begin(down);
        navigator.vibrate?.(15);
      }, C.LONG_PRESS_MS);
      if (!touch) map.dragging.disable();

      const move = (e) => {
        if (e.pointerId !== down.pointerId) return;
        const far = Math.hypot(e.clientX - start[0], e.clientY - start[1]) > (touch ? 8 : 4);
        if (!armed) { if (far) finish(); return; }
        if (!ghost) { if (!far) return; begin(e); }
        const at = latLngOf(e);
        ghost.setLatLng(at);
        preview.setLatLngs([[leg.from.lat, leg.from.lon], at, [leg.to.lat, leg.to.lon]]);
      };
      const secondFinger = (e) => { if (e.pointerId !== down.pointerId) finish(); };
      const finish = () => {
        clearTimeout(hold);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', finish);
        window.removeEventListener('pointerdown', secondFinger, true);
        map.dragging.enable();
        preview.setLatLngs([]);
        ghost?.remove();
      };
      const up = (e) => {
        if (e.pointerId !== down.pointerId) return;
        const dropped = ghost;
        finish();
        if (dropped) {
          ignoreClicksUntil = Date.now() + 400;
          handlers.onInsert(leg.index, point(dropped.getLatLng()));
        }
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', finish);
      setTimeout(() => { if (armed || hold) window.addEventListener('pointerdown', secondFinger, true); });
    });
  }

  function waypointIcon(kind, text) {
    return L.divIcon({ className: 'waypoint', html: `<span class="dot ${kind}">${text}</span>`, iconSize: [44, 44] });
  }

  // --- Drawing ----------------------------------------------------------------
  function drawWaypoints(route) {
    markerLayer.clearLayers();
    const { waypoints } = route;
    const loop = isLoop(route);
    const shown = loop ? waypoints.slice(0, -1) : waypoints;
    shown.forEach((w, i) => {
      const last = i === waypoints.length - 1 && i > 0;
      const kind = i === 0 ? 'start' : last ? 'finish' : '';
      const role = i === 0 ? (loop ? 'Start and finish' : 'Start') : last ? 'Finish' : `Point ${i + 1}`;
      const marker = L.marker([w.lat, w.lon], {
        icon: waypointIcon(kind, i === 0 ? (loop ? '⟲' : 'S') : last ? 'F' : i + 1),
        draggable: true, autoPan: true, alt: role,
        title: `${role}: drag to move, click to ${loop && i === 0 ? 'open the loop' : 'delete'}`,
      });
      const neighbours = [waypoints[i - 1] ?? (loop ? waypoints.at(-2) : null), waypoints[i + 1]];
      marker.on('drag', () => {
        const at = marker.getLatLng();
        preview.setLatLngs(neighbours.filter(Boolean).map((n) => [[n.lat, n.lon], at]));
      });
      marker.on('dragend', () => {
        preview.setLatLngs([]);
        ignoreClicksUntil = Date.now() + 300;
        handlers.onMove(i, point(marker.getLatLng()));
      });
      marker.on('click', () => { if (Date.now() > ignoreClicksUntil) handlers.onDelete(i); });
      marker.addTo(markerLayer);
    });
  }

  function drawRoute(legs, options) {
    routeLayer.clearLayers();
    const add = (latlngs, options) => L.polyline(latlngs, { interactive: false, lineCap: 'round', ...options }).addTo(routeLayer);
    const ends = (leg) => [[leg.from.lat, leg.from.lon], [leg.to.lat, leg.to.lon]];

    // Routes that could be chosen instead: under the route, clickable.
    for (const option of options) {
      const latlngs = toLatLngs(option.path);
      add(latlngs, { color: '#fff', weight: 9, opacity: 0.9 });
      add(latlngs, { color: '#5b6b8c', weight: 5, opacity: 0.85, dashArray: '10 7', lineCap: 'butt' });
      const choose = (e) => { L.DomEvent.stop(e); if (Date.now() > ignoreClicksUntil) handlers.onChoose(option.mode); };
      add(latlngs, { interactive: true, opacity: 0, weight: 24, className: 'option-hit' }).on('click', choose);
      const label = L.divIcon({ className: 'option-label', html: '<span></span>', iconSize: [0, 0] });
      const marker = L.marker([option.label.lat, option.label.lon], { icon: label, title: 'Use this route', alt: option.text });
      marker.on('click', choose).addTo(routeLayer);
      marker.getElement().firstChild.textContent = option.text;
    }

    for (const { path } of chunks) add(toLatLngs(path), { color: '#fff', weight: 10, opacity: 0.95 });
    for (const { path, cum, sections } of chunks) {
      for (const s of mergeStretches(sections)) {
        add(toLatLngs(slicePath(path, cum, s.d0, s.d1)), { color: C.SLOPES[s.slope].color, weight: 6, lineCap: 'butt' });
      }
    }
    for (const leg of legs) {
      if (leg.status === 'ready' && leg.mode === 'straight') {
        add(toLatLngs(leg.points), { color: '#fff', weight: 2, dashArray: '2 9' });
      }
      if (leg.status !== 'ready') {
        const failed = leg.status === 'failed';
        add(ends(leg), { color: failed ? '#c2185b' : '#374151', weight: 4, dashArray: failed ? '2 9' : '8 9' });
      }
      const hit = add(leg.status === 'ready' && leg.points.length > 1 ? toLatLngs(leg.points) : ends(leg), {
        interactive: true, bubblingMouseEvents: true, opacity: 0, weight: 26, className: 'route-hit',
      });
      makeDraggable(hit, leg);
    }
    drawArrows();
  }

  function drawArrows() {
    arrowLayer.clearLayers();
    const bounds = map.getBounds().pad(0.05);
    const { lat } = map.getCenter();
    const metresPerPixel = (40075017 * Math.cos((lat * Math.PI) / 180)) / 2 ** (map.getZoom() + 8);
    let count = 0;
    for (const { path, cum, total } of chunks) {
      const spacing = Math.max(C.ARROW_SPACING_PX * metresPerPixel, total / 2000);
      for (let d = Math.min(spacing, total) / 2; d < total && count < C.MAX_ARROWS; d += spacing) {
        const at = positionAt(path, cum, d);
        if (!bounds.contains([at.lat, at.lon])) continue;
        L.marker([at.lat, at.lon], {
          pane: 'arrows', interactive: false, keyboard: false,
          icon: L.divIcon({
            className: 'arrow', iconSize: [20, 20],
            html: `<svg viewBox="0 0 18 18" style="transform:rotate(${at.bearing.toFixed(0)}deg)">`
              + `<path d="M9 1.5 16 15.5 9 12 2 15.5Z" fill="#fff" stroke="#14202a" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
          }),
        }).addTo(arrowLayer);
        count++;
      }
    }
  }

  return {
    /** options: [{ mode, path, text, label }], the alternatives not in use. */
    render(route, legs, analyses, options) {
      chunks = analyses;
      drawRoute(legs, options);
      drawWaypoints(route);
    },
    showSpot({ lat, lon }, slope) {
      spot.setLatLng([lat, lon]).addTo(map);
      spot.getElement().firstChild.style.background = C.SLOPES[slope].color;
    },
    hideSpot: () => spot.remove(),
    fit(route, legs) {
      const all = [...route.waypoints.map((w) => [w.lat, w.lon]), ...legs.flatMap((l) => toLatLngs(l.points ?? []))];
      if (!all.length) return;
      // The chart may just have appeared. Resizing during a zoom animation
      // misplaces the layers, so settle the size first and don't animate.
      map.invalidateSize({ pan: false });
      map.fitBounds(all, { padding: [40, 40], maxZoom: 16, animate: false });
    },
    /** Show the user's position, and centre on it unless `centre` is false. */
    locate({ latitude, longitude, accuracy }, centre = true) {
      me?.remove();
      me = L.layerGroup([
        L.circle([latitude, longitude], { radius: accuracy, weight: 1, color: '#1a73e8', fillOpacity: 0.12, interactive: false }),
        L.circleMarker([latitude, longitude], { radius: 7, weight: 3, color: '#fff', fillColor: '#1a73e8', fillOpacity: 1, interactive: false }),
      ]).addTo(map);
      // A rough position (common on computers) gets a wider view.
      if (centre) map.setView([latitude, longitude], accuracy > 1000 ? 13 : Math.max(map.getZoom(), 15));
    },
  };
}
