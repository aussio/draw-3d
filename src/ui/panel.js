// The panel on the left. It builds its sections from the command table and
// the settings table, sends each click or change on by name, and shows the
// current settings again after each change.
import { SETTINGS } from '../core/settings.js';
import { COMMANDS, keyHint } from './commands.js';

// Hand wobble and stroke tolerance show as percentages.
const PERCENT = 100;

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
});

// The sections from top to bottom. Each item is a command group (its
// buttons in one row), a command, or a setting.
const LAYOUT = Object.freeze([
  { title: 'Tool', items: [{ group: 'tool' }] },
  { title: 'Line direction', items: [{ group: 'lineDirection', exceptSettings: ['showDrawingPlane'] }, { command: 'showDrawingPlane' }] },
  { title: 'Snapping', items: [{ command: 'snapToGrid' }, { setting: 'gridSize', indent: true }, { command: 'snapToPoints' }, { setting: 'snapDistance' }] },
  { title: 'Shape', items: [{ command: 'showFaces' }, { command: 'boxFromThreeLines' }, { command: 'cleanUpAfterCut' }, { setting: 'handWobble' }] },
  { title: 'Objects', items: [{ group: 'objects' }] },
  { title: 'Line detail', items: [{ setting: 'strokeTolerance' }, { setting: 'maximumStrokePoints' }, { setting: 'strokeSegments' }, { setting: 'patchDetail' }] },
  { title: 'View', items: [{ group: 'view' }] },
  { row: 'history' },
  { row: 'file' },
  { row: 'library' },
]);

// Buttons for these line directions carry the axis color.
const AXIS_CLASSES = Object.freeze({ x: 'ax-x', y: 'ax-y', z: 'ax-z' });

const SETTING_BY_NAME = new Map(SETTINGS.map((setting) => [setting.name, setting]));

// needs:
//   element    the empty panel element
//   page       the DOM document, to make elements
//   session    from app/session.js, for the current settings
//   onCommand  called with a command name when a button is pressed
//   onSetting  called with (name, value) when a control changes a setting
export function createPanel({ element, page, session, onCommand, onSetting }) {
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
    const shown = make('span');
    const input = make('input');
    input.type = 'range';
    input.name = setting.name;
    input.dataset.setting = setting.name;
    [input.min, input.max] = setting.range.map(String);
    input.step = String(look.step);
    input.addEventListener('input', () => onSetting(setting.name, Number(input.value)));
    input.addEventListener('change', () => input.blur());
    label.append(shown, input);
    syncs.push((settings) => {
      input.value = String(settings[setting.name]);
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

  function section(entry) {
    if (entry.row) {
      const holder = make('section', 'row');
      holder.append(...COMMANDS.filter((row) => row.group === entry.row).map(commandButton));
      return holder;
    }
    const holder = make('section');
    holder.append(make('div', 'label', entry.title), ...entry.items.map(sectionItem));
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

// Every setting the panel shows, for the test that each setting has a place.
export function panelSettingNames() {
  const fromCommands = COMMANDS.filter((row) => row.setting && LAYOUT.some((entry) => entry.items?.some((item) => item.group === row.group || item.command === row.name)));
  const fromControls = LAYOUT.flatMap((entry) => entry.items ?? []).filter((item) => item.setting).map((item) => item.setting);
  return [...new Set([...fromCommands.map((row) => row.setting), ...fromControls])];
}
