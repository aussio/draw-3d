# core/

Pure math and plain data that every other layer builds on: shared tolerances, the curve table, path fit, flat geometry and the settings table. Nothing here keeps state, touches the DOM or uses Three.js scene objects. Three.js math classes are fine.

Imports from: no other layer. Files in `core/` may import each other.

| File | Job |
|---|---|
| `tolerances.js` | Every shared tolerance and the rounding to the file's decimals. |
| `curves.js` | One table entry per curve type (`line`, `path`). A path can be open or closed. |
| `strokeFit.js` | Pen points to a path curve, open or closed. |
| `planar.js` | Plane of a loop, flat positions, areas, inside tests, crossings, triangles. `triangulateFlat` turns all triangles of a face together when they come out clockwise, so thin triangles from points in a row keep the face's direction. |
| `settings.js` | The settings table and its check. |
| `statusText.js` | `errorText(text)` marks a status line text as an error: the user's action did not happen or failed. Every other status text is a plain string. `readStatusText` reads either as `{ text, error }`. |

Positions are plain `[x, y, z]` arrays, the same as in the file. A straight line's curve is `{ type: 'line' }`.

## How to add

- **A curve type.** Add one entry to the table in `curves.js` with the same functions as `line` and `path`. Every function works from the curve and positions, such as the two end positions, and never from ids. Add a new function to every entry only when a real caller needs it. The table test in `test/core/curves.test.js` lists the functions, so update it too.
- **A setting.** Add one row to `SETTINGS` in `settings.js` with its name, default, type and range or choices. The saved preferences and the settings in an opened file are checked against it. The panel also needs a control for it, as `src/ui/README.md` says.
- **A tolerance.** If more than one file uses it, add it to `tolerances.js` with a comment that gives the reason for its size. Keep the order `ROUND_STEP < POINT_JOIN_DISTANCE < ON_SURFACE_TOLERANCE`, which a test checks.
