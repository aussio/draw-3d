# Agent notes

## Bug reports

Every bug report links to the shape that shows the bug: either a library tile (by name) or a scene file. Reproduce the bug from that shape. If a report has no shape, ask the user to save one before you rebuild the case by hand.

How to load each:

- A library tile lives in the user's browser, in IndexedDB database `line-cube`, store `shapes`. Read it from the user's tab with a read-only script (look it up by `name`; `shape` is a model snapshot JSON string). The user's tab is theirs: read only, and do not click, reload or navigate it.
- A scene file is the `.json` from Save file (see `src/sceneFile.js`). Copy it into `.scratch/` (git-ignored) and open it in your own test page with `?scene=.scratch/<file>.json`, or call `window.lineCube.sceneFile.load(text, name)`. A bare model snapshot loads the same way.
