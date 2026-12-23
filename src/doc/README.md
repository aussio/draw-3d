# doc/

The drawing as data: shapes, objects and every edit to them. This is the only code that changes a shape. It never reads settings, so a value such as `segments` or `detail` comes in as an argument. Nothing here touches the DOM or uses Three.js scene objects. Three.js math classes are fine.

Imports from: `core/`. Files in `doc/` may import each other.

| File | Job |
|---|---|
| `shape.js` | The points, lines and faces of one shape, the one id counter they share, and lookup maps for the queries. |
| `scene.js` | Objects and shapes, the model-wide counter for `s` and `o` ids, plain data in and out, `extract`, and the one conversion between world space and object space. `objectName(object)` gives the name to show, or "Object 4" for an object with no name. |
| `faceFinding.js` | The faces that a new line makes: it splits a face that the line runs across, or fills the loops that the line closes. It also turns faces so that they point outward. |
| `edits.js` | Every edit as a function `(scene, args)`. `separate` with an `edgeId` moves only the piece that holds that line, for "Make new object". |

Items in a shape are frozen. Code outside `doc/` reads them, and changes them only through an edit. `scene.toData()` gives exactly the `model` part of plain scene data, so `writeScene({ model: scene.toData(), view })` writes a file. Edits take positions in object space. A tool converts through `scene.space(objectId)`.

New points round to the file's 6 decimals when an edit makes them. Ids come only from the counters, so the same edits on the same scene always give the same ids and the same file bytes.

## How to add an edit

1. Add one exported function to `edits.js` that takes `(scene, args)`, with `args` as one object of named values. Put it under a heading comment like the other edits.
2. Find the shape through `scene.shapeOfObject(objectId)`. Change it only through the shape's functions, such as `addEdge` or `updateFace`.
3. Take every value that a setting controls as an argument with a default. Do not import the settings.
4. Return only what the caller needs, such as a new id. Return nothing when the caller needs nothing.
5. Check the ids from `args` before the first change, so that a bad id throws before the shape changes.
6. Keep face fields: a face that splits gives each piece a copy of its fields, and a merged face keeps the fields of the face with the lower id. `faceFields` in `shape.js` copies them.
7. Add tests to `test/doc/edits.test.js`. Build on the files in `test/shapes/` through `sceneFromFile` in `test/doc/shapeChecks.js`, or on a shape that the test draws.
