// The menus around the drawing. The tool strip and the bars at the top never
// change. The smart menu beside the tools shows only what fits the tool in
// use and what is selected. Everything else sits in the File, Show, Settings
// and help drop-downs. All of it is built from the command and settings
// tables, and every key works whether its control is on screen or not.
import { COMMANDS, command } from './commands.js';
import { createControls, listSettingNames } from './controls.js';
import { createDropdowns, createOpener } from './dropdowns.js';

// The tools that draw or drag along a direction that the user picks.
const LINE_TOOLS = Object.freeze(['draw', 'move', 'cut']);
const SNAP_TOOLS = Object.freeze([...LINE_TOOLS, 'extrude']);
const PEN_TOOLS = Object.freeze(['draw', 'cut']);

// Where each control sits. An item is a command group (its buttons in one
// row), a command, a `slider` for one setting, or a `list` from controls.js.
const LAYOUT = Object.freeze({
  tools: [{ group: 'tool' }],
  history: [{ group: 'history' }],
  camera: [{ group: 'view' }],
  file: [{ group: 'file' }],
  show: [{ command: 'showFaces' }, { command: 'showLines' }, { command: 'showPoints' }, { command: 'showOpenings' }, { command: 'showDrawingPlane' }],
  settings: [{ list: 'smoothness' }, { slider: 'snapDistance' }, { command: 'cleanUpAfterCut' }],
  advanced: [{ slider: 'strokeTolerance' }, { slider: 'maximumStrokePoints' }, { slider: 'strokeSegments' }, { slider: 'patchDetail' }],
  // The rows for the tool in use. What several tools share comes first, so
  // it stays in place when the tool changes.
  toolOptions: [
    { tools: LINE_TOOLS, title: 'Direction', items: [{ group: 'lineDirection' }] },
    { tools: SNAP_TOOLS, items: [{ list: 'grid' }, { command: 'snapToPoints' }] },
    { tools: PEN_TOOLS, title: 'Line kind', items: [{ group: 'lineKind' }] },
    { tools: PEN_TOOLS, items: [{ slider: 'handWobble' }] },
    { tools: ['draw'], items: [{ command: 'boxFromThreeLines' }] },
  ],
  selection: { group: 'objects' },
  cleanUp: [{ command: 'cleanUp' }, { slider: 'cleanUpDistance' }],
});

// The heading over Clean up when an object is open and nothing is selected.
const OPEN_HEADING = 'Open object';
// `selection` is a text such as "2 objects".
const selectionHeading = (selection) => `${selection} selected`;

const SETTINGS_TOOLTIP = 'Settings that you choose once: how smooth new lines are, how far snapping reaches, and clean up after a cut.';
const HELP_TOOLTIP = 'How to turn, slide and zoom the view.';
const HELP_LINES = Object.freeze([
  ['Turn the view', 'hold Space and drag, or right-drag'],
  ['Slide the view', 'hold Space + Shift and drag'],
  ['Zoom', 'scroll or pinch'],
]);

