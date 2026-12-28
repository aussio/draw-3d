// The panel on the left. It builds its sections from the command table and
// the settings table, sends each click or change on by name, and shows the
// current settings again after each change. A click on a section's title
// hides or shows the section, and the panel remembers which ones are closed.
import { CLEAN_UP_DISTANCE_MAX, CLEAN_UP_DISTANCE_MIN, SETTINGS } from '../core/settings.js';
import { COMMANDS, keyHint } from './commands.js';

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

// Each setting that is not a command button: its label, tooltip and the
// look of its control. A slider moves in `step` and shows `format(value)`.
const SETTING_CONTROLS = Object.freeze({
  gridSize: { label: 'Grid size', tooltip: 'The space between grid points.' },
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

// The sections from top to bottom. Each item is a command group (its
// buttons in one row), a command, or a setting.
const LAYOUT = Object.freeze([
  { title: 'Tool', items: [{ group: 'tool' }] },
  { title: 'Line direction', items: [{ group: 'lineDirection', exceptSettings: ['showDrawingPlane'] }, { command: 'showDrawingPlane' }] },
  { title: 'Snapping', items: [{ command: 'snapToGrid' }, { setting: 'gridSize', indent: true }, { command: 'snapToPoints' }, { setting: 'snapDistance' }] },
  { title: 'Shape', items: [{ command: 'showFaces' }, { command: 'showPoints' }, { command: 'boxFromThreeLines' }, { setting: 'handWobble' }] },
  { title: 'Objects', items: [{ group: 'objects' }] },
  {
    title: 'Clean up',
    items: [
      { group: 'cleanUp', exceptSettings: ['cleanUpAfterCut', 'showOpenings'] },
      { setting: 'cleanUpDistance' },
      { command: 'showOpenings' },
      { command: 'cleanUpAfterCut' },
    ],
  },
  { title: 'Line detail', items: [{ setting: 'strokeTolerance' }, { setting: 'maximumStrokePoints' }, { setting: 'strokeSegments' }, { setting: 'patchDetail' }] },
  { title: 'View', items: [{ group: 'view' }] },
  { row: 'history' },
  { row: 'file' },
  { row: 'library' },
]);

// The start of the id of each section's contents, which its title button
// names in aria-controls. The section's place in LAYOUT follows it.
const SECTION_ID_PREFIX = 'panel-section-';
// The keys that open or close a section from its focused title. The app's
// own keys never see them there: Enter saves a library tile and Space turns
// the view.
const TOGGLE_KEYS = Object.freeze(['Enter', ' ']);

// Buttons for these line directions carry the axis color.
const AXIS_CLASSES = Object.freeze({ x: 'ax-x', y: 'ax-y', z: 'ax-z' });

const SETTING_BY_NAME = new Map(SETTINGS.map((setting) => [setting.name, setting]));

// needs:
//   element    the empty panel element
//   page       the DOM document, to make elements
//   session    from app/session.js, for the current settings
//   onCommand  called with a command name when a button is pressed
//   onSetting  called with (name, value) when a control changes a setting
//   prefs      { load(), save(values) } from storage/prefs.js, for the
//              titles of the closed sections. Without it, every section
//              starts open and nothing is kept.
export function createPanel({ element, page, session, onCommand, onSetting, prefs = null }) {
  // Every control, with a function that shows the current settings in it.
  const syncs = [];
  // The titles of the closed sections.
  const closed = closedSectionTitles(prefs?.load());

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

  function groupRow(item, className) {
    const holder = make('div', className);
    const rows = COMMANDS.filter((row) => row.group === item.group && !(item.exceptSettings ?? []).includes(row.setting));
    holder.append(...rows.map(commandButton));
    return holder;
  }

  // --- settings ---------------------------------------------------------------

  function settingControl(item) {
    const setting = SETTING_BY_NAME.get(item.setting);
    const look = SETTING_CONTROLS[item.setting];
    if (!setting || !look) throw new Error(`the panel has no control for setting ${item.setting}`);
    return setting.type === 'choice' ? choiceControl(setting, look, item) : sliderControl(setting, look);
  }

  function choiceControl(setting, look, item) {
    const label = make('label', item.indent ? 'check indent' : 'check', `${look.label} `);
    label.dataset.tip = look.tooltip;
    const select = make('select');
    select.name = setting.name;
    select.dataset.setting = setting.name;
    for (const choice of setting.choices) {
      const option = make('option', '', String(choice));
      option.value = String(choice);
      select.append(option);
    }
    select.addEventListener('change', () => {
      onSetting(setting.name, setting.choices.find((choice) => String(choice) === select.value));
      select.blur();
    });
    label.append(select);
    syncs.push((settings) => {
      select.value = String(settings[setting.name]);
    });
    return label;
  }

  function sliderControl(setting, look) {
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

  // --- sections ---------------------------------------------------------------

  function sectionItem(item) {
    if (item.group) return groupRow(item, 'seg');
    if (item.command) return commandControl(COMMANDS.find((row) => row.name === item.command));
    return settingControl(item);
  }

  function section(entry, index) {
    if (entry.row) {
      const holder = make('section', 'row');
      holder.append(...COMMANDS.filter((row) => row.group === entry.row).map(commandButton));
      return holder;
    }
    const holder = make('section');
    const title = make('button', 'label fold', entry.title);
    title.type = 'button';
    const body = make('div', 'fold-body');
    body.id = `${SECTION_ID_PREFIX}${index}`;
    title.setAttribute('aria-controls', body.id);
    body.append(...entry.items.map(sectionItem));

    function show(open) {
      title.setAttribute('aria-expanded', String(open));
      body.hidden = !open;
    }
    function flip() {
      const open = closed.has(entry.title);
      if (open) closed.delete(entry.title);
      else closed.add(entry.title);
      show(open);
      prefs?.save({ closed: [...closed] });
    }
    title.addEventListener('click', (event) => {
      flip();
      // A mouse or pen click lets go of the focus, as the other buttons do.
      // A click from the keyboard keeps it, so the user can press again.
      if (event.detail > 0) title.blur();
    });
    title.addEventListener('keydown', (keyEvent) => {
      if (!TOGGLE_KEYS.includes(keyEvent.key)) return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      if (!keyEvent.repeat) flip();
    });
    show(!closed.has(entry.title));
    holder.append(title, body);
    return holder;
  }

  // Shows the current settings in every control.
  function sync() {
    const settings = session.settings;
    for (const show of syncs) show(settings);
  }

  element.replaceChildren(make('h1', '', 'Line Cube'), ...LAYOUT.map(section));
  sync();

  return { sync };
}

// The titles of the closed sections from the saved preferences, as a set.
// Saved values that are not a list leave every section open, and names that
// are not a section title are dropped.
export function closedSectionTitles(saved) {
  const titles = saved?.closed;
  if (!Array.isArray(titles)) return new Set();
  const known = panelSectionTitles();
  return new Set(titles.filter((title) => known.includes(title)));
}

// The section titles from top to bottom.
export function panelSectionTitles() {
  return LAYOUT.filter((entry) => entry.title).map((entry) => entry.title);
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

// Every setting the panel shows, for the test that each setting has a place.
export function panelSettingNames() {
  const fromCommands = COMMANDS.filter((row) => row.setting && LAYOUT.some((entry) => entry.items?.some((item) => item.group === row.group || item.command === row.name)));
  const fromControls = LAYOUT.flatMap((entry) => entry.items ?? []).filter((item) => item.setting).map((item) => item.setting);
  return [...new Set([...fromCommands.map((row) => row.setting), ...fromControls])];
}
