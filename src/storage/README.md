# storage/

The browser's stores: files on the user's computer, the library database and the saved preferences. These files only move text and plain values. They never read a scene file; the file actions in `app/` do that.

Imports from: nothing in `src/`. The layer rules allow `doc/` and `core/`. It must not import `format/` or `mesh/`, which sit on the same row. Each part takes its browser object as a need with the real one as the default, so tests pass small fakes.

| File | Job |
|---|---|
| `fileIO.js` | `download(fileName, text)`, `pickFile()`, which resolves to `{ name, text }` or null, and `readFile(file)` for a dropped file. |
| `libraryDB.js` | Library tiles in IndexedDB: `list()`, newest first, `save(tile)`, `get(id)`, `rename(id, name)` and `delete(id)`. `rename` reads the tile and writes it back with the new name in one step, so the id, picture, date and file stay the same. It fails if the tile is gone. A tile is `{ id, name, thumb, savedAt, file }`, and `file` is scene text: version 4, or version 3 in older tiles. The file reader upgrades version 3 text each time a tile opens. The stored text is never rewritten. |
| `prefs.js` | The saved preferences in localStorage: `load()` and `save(values)`. Neither ever throws, so a blocked store never stops start-up. |

The library uses database `line-cube` at version 2, with the store `tiles`. Opening it drops version 1's `shapes` store, which held the old app's tiles. The preferences keep the old key `lineCube.settings`; the session checks every value against the settings table when it loads.

## How to add

- **A new store.** Add one file with a `createX(needs)` function. Take the browser object, such as `indexedDB` or `localStorage`, as a need with the real one as the default. Wrap calls that can throw when a failure must not stop the app. Add a test in `test/storage/` with a fake.
- **A change to the library's records.** Raise `DATABASE_VERSION` in `libraryDB.js` and change the stores in `upgrade`. Old tiles that the app can no longer read are dropped, not changed.
