// The menus: what the smart menu shows for each tool and selection, the two
// lists that set a few settings at once, the drop-downs, and the steps of
// the Clean up distance slider.
import { describe, expect, it, vi } from 'vitest';
import { CLEAN_UP_DISTANCE_MAX, CLEAN_UP_DISTANCE_MIN, SETTINGS, checkSettings, defaultSettings } from '../../src/core/settings.js';
import { COMMANDS } from '../../src/ui/commands.js';
import { cleanUpDistanceStops, sliderScale } from '../../src/ui/controls.js';
import { createMenus, menuSettingNames } from '../../src/ui/menus.js';
import { tipSpot } from '../../src/ui/tooltips.js';
import { allElements, fakePage } from './fakePage.js';

const MILLIMETER = 0.001;
// The Clean up distance in the user's corners test.
const CORNER_DISTANCE = 0.026;
// A distance between two stops, closer to CORNER_DISTANCE than to the next.
const NEAR_CORNER = 0.0262;
// Float rounding when one step is compared with the next, in meters.
const STEP_SLACK = 1e-9;
// Any position on a plain slider.
const SNAP_POSITION = 7;
const CLEAN_UP_SETTING = SETTINGS.find((setting) => setting.name === 'cleanUpDistance');
const LEFT_BUTTON = 0;
const RIGHT_BUTTON = 2;
// A value that no Smoothness choice has.
const ODD_SEGMENTS = 17;
const NOTHING = { selection: null, open: false, ready: new Set() };
const DIRECTIONS = ['autoDirection', 'xDirection', 'yDirection', 'zDirection', 'freeDirection'];
const LINE_KINDS = ['lineKindLine', 'lineKindCircle', 'lineKindArc'];
const SHARED = [...DIRECTIONS, 'grid', 'snapToPoints'];
const ACTIONS = ['join', 'separate', 'deleteSelection', 'copy', 'paste', 'cleanUp', 'cleanUpDistance'];

const nameOf = (element) => element.dataset.command ?? element.dataset.setting ?? element.dataset.list;

// The elements the user can see: no hidden element, and nothing inside one.
function shownElements(root) {
  if (root.hidden) return [];
  return [root, ...root.children.filter((child) => typeof child !== 'string').flatMap(shownElements)];
}

function menusSetUp({ settings = {}, targets = NOTHING } = {}) {
  const page = fakePage();
  const element = page.createElement('div');
  const view = page.createElement('window');
  const session = { settings: { ...defaultSettings(), ...settings } };
  const state = { targets };
  const onCommand = vi.fn();
  const onSetting = vi.fn((name, value) => {
    session.settings = { ...session.settings, [name]: value };
    menus.sync();
  });
  const menus = createMenus({ element, page, view, session, targets: () => state.targets, onCommand, onSetting });
  const byId = (id) => allElements(element).find((found) => found.id === id);
  const control = (name) => allElements(element).find((found) => nameOf(found) === name);
  const opener = (id) => allElements(element).find((found) => found.getAttribute('aria-controls') === id);
  const shownIn = (id) => shownElements(byId(id)).map(nameOf).filter(Boolean);
  const pick = (name, label) => {
    control(name).value = label;
    control(name).dispatch('change');
  };
  const setTool = (tool) => {
    session.settings = { ...session.settings, tool };
    menus.sync();
  };
  return { page, view, session, state, menus, byId, control, opener, shownIn, pick, setTool, onCommand, onSetting };
}

