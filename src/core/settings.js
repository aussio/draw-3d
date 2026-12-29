// The settings table: every setting with its default, type
// and range. The menus, the saved preferences and the file reader all use it.
import { STROKE_POINT_LIMIT } from './curves.js';
import { deepFreeze } from './freeze.js';
import { ON_SURFACE_TOLERANCE } from './tolerances.js';

// The file allows 1 to 256 for a line's `segments` and a face's `detail`.
export const SEGMENTS_LIMIT = 256;
export const DETAIL_LIMIT = 256;

// The Clean up distance, in meters. Clean up joins points closer than this.
// The default is 1 mm, the distance that counts as on a face, so Clean up
// works as before for a user who never moves the slider. The most is 50 mm,
// for points that a cut or a drawn line left a few centimeters apart.
export const CLEAN_UP_DISTANCE_DEFAULT = ON_SURFACE_TOLERANCE;
export const CLEAN_UP_DISTANCE_MIN = ON_SURFACE_TOLERANCE;
export const CLEAN_UP_DISTANCE_MAX = 0.05;

// Each value in this table is tuned here and nowhere else. `range` is the
// lowest and highest allowed value of a number. `choices` lists every
// allowed value of a choice.
export const SETTINGS = deepFreeze([
  { name: 'tool', default: 'draw', type: 'choice', choices: ['draw', 'select', 'move', 'extrude', 'cut', 'erase'] },
  // What a drag in Draw and Cut makes: the line as the hand draws it, a true
  // circle, or a true arc.
  { name: 'lineKind', default: 'line', type: 'choice', choices: ['line', 'circle', 'arc'] },
  { name: 'lineDirection', default: 'auto', type: 'choice', choices: ['auto', 'x', 'y', 'z', 'free'] },
  { name: 'showDrawingPlane', default: true, type: 'boolean' },
  { name: 'snapToGrid', default: true, type: 'boolean' },
  // Meters between grid points.
  { name: 'gridSize', default: 0.5, type: 'choice', choices: [0.25, 0.5, 1] },
  { name: 'snapToPoints', default: true, type: 'boolean' },
  // Screen pixels: how close the pen must get before a line snaps.
  { name: 'snapDistance', default: 10, type: 'integer', range: [0, 30] },
  { name: 'showFaces', default: true, type: 'boolean' },
  { name: 'showLines', default: true, type: 'boolean' },
  { name: 'showPoints', default: true, type: 'boolean' },
  { name: 'boxFromThreeLines', default: false, type: 'boolean' },
  // Each cut cleans up the piece it cut, in the same undo step.
  { name: 'cleanUpAfterCut', default: true, type: 'boolean' },
  // Meters: the Clean up button and its key join points closer than this.
  // Cut's own clean up keeps its small distance.
  { name: 'cleanUpDistance', default: CLEAN_UP_DISTANCE_DEFAULT, type: 'number', range: [CLEAN_UP_DISTANCE_MIN, CLEAN_UP_DISTANCE_MAX] },
  // Draw the lines with 1 face (openings) and with 3 or more faces (extra
  // faces) in their own colors, and count them in the status line.
  { name: 'showOpenings', default: false, type: 'boolean' },
  // How much of the pen's wobble a new line keeps: 0 is straight, 1 is as drawn.
  { name: 'handWobble', default: 1, type: 'number', range: [0, 2] },
  // A fraction of the line length. Stroke fit keeps every pen point within it.
  { name: 'strokeTolerance', default: 0.005, type: 'number', range: [0.001, 0.05] },
  { name: 'maximumStrokePoints', default: 64, type: 'integer', range: [1, STROKE_POINT_LIMIT] },
  // The `segments` a new stroke gets.
  { name: 'strokeSegments', default: 16, type: 'integer', range: [1, SEGMENTS_LIMIT] },
  // The `detail` a new 4-sided face gets.
  { name: 'patchDetail', default: 16, type: 'integer', range: [1, DETAIL_LIMIT] },
]);

const SETTING_BY_NAME = new Map(SETTINGS.map((setting) => [setting.name, setting]));

const VALUE_CHECKS = {
  boolean: (setting, value) => typeof value === 'boolean',
  choice: (setting, value) => setting.choices.includes(value),
  number: (setting, value) => Number.isFinite(value) && inRange(setting, value),
  integer: (setting, value) => Number.isInteger(value) && inRange(setting, value),
};

// Every setting at its default.
export function defaultSettings() {
  return Object.fromEntries(SETTINGS.map((setting) => [setting.name, setting.default]));
}

// The good values in `values`. Unknown names and values of the wrong type or
// outside the range are dropped, so a bad file or a stale preference can never
// set them.
export function checkSettings(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return {};
  const good = {};
  for (const [name, value] of Object.entries(values)) {
    const setting = SETTING_BY_NAME.get(name);
    if (setting && VALUE_CHECKS[setting.type](setting, value)) good[name] = value;
  }
  return good;
}

function inRange(setting, value) {
  const [lowest, highest] = setting.range;
  return value >= lowest && value <= highest;
}
