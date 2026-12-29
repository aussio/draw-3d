# core/

Pure math and plain data that every other layer builds on: shared tolerances, the curve table, path fit, flat geometry and the settings table. Nothing here keeps state, touches the DOM or uses Three.js scene objects. Three.js math classes are fine.

Imports from: no other layer. Files in `core/` may import each other.

| File | Job |
|---|---|
| `tolerances.js` | Every shared tolerance and the rounding to the file's decimals. `roundPosition` rounds a new point. `SAME_DIRECTION_COSINE` is the limit for two directions that count as the same. |
| `curves.js` | One table entry per curve type (`line`, `path`). A path can be open or closed. `curvePoints(curve, a, b, segments)` gives the points of a line that is not in a shape. `segmentsForNewLine(curve, strokeSegments)` gives the number of pieces of a new line. |
| `strokeFit.js` | Pen points to a path curve, open or closed. |
| `arcs.js` | The points of true circles and arcs. `circlePoints` works from the middle and a spot on the circle, and `arcPoints` from the two ends and the top. `arcTopLine` gives the line that the top of an arc can be on, and the two spots on it that make a half circle. |
| `planar.js` | Plane of a loop, flat positions and back (`toFlat`, `fromFlat`), areas, inside tests, crossings, triangles. `triangulateFlat` turns all triangles of a face together when they come out clockwise, so thin triangles from points in a row keep the face's direction. `planeThrough` gives the plane of a loop, `heightAbove` says how far a spot is off a plane, and `isOnPlane` whether points lie on it. The small math on positions is here too: `distance`, `flatDistance`, `mix`, `sameSpot` and `positiveModulo`. So are `byNumber`, which sorts ids, and `rangeOf`, the smallest and the largest of some numbers. |
| `paths.js` | Lines as lists of points: the length of a line, the distance to it, the nearest spot on it, a part of it, where lines cross or run along each other, and the parts of a line inside an outline. |
| `flatAreas.js` | The areas that a drawing of flat lines closes off (`walkedAreas`, `ringsOf`), a spot well inside an area, and the middle of areas. `grownLoop` moves the sides of a loop outward. `sideOfLine` gives the side of an open line that holds a spot. |
| `freeze.js` | `deepFreeze(value)` stops any later change to a value and to everything inside it. |
| `settings.js` | The settings table and its check. |
| `statusText.js` | `errorText(text)` marks a status line text as an error: the user's action did not happen or failed. Every other status text is a plain string. `readStatusText` reads either as `{ text, error }`. |

Positions are plain `[x, y, z]` arrays, the same as in the file. A straight line's curve is `{ type: 'line' }`, which is `STRAIGHT_CURVE` in `curves.js`.

## How to add

- **A curve type.** Add one entry to the table in `curves.js` with the same functions as `line` and `path`. Every function works from the curve and positions, such as the two end positions, and never from ids. Add a new function to every entry only when a real caller needs it. The table test in `test/core/curves.test.js` lists the functions, so update it too.
- **A setting.** Add one row to `SETTINGS` in `settings.js` with its name, default, type and range or choices. The saved preferences and the settings in an opened file are checked against it. The menus also need a control for it, as `src/ui/README.md` says.
- **A tolerance.** If more than one file uses it, add it to `tolerances.js` with a comment that gives the reason for its size. Keep the order `ROUND_STEP < POINT_JOIN_DISTANCE < ON_SURFACE_TOLERANCE`, which a test checks.