// needs:
//   element    the empty element that holds every menu
//   page       the DOM document, to make elements
//   view       the window, to close a drop-down on a press outside it
//   session    from app/session.js, for the current settings
//   targets    from app/objectActions.js: what is selected or open, and
//              which object actions can run
//   onCommand  called with a command name when a button is pressed
//   onSetting  called with (name, value) when a control changes a setting
export function createMenus({ element, page, view, session, targets, onCommand, onSetting }) {
  const controls = createControls({ page, session, onCommand, onSetting });
  const { make } = controls;
  const dropdowns = createDropdowns({ view });

  function box(id, className, tipSide) {
    const made = make('div', className);
    made.id = id;
    if (tipSide) made.dataset.tipSide = tipSide;
    return made;
  }

  function itemControl(item) {
    if (item.list) return controls.listControl(item.list);
    if (item.slider) return controls.sliderControl(item.slider);
    if (item.command) return controls.commandControl(command(item.command));
    const row = make('div', 'seg');
    row.append(...COMMANDS.filter((entry) => entry.group === item.group).map(controls.commandButton));
    return row;
  }

  // --- drop-downs ---------------------------------------------------------------

  // A button with a menu that opens under it, or beside it for a button in
  // the tool strip.
  function dropdown({ id, label, tooltip, contents, closeOnPick }) {
    const holder = make('div', 'dropdown');
    const button = make('button', 'opener', label);
    if (tooltip) button.dataset.tip = tooltip;
    const menu = box(id, 'menu-box dropdown-box', 'beside');
    menu.append(...contents);
    holder.append(button, menu);
    dropdowns.add({ holder, button, box: menu, closeOnPick });
    return { holder, button };
  }

  function advanced() {
    const button = make('button', 'opener fold', 'Advanced');
    const sliders = box('advancedSettings');
    sliders.append(...LAYOUT.advanced.map(itemControl));
    createOpener({ button, box: sliders });
    return [button, sliders];
  }

  function helpLine([name, text]) {
    const line = make('div');
    line.append(make('b', '', name), ` ${text}`);
    return line;
  }

  // --- the smart menu -------------------------------------------------------------

  const toolRows = LAYOUT.toolOptions.map(({ tools, title, items }) => {
    const row = make('div', 'option-row');
    if (title) row.append(make('div', 'option-title', title));
    row.append(...items.map(itemControl));
    return { tools, row };
  });
  const toolPart = make('section');
  toolPart.append(...toolRows.map(({ row }) => row));

  const selectionHeadingElement = make('div', 'label');
  const selectionRow = itemControl(LAYOUT.selection);
  const selectionPart = make('section');
  const cleanUpRow = make('div');
  cleanUpRow.append(...LAYOUT.cleanUp.map(itemControl));
  selectionPart.append(selectionHeadingElement, selectionRow, cleanUpRow);
  // Every button of the selection part, to gray out the ones that cannot
  // run now. A gray button still takes a press, and the status line then
  // says what it needs.
  const actionButtons = [...selectionRow.children, ...cleanUpRow.children].filter((child) => child.dataset.command);

  const smartMenu = box('smartMenu', 'menu-box');
  smartMenu.append(toolPart, selectionPart);

  // Shows what fits the tool in use and what is selected or open. With
  // nothing to show, as for Select and Erase with no selection, it hides.
  function syncSmartMenu() {
    const { tool } = session.settings;
    const { selection, open, ready } = targets();
    const anyTarget = selection !== null || open;
    for (const { tools, row } of toolRows) row.hidden = !tools.includes(tool);
    toolPart.hidden = toolRows.every(({ row }) => row.hidden);
    selectionPart.hidden = !anyTarget;
    smartMenu.hidden = toolPart.hidden && selectionPart.hidden;
    selectionHeadingElement.textContent = selection === null ? OPEN_HEADING : selectionHeading(selection);
    for (const button of actionButtons) {
      button.classList.toggle('waiting', !ready.has(button.dataset.command));
      button.setAttribute('aria-disabled', String(!ready.has(button.dataset.command)));
    }
  }

  // --- putting it together ----------------------------------------------------------

  const fileMenu = dropdown({ id: 'fileMenu', label: 'File', contents: LAYOUT.file.map(itemControl), closeOnPick: true });
  const showMenu = dropdown({ id: 'showMenu', label: 'Show', contents: LAYOUT.show.map(itemControl) });
  const helpMenu = dropdown({ id: 'helpMenu', label: '?', tooltip: HELP_TOOLTIP, contents: HELP_LINES.map(helpLine) });
  helpMenu.button.setAttribute('aria-label', 'Help');
  const settingsMenu = dropdown({ id: 'settingsMenu', label: '⚙\uFE0E', tooltip: SETTINGS_TOOLTIP, contents: [...LAYOUT.settings.map(itemControl), ...advanced()] });
  settingsMenu.button.setAttribute('aria-label', 'Settings');

  const topBar = box('topBar', 'menu-box bar', 'below');
  topBar.append(fileMenu.holder, ...LAYOUT.history.map(itemControl));
  const viewBar = box('viewBar', 'menu-box bar', 'below');
  viewBar.append(...LAYOUT.camera.map(itemControl), showMenu.holder, helpMenu.holder);
  const toolStrip = box('toolStrip', 'menu-box');
  toolStrip.append(...LAYOUT.tools.map(itemControl), settingsMenu.holder);
  const side = box('side', '', 'beside');
  side.append(toolStrip, smartMenu);
  element.replaceChildren(topBar, side, viewBar);

  function sync() {
    controls.sync();
    syncSmartMenu();
  }

  sync();

  return { sync };
}

// Every setting that has a control, for the test that each setting has a
// place.
export function menuSettingNames() {
  const items = Object.values(LAYOUT)
    .flat()
    .flatMap((entry) => entry.items ?? [entry]);
  const settingsOf = (item) => {
    if (item.slider) return [item.slider];
    if (item.list) return listSettingNames(item.list);
    return COMMANDS.filter((row) => row.setting && (row.name === item.command || (item.group && row.group === item.group))).map((row) => row.setting);
  };
  return [...new Set(items.flatMap(settingsOf))];
}
