# Trackit

Plan a cycling route by clicking on a map. Trackit shows the distance, colours
the uphill and downhill parts, and exports the route as GPX. It is free, needs no
account or API key, and has no build step.

## Run it

```bash
python3 -m http.server 8000
```

Run that in this folder, then open <http://localhost:8000>. Opening `index.html`
directly (`file://`) does not work: browsers block the JavaScript modules, and
OpenStreetMap can refuse map tiles.

You need an internet connection for the map, the routing and the Leaflet library.

## Use it

| To do this | Do this |
|---|---|
| Add a point | Click the map |
| Move a point | Drag it |
| Delete a point | Click it (Undo brings it back) |
| Add a point in the middle | Drag the route line. On a touch screen, hold the line briefly first |
| Cross a street missing from the map | Choose **Straight line** before adding the point |
| Read the slope at a spot | Move along the chart, or use the arrow keys on it |

### Compare routes

When you add or move a point, Trackit suggests up to three routes for that leg.
The others appear as dashed lines; click a line, its label or its card to use it.
Each card shows distance, climb and maximum slope, and marks the shortest, least
steep and steepest route. The bars compare metres climbed per km. With several legs, the ‹ › buttons switch between them.

"Steep" here means metres climbed per km over the whole leg. The maximum slope is
a poor way to rank routes, because they often share the same steepest ramp. If the
routes hardly differ, Trackit says so instead of naming a winner. Nearly identical
routes are hidden, so having only one or two choices is normal. Moving a point
returns its legs to the best route (A).

Each leg remembers whether it follows roads or is a straight line. Straight legs
have a dotted centre line. On a loop, the start marker (⟲) is also the finish;
clicking it opens the loop.

Saved routes stay in this browser only. Clearing site data deletes them, so
export a GPX file of any route you want to keep.

## Change the city or the calculations

Everything adjustable is in [`js/config.js`](js/config.js).

The map opens at your current location; the browser asks for permission the first
time. If location is blocked or unavailable it opens on `CITY`, the first constant
(now Islamabad). If you left a route unfinished, the map opens on that route and
only marks where you are.

## Host it free on GitHub Pages

1. Create a GitHub repository and push this folder to its `main` branch.
   On a free account the repository must be public.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, then `main`
   and `/ (root)`, and save.
4. After a minute or two the app is at `https://<user>.github.io/<repository>/`.

Your saved routes are not uploaded. Finding your location needs `https` or
`localhost`, so it works on GitHub Pages but not when a phone opens your
computer's address over plain `http`.

## How accurate is it?

**Distance** is good. On five test routes it was within 0.2% of BRouter's own
length. If a leg fails to load, the total is marked incomplete.

**Elevation is approximate.** Use it to compare routes and spot real hills, not
to judge a single short ramp.

- Heights come from satellite terrain models with cells roughly 30–90 m wide.
  Short ramps and dips can be missed or flattened.
- The models describe the ground, not the road. Bridges, flyovers, underpasses,
  tunnels and cuttings show the wrong slope. In dense cities, buildings add
  false bumps.
- Grade is averaged over 100 m, so the steepest part of a hill is steeper than
  the number shown.
- Total climb depends on how small bumps are filtered. Trackit counts changes
  over 3 m; BRouter filters more. In hills they agreed closely (193 m and 195 m),
  but on a flat Karachi route Trackit showed 46 m and BRouter 13 m. For flat
  routes, treat total climb as an upper estimate. Raising `CLIMB_THRESHOLD_M`
  lowers it.
- Road legs (BRouter) and straight legs (Open-Meteo) use different models that
  differ by several metres. Straight legs are shifted to meet the road legs.
- BRouter's height at the very start and end of a leg can jump by up to 20 m.
  Trackit limits the first and last segment to a 15% slope.
- Long straight legs have at most 100 heights, so beyond about 9 km they become
  coarser.

**Time** is distance divided by your average speed. It ignores hills and stops.

**Check the route itself.** It uses BRouter's `trekking` profile, which can choose
unpaved tracks and footpaths. It knows nothing about traffic or closures.

## The free services

| Service | Used for | Limits |
|---|---|---|
| [OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/) | Map tiles | Light personal use |
| [BRouter](https://brouter.de) | Road legs with elevation | Shared server, no guarantee; usually 1–4 s, sometimes 15 s |
| [Open-Meteo](https://open-meteo.com/en/docs/elevation-api) | Heights of straight legs | 100 points per request, 600 points per minute, non-commercial use |

Alternatives take two more requests, and only for the leg you are working on.
Trackit sends one request at a time, waits for you to stop editing, asks only for
legs that changed, and reuses earlier results. Saved routes load without any
routing requests; press **Suggest other routes** to compare them again. Your route points are sent to these services to calculate the
route, and the map tiles you view reveal the area.

## Code

| File | Job |
|---|---|
| `js/config.js` | All constants |
| `js/analysis.js` | Distance, smoothing, grade, climb (pure functions) |
| `js/compare.js` | Comparing alternative routes (pure functions) |
| `js/route.js` | Editing points and leg modes (pure functions) |
| `js/api.js`, `js/legs.js` | The two services; request queue and cache |
| `js/map.js`, `js/chart.js` | Map and elevation chart |
| `js/storage.js`, `js/gpx.js` | Saved routes; GPX export |
| `js/app.js` | Connects everything |

Run the tests with Node 20 or newer:

```bash
node --test
```