describe('the smart menu', () => {
  it('shows only what fits the tool, with the shared controls first', () => {
    const { shownIn, setTool } = menusSetUp();
    const expected = {
      draw: [...SHARED, ...LINE_KINDS, 'handWobble', 'boxFromThreeLines'],
      cut: [...SHARED, ...LINE_KINDS, 'handWobble'],
      move: SHARED,
      extrude: ['grid', 'snapToPoints'],
      select: [],
      erase: [],
    };
    for (const [tool, names] of Object.entries(expected)) {
      setTool(tool);
      expect(shownIn('smartMenu'), tool).toEqual(names);
    }
  });

  it('hides for Select and Erase until something is selected', () => {
    const { byId, setTool, state } = menusSetUp({ settings: { tool: 'select' } });
    const text = () => shownElements(byId('smartMenu')).map((found) => found.text).join(' ');
    expect(byId('smartMenu').hidden).toBe(true);
    setTool('erase');
    expect(byId('smartMenu').hidden).toBe(true);
    setTool('draw');
    expect(byId('smartMenu').hidden).toBe(false);
    state.targets = { selection: '2 objects', open: false, ready: new Set(['join']) };
    setTool('erase');
    expect(byId('smartMenu').hidden).toBe(false);
    expect(text()).not.toContain('Erase');
    expect(text()).toContain('2 objects selected');
  });

  it('adds the object actions while something is selected or open, for every tool', () => {
    const { shownIn, setTool, state, menus } = menusSetUp({ settings: { tool: 'select' } });
    state.targets = { selection: null, open: true, ready: new Set(['separate', 'cleanUp']) };
    menus.sync();
    expect(shownIn('smartMenu')).toEqual(ACTIONS);
    setTool('move');
    expect(shownIn('smartMenu')).toEqual([...SHARED, ...ACTIONS]);
  });

  it('grays out an action that cannot run now, and still sends its press on', () => {
    const { control, onCommand } = menusSetUp({ targets: { selection: '1 object', open: false, ready: new Set(['separate']) } });
    expect(control('separate').classList.contains('waiting')).toBe(false);
    for (const name of ['join', 'deleteSelection', 'cleanUp']) expect(control(name).classList.contains('waiting'), name).toBe(true);
    control('join').dispatch('click');
    expect(onCommand).toHaveBeenCalledWith('join');
  });

  it('marks the Clean up button and its slider for the Clean up preview', () => {
    const { byId } = menusSetUp();
    expect(allElements(byId('smartMenu')).filter((found) => found.dataset.preview).map((found) => found.dataset.preview)).toEqual(['cleanUp', 'cleanUp']);
  });
});

describe('every control', () => {
  it('has a place for every setting', () => {
    expect([...menuSettingNames()].sort()).toEqual(SETTINGS.map((setting) => setting.name).sort());
  });

  it('has one button for each command of the menus', () => {
    const { byId, control } = menusSetUp();
    const elsewhere = ['objectBar', 'looseLine', 'saveFrame', null];
    for (const row of COMMANDS.filter((entry) => !elsewhere.includes(entry.group))) expect(control(row.name), row.name).toBeDefined();
    expect(byId('fileMenu').children[0].children.map(nameOf)).toEqual(['saveFile', 'openFile', 'saveToLibrary', 'clear']);
  });
});

describe('the grid list', () => {
  it('turns the snap off, and turns it on with a size', () => {
    const { control, pick, session } = menusSetUp();
    expect(control('grid').value).toBe('0.5');
    pick('grid', 'Off');
    expect(session.settings).toMatchObject({ snapToGrid: false, gridSize: 0.5 });
    expect(control('grid').value).toBe('Off');
    pick('grid', '0.25');
    expect(session.settings).toMatchObject({ snapToGrid: true, gridSize: 0.25 });
    expect(control('grid').value).toBe('0.25');
  });
});

describe('the smoothness list', () => {
  it('is Medium at the defaults, and each choice sets values the settings allow', () => {
    const { control, pick, session } = menusSetUp();
    expect(control('smoothness').value).toBe('Medium');
    for (const label of ['Low', 'High', 'Medium']) {
      pick('smoothness', label);
      expect(control('smoothness').value).toBe(label);
      expect(checkSettings(session.settings)).toEqual(session.settings);
    }
    expect(session.settings).toEqual(defaultSettings());
  });

  it('says Custom once a slider under Advanced matches no choice', () => {
    const { control } = menusSetUp({ settings: { strokeSegments: ODD_SEGMENTS } });
    expect(control('smoothness').value).toBe('Custom');
  });
});

