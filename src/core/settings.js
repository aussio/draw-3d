// The settings table: every panel and drawing setting with its default, type
// and range. The panel, the saved preferences and the file reader all use it.
import { STROKE_POINT_LIMIT } from './curves.js';

// The file allows 1 to 256 for a line's `segments` and a face's `detail`.
export const SEGMENTS_LIMIT = 256;
export const DETAIL_LIMIT = 256;

// Each value in this table is tuned here and nowhere else. `range` is the
// lowest and highest allowed value of a number. `choices` lists every
// allowed value of a choice.
export const SETTINGS = deepFreeze([
  { name: 'tool', default: 'draw', type: 'choice', choices: ['draw', 'select', 'move', 'cut', 'erase'] },
  { name: 'lineDirection', default: 'auto', type: 'choice', choices: ['auto', 'x', 'y', 'z', 'free'] },
  { name: 'showDrawingPlane', default: true, type: 'boolean' },
  { name: 'snapToGrid', default: true, type: 'boolean' },
  // Meters between grid points.
  { name: 'gridSize', default: 0.5, type: 'choice', choices: [0.25, 0.5, 1] },
  { name: 'snapToPoints', default: true, type: 'boolean' },
  // Screen pixels: how close the pen must get before a line snaps.
  { name: 'snapDistance', default: 10, type: 'integer', range: [0, 30] },
  { name: 'showFaces', default: true, type: 'boolean' },
  { name: 'boxFromThreeLines', default: false, type: 'boolean' },
  // Each cut cleans up the piece it cut, in the same undo step.
  { name: 'cleanUpAfterCut', default: true, type: 'boolean' },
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

function deepFreeze(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}
