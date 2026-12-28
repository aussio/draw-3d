// The controls inside the menus: a button or checkbox for a command, a
// slider for a setting, and a list that sets a few settings at once. Each
// one sends its change on by name and shows the current settings again on
// `sync()`.
import { CLEAN_UP_DISTANCE_MAX, CLEAN_UP_DISTANCE_MIN, SETTINGS, defaultSettings } from '../core/settings.js';
import { command, keyHint } from './commands.js';

// Hand wobble and stroke tolerance show as percentages.
const PERCENT = 100;
// The Clean up distance is in meters and shows in millimeters, to one
// decimal.
const MILLIMETERS_PER_METER = 1000;
const MILLIMETER_DECIMALS = 1;
// The Clean up distance slider moves in steps that grow with the distance,
// as on a log scale, so small distances are easy to pick: each band runs
// up to `upTo` millimeters in steps of `step` millimeters. The last band
// ends at the most the setting allows.
const CLEAN_UP_DISTANCE_BANDS = Object.freeze([
  { upTo: 10, step: 0.5 },
  { upTo: 30, step: 1 },
  { upTo: CLEAN_UP_DISTANCE_MAX * MILLIMETERS_PER_METER, step: 2 },
]);

// Each setting with a slider: its label, its tooltip and its look. A slider moves in `step` and shows `format(value)`.
const SLIDERS = Object.freeze({
  snapDistance: {
    label: 'Snap distance',
    step: 1,
    format: (value) => `${value} px`,
    tooltip:
      'How close the pen must get before the line snaps. A dashed ring shows a snap spot nearby, and the line snaps when its end gets inside the ring. A solid orange dot means it snapped. A hollow dot means no snap.',
  },
  handWobble: {
    label: 'Hand wobble',
    step: 0.05,
    format: (value) => `${Math.round(value * PERCENT)}%`,
    tooltip: 'How much of the wobble from your hand new lines keep. 0 draws straight lines. Lines you already drew keep the wobble they were drawn with.',
  },
  strokeTolerance: {
    label: 'Stroke tolerance',
    step: 0.001,
    format: (value) => `${(value * PERCENT).toFixed(1)}%`,
    tooltip: 'How closely a new line follows your pen, as a share of its length. A lower value keeps more of the wobble and stores more points.',
  },
  maximumStrokePoints: {
    label: 'Most points per line',
    step: 1,
    format: String,
    tooltip: 'The most points one new hand-drawn line can store. A line that needs more follows your pen a little less closely.',
  },
  strokeSegments: {
    label: 'Line pieces',
    step: 1,
    format: String,
    tooltip: 'How many straight pieces a new hand-drawn line shows on screen. More pieces look smoother.',
  },
  patchDetail: {
    label: 'Face detail',
    step: 1,
    format: String,
    tooltip: 'How many rows and columns a new 4-sided face is split into, so a bent face looks smooth.',
  },
  // A slider with `stops` moves from one listed value to the next. With
  // `preview`, the scene shows that preview while the pointer is over it
  // or the user moves it.
  cleanUpDistance: {
    label: 'Clean up distance',
    stops: cleanUpDistanceStops(),
    format: (value) => `${Number((value * MILLIMETERS_PER_METER).toFixed(MILLIMETER_DECIMALS))} mm`,
    preview: 'cleanUp',
    tooltip:
      'Clean up joins points that are closer than this. Leave it at 1 mm to tidy only what a cut leaves behind. Raise it to join points that sit a little apart, such as a corner with a few points piled up. While you move it, what Clean up would change shows in blue-green.',
  },
});

// The grid list and the G key change the same setting, so the list shows
// that command's label, key and tooltip.
const GRID_COMMAND = command('snapToGrid');
const { strokeTolerance, maximumStrokePoints, strokeSegments, patchDetail } = defaultSettings();
// What a list shows when the settings match none of its choices.
const CUSTOM_LABEL = 'Custom';

// Each list: its label, key, tooltip and choices. A choice sets all of its
// `values`, and it shows as chosen when the settings hold all of them.
const LISTS = Object.freeze({
  grid: {
    label: GRID_COMMAND.label,
    key: keyHint(GRID_COMMAND),
    tooltip: GRID_COMMAND.tooltip,
    choices: [
      { label: 'Off', values: { snapToGrid: false } },
      ...SETTINGS.find((setting) => setting.name === 'gridSize').choices.map((gridSize) => ({ label: String(gridSize), values: { snapToGrid: true, gridSize } })),
    ],
  },
  smoothness: {
    label: 'Smoothness',
    key: null,
    tooltip:
      'How smooth new hand-drawn lines and new bent faces look. High uses more small pieces, so large drawings can get slower. Shapes you already drew stay as they are. Custom means that you set the sliders under Advanced yourself.',
    choices: [
      { label: 'Low', values: { strokeTolerance: 0.01, maximumStrokePoints: 32, strokeSegments: 8, patchDetail: 8 } },
      { label: 'Medium', values: { strokeTolerance, maximumStrokePoints, strokeSegments, patchDetail } },
      { label: 'High', values: { strokeTolerance: 0.002, maximumStrokePoints: 128, strokeSegments: 32, patchDetail: 32 } },
    ],
  },
});

// Buttons for these line directions carry the axis color.
const AXIS_CLASSES = Object.freeze({ x: 'ax-x', y: 'ax-y', z: 'ax-z' });

const SETTING_BY_NAME = new Map(SETTINGS.map((setting) => [setting.name, setting]));