describe('the drop-downs', () => {
  const press = (target, button = LEFT_BUTTON) => ({ target, button });

  it('opens one at a time, and closes on a second click', () => {
    const { byId, opener } = menusSetUp();
    opener('fileMenu').dispatch('click', { detail: 1 });
    expect(byId('fileMenu').hidden).toBe(false);
    expect(opener('fileMenu').getAttribute('aria-expanded')).toBe('true');
    opener('showMenu').dispatch('click', { detail: 1 });
    expect([byId('fileMenu').hidden, byId('showMenu').hidden]).toEqual([true, false]);
    opener('showMenu').dispatch('click', { detail: 1 });
    expect(byId('showMenu').hidden).toBe(true);
  });

  it('closes the File menu after a pick, and keeps the Show menu open', () => {
    const { byId, opener } = menusSetUp();
    opener('fileMenu').dispatch('click', { detail: 1 });
    byId('fileMenu').dispatch('click');
    expect(byId('fileMenu').hidden).toBe(true);
    opener('showMenu').dispatch('click', { detail: 1 });
    byId('showMenu').dispatch('click');
    expect(byId('showMenu').hidden).toBe(false);
  });

  it('closes on a press on the drawing, which then draws or erases nothing', () => {
    const { page, view, byId, opener } = menusSetUp();
    const canvas = page.createElement('canvas');
    expect(view.dispatch('pointerdown', press(canvas)).propagationStopped).toBe(false);
    opener('showMenu').dispatch('click', { detail: 1 });
    view.dispatch('pointerdown', press(byId('showMenu').children[0]));
    expect(byId('showMenu').hidden).toBe(false);
    expect(view.dispatch('pointerdown', press(canvas)).propagationStopped).toBe(true);
    expect(byId('showMenu').hidden).toBe(true);
    opener('showMenu').dispatch('click', { detail: 1 });
    // A right-drag still turns the view.
    expect(view.dispatch('pointerdown', press(canvas, RIGHT_BUTTON)).propagationStopped).toBe(false);
    expect(byId('showMenu').hidden).toBe(true);
  });

  it('takes Escape only while a menu is open', () => {
    const { view, byId, opener } = menusSetUp();
    opener('settingsMenu').dispatch('click', { detail: 1 });
    expect(view.dispatch('keydown', { key: 'Escape' }).propagationStopped).toBe(true);
    expect(byId('settingsMenu').hidden).toBe(true);
    expect(view.dispatch('keydown', { key: 'Escape' }).propagationStopped).toBe(false);
  });

  it('opens with Enter or Space on its button, and the app keys never see them', () => {
    const { byId, opener } = menusSetUp();
    const enter = opener('advancedSettings').dispatch('keydown', { key: 'Enter' });
    expect(enter.defaultPrevented && enter.propagationStopped).toBe(true);
    expect(byId('advancedSettings').hidden).toBe(false);
    // A key held down flips it once, not over and over.
    opener('advancedSettings').dispatch('keydown', { key: ' ', repeat: true });
    expect(byId('advancedSettings').hidden).toBe(false);
    expect(opener('advancedSettings').dispatch('keydown', { key: 'k' }).propagationStopped).toBe(false);
  });
});

describe('tipSpot', () => {
  const window = { width: 1000, height: 600 };
  const tip = { width: 200, height: 60 };
  const rowBox = { left: 850, top: 300, height: 20 };

  it('goes right of the menu, or left of it near the right edge of the window', () => {
    expect(tipSpot({ side: 'beside', menuBox: { left: 10, right: 300 }, rowBox, tip, window })).toEqual({ left: 308, top: 280 });
    expect(tipSpot({ side: 'beside', menuBox: { left: 800, right: 980 }, rowBox, tip, window })).toEqual({ left: 592, top: 280 });
  });

  it('goes below a bar and stays inside the window', () => {
    expect(tipSpot({ side: 'below', menuBox: { bottom: 50 }, rowBox, tip, window })).toEqual({ left: 792, top: 58 });
  });
});

describe('the Clean up distance slider', () => {
  const stops = cleanUpDistanceStops();

  it('runs from the least to the most distance the setting allows, always rising', () => {
    expect(stops[0]).toBe(CLEAN_UP_DISTANCE_MIN);
    expect(stops[stops.length - 1]).toBe(CLEAN_UP_DISTANCE_MAX);
    stops.slice(1).forEach((stop, index) => expect(stop).toBeGreaterThan(stops[index]));
    for (const stop of stops) expect(checkSettings({ cleanUpDistance: stop })).toEqual({ cleanUpDistance: stop });
  });

  it('takes small steps at small distances and larger steps at large ones', () => {
    const steps = stops.slice(1).map((stop, index) => stop - stops[index]);
    expect(steps[0]).toBeCloseTo(MILLIMETER / 2);
    expect(steps[steps.length - 1]).toBeCloseTo(MILLIMETER * 2);
    steps.slice(1).forEach((step, index) => expect(step).toBeGreaterThanOrEqual(steps[index] - STEP_SLACK));
    expect(stops).toContain(CORNER_DISTANCE);
  });

  it('maps each slider position to its stop and back, and shows a value between stops at the closer one', () => {
    const scale = sliderScale(CLEAN_UP_SETTING, { stops });
    expect(scale.range).toEqual([0, stops.length - 1]);
    expect(scale.step).toBe(1);
    stops.forEach((stop, position) => {
      expect(scale.valueAt(position)).toBe(stop);
      expect(scale.positionOf(stop)).toBe(position);
    });
    expect(scale.valueAt(scale.positionOf(NEAR_CORNER))).toBe(CORNER_DISTANCE);
  });

  it('leaves a plain slider position as the value', () => {
    const setting = SETTINGS.find((row) => row.name === 'snapDistance');
    const scale = sliderScale(setting, { step: 1 });
    expect(scale.range).toEqual(setting.range);
    expect(scale.valueAt(SNAP_POSITION)).toBe(SNAP_POSITION);
    expect(scale.positionOf(SNAP_POSITION)).toBe(SNAP_POSITION);
  });
});
