# Agent notes

## Design

- [docs/architecture.md](docs/architecture.md) holds the layers, the names, the tool interface and where new code goes. Read it before you add or move code.
- [docs/format-v3.md](docs/format-v3.md) is the scene file format. The app reads and writes only this version.

## Code

- Every number that means something is a named constant at the top of its file. This covers sizes, tolerances, colors, timings and limits, so a value is tuned in one place. Tolerances that several files share live in one shared file. Bare numbers are for plain math only: 0, 1, 2, -1, a half, and 3 for x, y and z.
- Apply the rule to the code you write or change.

## Bug reports

Every bug report comes with the user's real shape: either the name of a library tile or a scene file. Work only from that shape. If a bug report gives a name, it is most likely a library tile. Look it up in the library first. If a report has no shape, ask the user for one and wait for it before you start. Guessing the shape from screenshots wastes time and tests the wrong thing.

How to load each:

- A library tile lives in the user's browser, in IndexedDB database `line-cube`, store `tiles`. Each tile is `{ id, name, thumb, savedAt, file }`. Read it from the user's tab with a read-only script and look it up by `name`. Its `file` field is version 3 scene text. Open it in your own test page with `window.lineCube.openText(file, name)`. The user's tab is theirs: only read from it, and never click in it, reload it or open another page in it.
- A scene file is the `.json` from Save file (see `src/format/sceneFormat.js` and `docs/format-v3.md`). Copy it into `.scratch/` (git-ignored) and open it in your own test page with `?scene=.scratch/<file>.json`, or call `window.lineCube.openText(text, name)` (see `src/debug.js`).
