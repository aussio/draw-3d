# doc/

The drawing as data: shapes, objects and every edit to them. This is the only code that changes a shape. It never reads settings, so a value such as `segments` or `detail` comes in as an argument. Nothing here touches the DOM or uses Three.js scene objects. Three.js math classes are fine.

Imports from: `core/`. Files in `doc/` may import each other.

| File | Job |
|---|---|
| `shape.js` | The points, lines and faces of one shape, the one id counter they share, and lookup maps for the queries. |
| `scene.js` | Objects and shapes, the model-wide counter for `s` and `o` ids, plain data in and out, `extract`, and the one conversion between world space and object space. `objectName(object)` gives the name to show, or "Object 4" for an object with no name. |
| `faceFinding.js` | The faces that a new line makes: it splits a face that the line runs across, or fills the loops that the line closes. It also turns faces so that they point outward. |
| `edits.js` | Every edit as a function `(scene, args)`. `separate` with an `edgeId` moves only the piece that holds that line, for "Make new object". |
| `cleanUp.js` | The clean up edit, `cleanUp(scene, { objectId, weldDistance, pointIds })`. It returns how many points, lines and faces went, and `changed`. See "What clean up does" below. |

Items in a shape are frozen. Code outside `doc/` reads them, and changes them only through an edit. `scene.toData()` gives exactly the `model` part of plain scene data, so `writeScene({ model: scene.toData(), view })` writes a file. Edits take positions in object space. A tool converts through `scene.space(objectId)`.

New points round to the file's 6 decimals when an edit makes them. Ids come only from the counters, so the same edits on the same scene always give the same ids and the same file bytes.

## What clean up does

Cuts leave points, lines and faces behind that the user did not draw. Clean up removes them. The steps repeat until a round changes nothing.

1. Weld. A point joins the closest older point that is closer than `weldDistance`. The older point stays where it is. A line between the two goes. Two straight lines that now join the same two points become one line.
2. Fold spikes. A face that runs out along a straight line and turns straight back along part of it gets a spike. The long line is cut short, and the faces that used it run on along the short line, so no gap opens.
3. Remove leftovers. A line that a face used before the clean up, and that no face uses now, goes. So does a point with no lines left.
4. Remove spare points. A point with exactly two straight lines, which run on in one straight line and which the same faces use, goes. The older line keeps its id and reaches to the far end of the other line.

A face that ends up with fewer than 3 lines goes only when it has no area. Its area must be under half its length all the way round times the larger of `weldDistance` and `ON_SURFACE_TOLERANCE`. A step that would remove a face with area, make a face's loop touch itself, or give two faces one outline does not happen.

Clean up keeps the user's work. It never joins two faces, so a line drawn across a face stays. A point where three or more lines meet stays. A curved line is never joined to another line, and a weld only moves its end when its curve still fits. A loose line with no face stays, because no face used it before the clean up.

## How to add an edit

1. Add one exported function to `edits.js` that takes `(scene, args)`, with `args` as one object of named values. Put it under a heading comment like the other edits.
2. Find the shape through `scene.shapeOfObject(objectId)`. Change it only through the shape's functions, such as `addEdge` or `updateFace`.
3. Take every value that a setting controls as an argument with a default. Do not import the settings.
4. Return only what the caller needs, such as a new id. Return nothing when the caller needs nothing.
5. Check the ids from `args` before the first change, so that a bad id throws before the shape changes.
6. Keep face fields: a face that splits gives each piece a copy of its fields, and a merged face keeps the fields of the face with the lower id. `faceFields` in `shape.js` copies them.
7. Add tests to `test/doc/edits.test.js`. Build on the files in `test/shapes/` through `sceneFromFile` in `test/doc/shapeChecks.js`, or on a shape that the test draws.
