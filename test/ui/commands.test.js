// The command table: every button and key as plain data, and the
// menus' place for every setting.
import { describe, expect, it } from 'vitest';
import { SETTINGS, checkSettings, defaultSettings } from '../../src/core/settings.js';
import { COMMANDS, command, findCommand, keyHint, keysOf, settingValueAfter } from '../../src/ui/commands.js';
import { menuSettingNames } from '../../src/ui/menus.js';

const press = (key, modifiers = {}) => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...modifiers });

describe('command table', () => {
  it('gives every command its own name and every key one command', () => {
    expect(new Set(COMMANDS.map((row) => row.name)).size).toBe(COMMANDS.length);
    const keys = COMMANDS.flatMap(keysOf);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('gives every row a label and a tooltip', () => {
    for (const row of COMMANDS) {
      expect(row.label, row.name).toBeTruthy();
      expect(row.tooltip, row.name).toBeTruthy();
    }
  });

  it('only sets values the settings table allows', () => {
    for (const row of COMMANDS.filter((entry) => entry.setting)) {
      const value = settingValueAfter(row, SETTINGS.find((setting) => setting.name === row.setting).default);
      expect(checkSettings({ [row.setting]: value }), row.name).toEqual({ [row.setting]: value });
    }
  });

  it('has a key for Select, Move, Extrude, Cut and Erase', () => {
    const toolValues = COMMANDS.filter((row) => row.setting === 'tool').map((row) => row.value);
    expect(toolValues).toEqual(['draw', 'select', 'move', 'extrude', 'cut', 'erase']);
    expect(['s', 'v', 't', 'c', 'e'].map((key) => findCommand(press(key)).name)).toEqual(['selectTool', 'moveTool', 'extrudeTool', 'cutTool', 'eraseTool']);
  });

  it('has K for Clean up', () => {
    expect(findCommand(press('k')).name).toBe('cleanUp');
    expect(command('cleanUpAfterCut').setting).toBe('cleanUpAfterCut');
  });

  it('has I for Show lines, a switch in the menus', () => {
    expect(findCommand(press('i')).name).toBe('showLines');
    expect(command('showLines').setting).toBe('showLines');
    expect(settingValueAfter(command('showLines'), true)).toBe(false);
    expect(menuSettingNames()).toContain('showLines');
  });

  it('has R for Circle and U for Arc, which go back to Line on a second press', () => {
    expect(findCommand(press('r')).name).toBe('lineKindCircle');
    expect(findCommand(press('u')).name).toBe('lineKindArc');
    expect(defaultSettings().lineKind).toBe('line');
    for (const kind of ['Circle', 'Arc']) {
      const row = command(`lineKind${kind}`);
      expect(settingValueAfter(row, 'line')).toBe(kind.toLowerCase());
      expect(settingValueAfter(row, kind.toLowerCase())).toBe('line');
    }
  });

  it('has O for Show openings, a switch that starts off', () => {
    expect(findCommand(press('o')).name).toBe('showOpenings');
    expect(findCommand(press('o', { metaKey: true })).name).toBe('openFile');
    expect(command('showOpenings').setting).toBe('showOpenings');
    expect(command('showOpenings').value).toBeUndefined();
    expect(defaultSettings().showOpenings).toBe(false);
    expect(settingValueAfter(command('showOpenings'), false)).toBe(true);
    expect(menuSettingNames()).toContain('showOpenings');
  });

  it('has Delete and Backspace for Delete, which never runs while the user types', () => {
    expect(findCommand(press('Backspace')).name).toBe('deleteSelection');
    expect(findCommand(press('Delete')).name).toBe('deleteSelection');
    expect(command('deleteSelection').group).toBe('objects');
    expect(command('deleteSelection').whileTyping).toBeFalsy();
    expect(keyHint(command('deleteSelection'))).toBeNull();
  });

  it('has ⌘C and ⌘V for Copy and Paste, which the browser turns into its own events', () => {
    expect(findCommand(press('c', { metaKey: true })).name).toBe('copy');
    expect(findCommand(press('v', { ctrlKey: true })).name).toBe('paste');
    expect(COMMANDS.filter((row) => row.browserEvent).map((row) => row.name)).toEqual(['copy', 'paste']);
    expect(findCommand(press('c')).name).toBe('cutTool');
    expect(findCommand(press('v')).name).toBe('moveTool');
  });

  it('has J for Join, and no key for the other object rows', () => {
    expect(findCommand(press('j')).name).toBe('join');
    expect(['separate', 'done', 'makeNewObject'].map((name) => command(name).key)).toEqual([null, null, null]);
  });

    it('cannot be changed', () => {
    expect(Object.isFrozen(COMMANDS)).toBe(true);
    expect(Object.isFrozen(COMMANDS[0])).toBe(true);
  });

  it('throws for a command that does not exist', () => {
    expect(() => command('noSuchTool')).toThrow('noSuchTool');
  });
});

describe('findCommand', () => {
  it('finds plain keys with or without Shift, which turns snapping off', () => {
    expect(findCommand(press('x')).name).toBe('xDirection');
    expect(findCommand(press('X', { shiftKey: true })).name).toBe('xDirection');
    expect(findCommand(press('Escape')).name).toBe('escape');
  });

  it('tells ⌘Z from ⇧⌘Z, and Ctrl counts as ⌘', () => {
    expect(findCommand(press('z', { metaKey: true })).name).toBe('undo');
    expect(findCommand(press('z', { metaKey: true, shiftKey: true })).name).toBe('redo');
    expect(findCommand(press('z', { ctrlKey: true })).name).toBe('undo');
    expect(findCommand(press('s', { metaKey: true, shiftKey: true })).name).toBe('saveFile');
    expect(findCommand(press('o', { metaKey: true })).name).toBe('openFile');
  });

  it('finds the library keys: ⌘S saves to the library, Enter saves the tile', () => {
    expect(findCommand(press('s', { metaKey: true })).name).toBe('saveToLibrary');
    expect(findCommand(press('Enter')).name).toBe('saveTile');
  });

  it('lets only the file, library and Escape keys run while the user types a name', () => {
    const typingNames = COMMANDS.filter((row) => row.whileTyping).map((row) => row.name);
    expect(typingNames).toEqual(['saveFile', 'openFile', 'saveToLibrary', 'saveTile', 'escape']);
    expect(findCommand(press('s', { metaKey: true, shiftKey: true })).whileTyping).toBe(true);
  });

  it('leaves ⌘ with a plain key, Alt keys and unknown keys alone', () => {
    expect(findCommand(press('x', { metaKey: true }))).toBeNull();
    expect(findCommand(press('z', { altKey: true }))).toBeNull();
    expect(findCommand(press('q'))).toBeNull();
  });
});

describe('settingValueAfter', () => {
  it('flips a checkbox', () => {
    expect(settingValueAfter(command('showFaces'), true)).toBe(false);
  });

  it('sets a direction, and pressing the same direction again goes back to auto', () => {
    expect(settingValueAfter(command('xDirection'), 'auto')).toBe('x');
    expect(settingValueAfter(command('xDirection'), 'x')).toBe('auto');
    expect(settingValueAfter(command('autoDirection'), 'auto')).toBe('auto');
  });
});

describe('keyHint', () => {
  it('shows single keys that differ from the label', () => {
    expect(keyHint(command('drawTool'))).toBe('D');
    expect(keyHint(command('xDirection'))).toBeNull();
    expect(keyHint(command('undo'))).toBeNull();
  });
});

describe('panel', () => {
  it('has a place for every setting', () => {
    const shown = menuSettingNames().sort();
    expect(shown).toEqual(SETTINGS.map((setting) => setting.name).sort());
  });
});
