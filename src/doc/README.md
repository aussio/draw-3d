# doc/

The drawing as data: shapes, objects and every edit to them. This is the only code that changes a shape. It never reads settings, so a value such as `segments` or `detail` comes in as an argument. Nothing here touches the DOM or uses Three.js scene objects. Three.js math classes are fine.

Imports from: `core/`. Files in `doc/` may import each other.

| File | Job |
|---|---|
| `shape.js` | The points, lines and faces of one shape, the one id counter they share, and lookup maps for the queries. |
| `scene.js` | Objects and shapes, the model-wide counter for `s` and `o` ids, plain data in and out, `extract`, and the one conversion between world space and object space. `objectName(object)` gives the name to show, or "Object 4" for an object with no name. |
| `faceFinding.js` | The faces that a new line makes: it splits a face that the line runs across, or fills the loops that the line closes. It also turns faces so that they point outward. |
| `edits.js` | Every edit as a function `(scene, args)`. `separate` with an `edgeId` moves only the piece that holds that line, for "Make new object". `joinObjects` welds points that touch, splits a line where a point of another object lands in its middle, and then removes inside faces. |
| `insideFaces.js` | Finds and removes the faces that Join or drawing closes inside a solid. See "Inside faces" below. |
| `cleanUp.js` | The clean up edit, `cleanUp(scene, { objectId, weldDistance, pointIds, onWeld })`. It returns how many points, lines and faces went, and `changed`. `onWeld(from, into)`, if given, hears each weld. See "What clean up does" below. |
| `cleanUpPreview.js` | `previewCleanUp(scene, { objectId, weldDistance })` runs the real clean up on a copy of the scene and lists what it would change: the points that join or go, the lines that go or change, the faces that go or change, and the welds. The scene itself does not change. The Clean up preview draws these lists. |

Items in a shape are frozen. Code outside `doc/` reads them, and changes them only through an edit. `scene.toData()` gives exactly the `model` part of plain scene data, so `writeScene({ model: scene.toData(), view })` writes a file. Edits take positions in object space. A tool converts through `scene.space(objectId)`.

New points round to the file's 6 decimals when an edit makes them. Ids come only from the counters, so the same edits on the same scene always give the same ids and the same file bytes.

## What clean up does

Cuts leave points, lines and faces behind that the user did not draw. Clean up removes them. The steps repeat until a round changes nothing.

1. Weld. A point joins the closest older point that is closer than `weldDistance`. The older point stays where it is. A line between the two goes. Two straight lines that now join the same two points become one line.
2. Fold spikes. A face that runs out along a straight line and turns straight back along part of it gets a spike. The face turns back "along" the line when the turn point is close to the line (see the on-line limit below). The long line is cut short, and the faces that used it run on along the short line, so no gap opens.
3. Remove leftovers. A line that a face used before the clean up, and that no face uses now, goes. So does a point with no lines left.
4. Remove spare points. A point with exactly two straight lines, which run on in one straight line within the on-line limit and which the same faces use, goes. The older line keeps its id and reaches to the far end of the other line.

The on-line limit is `weldDistance` plus half of `ON_SURFACE_TOLERANCE` (half a millimeter), and never less than `ON_SURFACE_TOLERANCE`. Cuts leave slivers a hair wider than the weld distance, because the solid math and the 6-decimal rounding each add a little. The Clean up button welds at the Clean up distance setting, 1 mm at first, so its limit starts at 1.5 mm. At a large distance, such as 30 mm, the limit is 30.5 mm and not 45 mm, so a point well past the distance the user chose stays. Cut cleans up with the point join distance, so its limit stays at `ON_SURFACE_TOLERANCE`.

A face that ends up with fewer than 3 lines goes only when it has no area. Its area must be under half its length all the way round times the larger of `weldDistance` and the on-line limit. A step that would remove a face with area, make a face's loop touch itself, or give two faces one outline does not happen.

Clean up keeps the user's work. It never joins two faces, so a line drawn across a face stays. A point where three or more lines meet stays. A curved line is never joined to another line, and a weld only moves its end when its curve still fits. A loose line with no face stays, because no face used it before the clean up.

## Inside faces

In a closed solid, every line has exactly 2 faces. When Join puts two solids together, or a drawn line closes the last gap around a part, the faces where the parts meet end up inside the solid. Their lines then have 3 or more faces. `removeInsideFaces` in `insideFaces.js` removes those faces at the end of the same edit, so one undo takes back the edit and the removal together.

A face goes only when all of these are true:

1. Every line of the face has 3 or more faces.
2. The edit did not make the face. A face that the user drew in this edit stays, even when it is inside.
3. The edit closed the face in. For Join, every line of the face is also used by a face from another of the joined objects, or by a face that the join made. For drawing, the surface that holds the face had a line with only 1 face before the edit. So a shape that was already closed keeps the faces that the user drew into it earlier.
4. After the removal, every line of the faces removed still has at least 2 faces. Faces go one at a time, in id order, and a face is skipped when one of its lines would drop below 3 faces first. So no line goes from 2 faces to 1.
5. After the removal, the surface around the removed faces is a closed solid: every line it uses has exactly 2 faces. If one line has 1 face or 3 faces, nothing goes. So a shelf in an open box stays.

The faces next to the removed ones then turn to point outward.

The rule leaves faces in place while the solid is still open. On the "want to join" tile (`test/shapes/bugs/want-to-join.json`), the wedge `o4` has no bottom face. After Join, faces 132 and 134 of `o2` sit under the wedge and keep their place, because lines 130, 157 and 160 would be left with 1 face. When the user draws the bottom of the wedge, that edit removes them.

## How to add an edit

1. Add one exported function to `edits.js` that takes `(scene, args)`, with `args` as one object of named values. Put it under a heading comment like the other edits.
2. Find the shape through `scene.shapeOfObject(objectId)`. Change it only through the shape's functions, such as `addEdge` or `updateFace`.
3. Take every value that a setting controls as an argument with a default. Do not import the settings.
4. Return only what the caller needs, such as a new id. Return nothing when the caller needs nothing.
5. Check the ids from `args` before the first change, so that a bad id throws before the shape changes.
6. Keep face fields: a face that splits gives each piece a copy of its fields, and a merged face keeps the fields of the face with the lower id. `faceFields` in `shape.js` copies them.
7. Add tests to `test/doc/edits.test.js`. Build on the files in `test/shapes/` through `sceneFromFile` in `test/doc/shapeChecks.js`, or on a shape that the test draws.