// needs:
//   page       the DOM document, to make elements
//   session    from app/session.js, for the current settings
//   onCommand  called with a command name when a button is pressed
//   onSetting  called with (name, value) when a control changes a setting
export function createControls({ page, session, onCommand, onSetting }) {
  // Every control, with a function that shows the current settings in it.
  const syncs = [];

  function make(tag, className, text) {
    const made = page.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  }

  // --- commands ---------------------------------------------------------------

  function commandButton(row) {
    const button = make('button', AXIS_CLASSES[row.value] ?? '', row.label);
    button.dataset.tip = row.tooltip;
    button.dataset.command = row.name;
    if (row.preview) button.dataset.preview = row.preview;
    const hint = keyHint(row);
    if (hint) button.append(' ', make('kbd', '', hint));
    button.addEventListener('click', () => {
      onCommand(row.name);
      button.blur();
    });
    if (row.setting) syncs.push((settings) => button.classList.toggle('active', settings[row.setting] === row.value));
    return button;
  }

  function commandCheck(row) {
    const label = make('label', 'check');
    label.dataset.tip = row.tooltip;
    const input = make('input');
    input.type = 'checkbox';
    input.name = row.name;
    input.dataset.command = row.name;
    input.addEventListener('change', () => {
      onCommand(row.name);
      input.blur();
    });
    label.append(input, ` ${row.label} `);
    const hint = keyHint(row);
    if (hint) label.append(make('kbd', '', hint));
    syncs.push((settings) => {
      input.checked = settings[row.setting];
    });
    return label;
  }

  function commandControl(row) {
    return row.setting && row.value === undefined ? commandCheck(row) : commandButton(row);
  }

  // --- settings ---------------------------------------------------------------

  function listControl(name) {
    const look = LISTS[name];
    const label = make('label', 'check', `${look.label} `);
    label.dataset.tip = look.tooltip;
    const select = make('select');
    select.name = name;
    select.dataset.list = name;
    const options = [...look.choices.map((choice) => choice.label), CUSTOM_LABEL].map((text) => {
      const option = make('option', '', text);
      option.value = text;
      return option;
    });
    const custom = options[options.length - 1];
    custom.disabled = true;
    select.append(...options);
    select.addEventListener('change', () => {
      const { values } = look.choices.find((choice) => choice.label === select.value);
      for (const [setting, value] of Object.entries(values)) onSetting(setting, value);
      select.blur();
    });
    label.append(select);
    if (look.key) label.append(' ', make('kbd', '', look.key));
    syncs.push((settings) => {
      const current = look.choices.find(({ values }) => Object.entries(values).every(([setting, value]) => settings[setting] === value));
      custom.hidden = current !== undefined;
      select.value = current?.label ?? CUSTOM_LABEL;
    });
    return label;
  }

  function sliderControl(name) {
    const setting = SETTING_BY_NAME.get(name);
    const look = SLIDERS[name];
    if (!setting || !look) throw new Error(`the menus have no slider for setting ${name}`);
    const label = make('label', 'slider', `${look.label} `);
    label.dataset.tip = look.tooltip;
    if (look.preview) label.dataset.preview = look.preview;
    const shown = make('span');
    const input = make('input');
    input.type = 'range';
    input.name = setting.name;
    input.dataset.setting = setting.name;
    const scale = sliderScale(setting, look);
    [input.min, input.max] = scale.range.map(String);
    input.step = String(scale.step);
    input.addEventListener('input', () => onSetting(setting.name, scale.valueAt(Number(input.value))));
    input.addEventListener('change', () => input.blur());
    label.append(shown, input);
    syncs.push((settings) => {
      input.value = String(scale.positionOf(settings[setting.name]));
      shown.textContent = look.format(settings[setting.name]);
    });
    return label;
  }

  // Shows the current settings in every control.
  function sync() {
    for (const show of syncs) show(session.settings);
  }

  return { make, commandButton, commandControl, listControl, sliderControl, sync };
}

// The settings that a list changes.
export function listSettingNames(name) {
  return [...new Set(LISTS[name].choices.flatMap((choice) => Object.keys(choice.values)))];
}

// How a slider's position maps to its setting's value. A plain slider's
// position is the value. A slider with `stops` runs over their places, and
// a value between two stops shows at the closer one.
export function sliderScale(setting, look) {
  const { stops } = look;
  if (!stops) return { range: setting.range, step: look.step, valueAt: (position) => position, positionOf: (value) => value };
  return {
    range: [0, stops.length - 1],
    step: 1,
    valueAt: (position) => stops[position],
    positionOf: (value) => closestIndex(stops, value),
  };
}

// The Clean up distance slider's values in meters, from the least the
// setting allows up through each band in CLEAN_UP_DISTANCE_BANDS. The steps
// add up in millimeters, which halves and whole numbers hold exactly.
export function cleanUpDistanceStops() {
  const stops = [CLEAN_UP_DISTANCE_MIN * MILLIMETERS_PER_METER];
  for (const { upTo, step } of CLEAN_UP_DISTANCE_BANDS) {
    while (stops[stops.length - 1] + step <= upTo) stops.push(stops[stops.length - 1] + step);
  }
  return Object.freeze(stops.map((millimeters) => millimeters / MILLIMETERS_PER_METER));
}

function closestIndex(values, value) {
  let best = 0;
  values.forEach((candidate, index) => {
    if (Math.abs(candidate - value) < Math.abs(values[best] - value)) best = index;
  });
  return best;
}
