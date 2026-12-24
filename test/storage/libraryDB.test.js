// The library database, on fake-indexeddb: tiles in and out, newest first,
// renaming, and the upgrade that drops the old app's tiles.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createLibraryDB } from '../../src/storage/libraryDB.js';

const DATABASE_NAME = 'line-cube';
const OLD_VERSION = 1;
const OLD_STORE = 'shapes';

function tile(name, savedAt) {
  return { name, thumb: `data:image/png;base64,${name}`, savedAt, file: `{"name": "${name}"}\n` };
}

function openOldDatabase(databases) {
  return new Promise((resolve, reject) => {
    const request = databases.open(DATABASE_NAME, OLD_VERSION);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(OLD_STORE, { keyPath: 'id', autoIncrement: true });
      store.add({ name: 'old tile', shape: '{}' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

describe('libraryDB', () => {
  it('saves, gets, lists newest first and deletes tiles', async () => {
    const library = createLibraryDB({ databases: new IDBFactory() });
    const older = await library.save(tile('chair', '2026-12-20T10:00:00.000Z'));
    const newer = await library.save(tile('table', '2026-12-22T10:00:00.000Z'));
    expect(older.id).not.toBe(newer.id);
    expect(await library.get(older.id)).toEqual(older);
    expect((await library.list()).map((item) => item.name)).toEqual(['table', 'chair']);
    await library.delete(older.id);
    expect(await library.get(older.id)).toBeNull();
    expect(await library.list()).toEqual([newer]);
  });

  it('renames one tile and keeps its id, picture, date and file', async () => {
    const library = createLibraryDB({ databases: new IDBFactory() });
    const chair = await library.save(tile('chair', '2026-12-20T10:00:00.000Z'));
    const table = await library.save(tile('table', '2026-12-22T10:00:00.000Z'));
    const renamed = await library.rename(chair.id, 'armchair');
    expect(renamed).toEqual({ ...chair, name: 'armchair' });
    expect(await library.get(chair.id)).toEqual({ ...chair, name: 'armchair' });
    expect(await library.get(table.id)).toEqual(table);
    expect((await library.list()).map((item) => item.name)).toEqual(['table', 'armchair']);
  });

  it('renaming a tile that is gone fails and adds nothing', async () => {
    const library = createLibraryDB({ databases: new IDBFactory() });
    const chair = await library.save(tile('chair', '2026-12-20T10:00:00.000Z'));
    await library.delete(chair.id);
    await expect(library.rename(chair.id, 'armchair')).rejects.toThrow('that shape is no longer in the library');
    expect(await library.list()).toEqual([]);
  });

  it('drops the old app tiles when it upgrades the database', async () => {
    const databases = new IDBFactory();
    const old = await openOldDatabase(databases);
    old.close();
    const library = createLibraryDB({ databases });
    expect(await library.list()).toEqual([]);
    const reopened = await new Promise((resolve) => {
      const request = databases.open(DATABASE_NAME);
      request.onsuccess = () => resolve(request.result);
    });
    expect([...reopened.objectStoreNames]).toEqual(['tiles']);
    reopened.close();
  });
});
