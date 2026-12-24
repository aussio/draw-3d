// Small stand-ins for the browser stores, passed to the app parts as needs.

// A Storage that keeps its values in memory, like localStorage.
export function memoryStorage(values = {}) {
  const items = new Map(Object.entries(values));
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
  };
}

// A Storage whose every call throws, as Safari's does when storage is blocked.
export function blockedStorage() {
  const refuse = () => {
    throw new Error('The operation is insecure.');
  };
  return { getItem: refuse, setItem: refuse, removeItem: refuse };
}

// A file picker and download that keep everything in memory. `picks` lists
// what pickFile gives, in order.
export function memoryFileIO(picks = []) {
  const downloads = [];
  return {
    downloads,
    download: (fileName, text) => downloads.push({ fileName, text }),
    pickFile: async () => picks.shift() ?? null,
  };
}

// A library store that keeps its tiles in memory.
export function memoryLibrary() {
  const tiles = new Map();
  let nextId = 1;
  return {
    tiles,
    save: async (tile) => {
      const stored = { ...tile, id: nextId++ };
      tiles.set(stored.id, stored);
      return stored;
    },
    get: async (id) => tiles.get(id) ?? null,
    rename: async (id, name) => {
      if (!tiles.has(id)) throw new Error('that shape is no longer in the library');
      const renamed = { ...tiles.get(id), name };
      tiles.set(id, renamed);
      return renamed;
    },
    list: async () => [...tiles.values()],
    delete: async (id) => tiles.delete(id),
  };
}
