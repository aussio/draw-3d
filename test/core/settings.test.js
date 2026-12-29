import { describe, expect, it } from 'vitest';
import { CLEAN_UP_DISTANCE_MAX, CLEAN_UP_DISTANCE_MIN, SETTINGS, checkSettings, defaultSettings } from '../../src/core/settings.js';
import { ON_SURFACE_TOLERANCE } from '../../src/core/tolerances.js';

// The Clean up distance in the user's corners test: about 26 mm.
const CORNER_DISTANCE = 0.026;

describe('settings', () => {
  it('gives every setting a default that passes its own check', () => {
    const defaults = defaultSettings();
    expect(Object.keys(defaults)).toHaveLength(SETTINGS.length);
    expect(checkSettings(defaults)).toEqual(defaults);
  });

  it('has the new drawing settings with the planned defaults', () => {
    const defaults = defaultSettings();
    expect(defaults.strokeSegments).toBe(16);
    expect(defaults.patchDetail).toBe(16);
    expect(defaults).toHaveProperty('strokeTolerance');
    expect(defaults).toHaveProperty('maximumStrokePoints');
  });

  it('has Show openings, off at first, as a true or false setting', () => {
    expect(defaultSettings().showOpenings).toBe(false);
    expect(checkSettings({ showOpenings: true })).toEqual({ showOpenings: true });
    expect(checkSettings({ showOpenings: 'yes' })).toEqual({});
  });

  it('has Show lines, on at first, so a file without it opens with its lines shown', () => {
    expect(defaultSettings().showLines).toBe(true);
    expect(checkSettings({ showLines: false })).toEqual({ showLines: false });
    expect(checkSettings({ showLines: 'yes' })).toEqual({});
  });

  it('uses the glossary names', () => {
    const defaults = defaultSettings();
    expect(defaults).toHaveProperty('showFaces');
    expect(defaults).toHaveProperty('boxFromThreeLines');
    expect(defaults).not.toHaveProperty('autoFaces');
    expect(defaults).not.toHaveProperty('boxMode');
  });

  it('keeps good values', () => {
    const good = {
      tool: 'cut',
      lineDirection: 'free',
      showFaces: false,
      gridSize: 1,
      snapDistance: 0,
      handWobble: 2,
      strokeTolerance: 0.01,
      maximumStrokePoints: 1024,
      strokeSegments: 1,
      patchDetail: 256,
    };
    expect(checkSettings(good)).toEqual(good);
  });

  it('drops bad values and keeps the good ones beside them', () => {
    const checked = checkSettings({
      tool: 'paint',
      showFaces: 'yes',
      gridSize: '0.5',
      snapDistance: 31,
      handWobble: Number.NaN,
      strokeTolerance: 0,
      maximumStrokePoints: 2.5,
      strokeSegments: 257,
      patchDetail: 0,
      autoFaces: true,
      boxFromThreeLines: true,
    });
    expect(checked).toEqual({ boxFromThreeLines: true });
  });

  it('gives nothing back for values that are not an object', () => {
    expect(checkSettings(null)).toEqual({});
    expect(checkSettings('showFaces')).toEqual({});
    expect(checkSettings([true])).toEqual({});
  });

  it('has a Clean up distance of 1 mm by default, from 1 mm up to 50 mm', () => {
    expect(defaultSettings().cleanUpDistance).toBe(ON_SURFACE_TOLERANCE);
    expect([CLEAN_UP_DISTANCE_MIN, CLEAN_UP_DISTANCE_MAX]).toEqual([0.001, 0.05]);
    expect(checkSettings({ cleanUpDistance: CORNER_DISTANCE })).toEqual({ cleanUpDistance: CORNER_DISTANCE });
    expect(checkSettings({ cleanUpDistance: CLEAN_UP_DISTANCE_MAX })).toEqual({ cleanUpDistance: CLEAN_UP_DISTANCE_MAX });
    for (const bad of [CLEAN_UP_DISTANCE_MIN / 2, CLEAN_UP_DISTANCE_MAX * 2, 0, -CORNER_DISTANCE, '0.026', Number.NaN]) {
      expect(checkSettings({ cleanUpDistance: bad }), String(bad)).toEqual({});
    }
  });

  it('cannot be changed by a caller', () => {
    expect(Object.isFrozen(SETTINGS)).toBe(true);
    expect(Object.isFrozen(SETTINGS[0])).toBe(true);
  });
});
