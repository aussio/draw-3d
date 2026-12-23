// The saved preferences: values in and out, and a store that refuses.
import { describe, expect, it } from 'vitest';
import { createPrefs } from '../../src/storage/prefs.js';
import { blockedStorage, memoryStorage } from '../app/fakes.js';

const KEY = 'test.settings';

describe('prefs', () => {
  it('saves values and loads them back', () => {
    const storage = memoryStorage();
    const prefs = createPrefs({ openStorage: () => storage, key: KEY });
    expect(prefs.load()).toEqual({});
    expect(prefs.save({ gridSize: 1 })).toBe(true);
    expect(prefs.load()).toEqual({ gridSize: 1 });
  });

  it('loads {} from text that is not a JSON object', () => {
    for (const text of ['{not json', '[1, 2]', '7', 'null']) {
      const prefs = createPrefs({ openStorage: () => memoryStorage({ [KEY]: text }), key: KEY });
      expect(prefs.load()).toEqual({});
    }
  });

  it('never throws when the store throws', () => {
    const prefs = createPrefs({ openStorage: () => blockedStorage(), key: KEY });
    expect(prefs.load()).toEqual({});
    expect(prefs.save({ gridSize: 1 })).toBe(false);
  });

  it('never throws when opening the store throws, or there is no store', () => {
    const throwing = createPrefs({
      openStorage: () => {
        throw new Error('SecurityError');
      },
    });
    expect(throwing.load()).toEqual({});
    expect(throwing.save({})).toBe(false);
    const missing = createPrefs({ openStorage: () => undefined });
    expect(missing.load()).toEqual({});
    expect(missing.save({})).toBe(false);
  });
});
