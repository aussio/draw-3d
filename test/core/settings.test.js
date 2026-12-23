import { describe, expect, it } from 'vitest';
import { SETTINGS, checkSettings, defaultSettings } from '../../src/core/settings.js';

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

  it('cannot be changed by a caller', () => {
    expect(Object.isFrozen(SETTINGS)).toBe(true);
    expect(Object.isFrozen(SETTINGS[0])).toBe(true);
  });
});
