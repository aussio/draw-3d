// The library's tiles in the browser's IndexedDB. A tile is
// { id, name, thumb, savedAt, file }, where `file` is the text of a scene
// file: version 4, or version 3 in older tiles, which the reader upgrades on
// open. This file stores the text as it is and never reads it.

// Version 1 of this database held the old app's tiles in the store `shapes`.
// Version 2 drops them, because the app reads only version 3 files.
const DATABASE_NAME = 'line-cube';
const DATABASE_VERSION = 2;
const OLD_STORE = 'shapes';
const TILE_STORE = 'tiles';

const READ_ONLY = 'readonly';
const READ_WRITE = 'readwrite';

// needs:
//   databases  the IndexedDB factory, such as window.indexedDB.
//   name       the database name; tests may give their own.
export function createLibraryDB({ databases = globalThis.indexedDB, name = DATABASE_NAME } = {}) {
  // Opened on first use, so start-up never waits for it.
  let opening = null;

  function database() {
    opening ??= openDatabase(databases, name);
    return opening;
  }

  async function run(mode, request) {
    const opened = await database();
    return new Promise((resolve, reject) => {
      const transaction = opened.transaction(TILE_STORE, mode);
      const pending = request(transaction.objectStore(TILE_STORE));
      transaction.oncomplete = () => resolve(pending.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  // Every tile, newest first.
  async function list() {
    const tiles = await run(READ_ONLY, (store) => store.getAll());
    return tiles.sort(newestFirst);
  }

  // Stores { name, thumb, savedAt, file } and returns the tile with its new id.
  async function save(tile) {
    const id = await run(READ_WRITE, (store) => store.add(tile));
    return { ...tile, id };
  }

  // The tile with this id, or null.
  async function get(id) {
    return (await run(READ_ONLY, (store) => store.get(id))) ?? null;
  }

  // Gives the tile with this id a new name and returns the renamed tile. It
  // reads the tile and writes it back in one step, so its id, picture, date
  // and file stay as they are. Fails if no tile has this id.
  async function rename(id, name) {
    let renamed = null;
    await run(READ_WRITE, (store) => {
      const reading = store.get(id);
      reading.onsuccess = () => {
        if (!reading.result) return;
        renamed = { ...reading.result, name };
        store.put(renamed);
      };
      return reading;
    });
    if (!renamed) throw new Error('that shape is no longer in the library');
    return renamed;
  }

  async function deleteTile(id) {
    await run(READ_WRITE, (store) => store.delete(id));
  }

  return { list, save, get, rename, delete: deleteTile };
}

function openDatabase(databases, name) {
  return new Promise((resolve, reject) => {
    const request = databases.open(name, DATABASE_VERSION);
    request.onupgradeneeded = () => upgrade(request.result);
    request.onsuccess = () => {
      const opened = request.result;
      // Lets a newer version of the app in another tab upgrade the database.
      opened.onversionchange = () => opened.close();
      resolve(opened);
    };
    request.onerror = () => reject(request.error);
  });
}

function upgrade(opened) {
  if (opened.objectStoreNames.contains(OLD_STORE)) opened.deleteObjectStore(OLD_STORE);
  if (!opened.objectStoreNames.contains(TILE_STORE)) opened.createObjectStore(TILE_STORE, { keyPath: 'id', autoIncrement: true });
}

// savedAt is an ISO date, so text order is time order.
function newestFirst(first, second) {
  if (first.savedAt === second.savedAt) return 0;
  return first.savedAt < second.savedAt ? 1 : -1;
}
