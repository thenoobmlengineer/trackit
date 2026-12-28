// Every tunable value lives here.

// Where the map opens when your current location is not available.
export const CITY = { name: 'Islamabad', lat: 33.7077, lon: 73.0498, zoom: 13 };

// --- Slope calculation -------------------------------------------------------
export const RESAMPLE_STEP_M = 20; // elevation is resampled about this often
export const SMOOTHING_WINDOW_M = 100; // moving-average width
export const SECTION_LENGTH_M = 100; // grade is measured over sections this long
export const CLIMB_THRESHOLD_M = 3; // smaller wobbles don't count as climb/descent
export const MIN_GRADE_DISTANCE_M = 50; // below this a route is too short to grade
export const MAX_ELEVATION_GAP_M = 200; // missing heights are bridged up to this far
export const DUPLICATE_POINT_M = 0.5; // points closer than this are the same point

export const STEEP_GRADE = 5; // percent
export const GENTLE_GRADE = 1.5; // percent

// `dark` replaces a colour that would be hard to see on the dark panels.
export const SLOPES = {
  steepUp: { label: 'Steep climb', range: 'above +5%', color: '#d32f2f' },
  up: { label: 'Climb', range: '+1.5 to +5%', color: '#f57c00' },
  flat: { label: 'Flat', range: '−1.5 to +1.5%', color: '#7b8088' },
  down: { label: 'Descent', range: '−5 to −1.5%', color: '#4fb3ea' },
  steepDown: { label: 'Steep descent', range: 'below −5%', color: '#1546b0', dark: '#4f7df0' },
  unknown: { label: 'No elevation data', range: '', color: '#a259c4' },
};

// --- Comparing alternative routes --------------------------------------------
export const ROUTE_OPTIONS = 3; // per leg, including the best one (BRouter allows 4)
export const SAME_ROAD_M = 30; // two routes this close are on the same road
export const MIN_DIFFERENT_SHARE = 0.05; // hide options that differ by less than this
export const MIN_DISTANCE_DIFFERENCE_M = 50; // smaller differences get no "Shortest"
export const MIN_STEEPNESS_DIFFERENCE = 0.5; // metres climbed per km

// --- Joining BRouter and Open-Meteo heights ----------------------------------
// The two services use different terrain models, which differ by a few metres.
// Straight legs are shifted to meet the road legs, unless the difference is
// bigger than this (then it is probably real terrain).
export const MAX_MODEL_OFFSET_M = 40;

// BRouter's height at the very start and end of a leg can be wrong by 20 m, as
// if there were a wall there. The first and last segment are held to this grade.
export const MAX_LEG_END_GRADE = 15; // percent

// --- Services ----------------------------------------------------------------
export const BROUTER_URL = 'https://brouter.de/brouter';
export const BROUTER_PROFILE = 'trekking';
export const ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';
export const ELEVATION_MAX_POINTS = 100; // hard limit of the API per request
export const ELEVATION_SPACING_M = 90; // the terrain model itself is ~90 m
export const REQUEST_TIMEOUT_MS = 25000;
export const REQUEST_DEBOUNCE_MS = 400; // wait for the user to stop editing
export const REQUEST_GAP_MS = 300; // pause between consecutive requests
export const CACHE_MAX_LEGS = 500;
export const SNAP_WARNING_M = 100; // warn if the nearest road is further than this

// --- App ---------------------------------------------------------------------
export const DEFAULT_SPEED_KMH = 15;
export const MIN_SPEED_KMH = 3;
export const MAX_SPEED_KMH = 60;
export const UNDO_LIMIT = 100;
export const LONG_PRESS_MS = 220; // touch: hold the line this long to drag it
export const ARROW_SPACING_PX = 85;
export const MAX_ARROWS = 120;
