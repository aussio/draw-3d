# doc/

The drawing as data: shapes, objects and every edit to them. This is the only code that changes a shape. It never reads settings, so a value such as `segments` or `detail` comes in as an argument. Nothing here touches the DOM or uses Three.js scene objects. Three.js math classes are fine.

Imports from: `core/`. Files in `doc/` may import each other.

| File | Job |
|---|---|
| `shape.js` | The points, lines and faces of one shape, the one id counter they share, and lookup maps for the queries. It also holds the default fields of lines and faces, and small helpers such as `edgeIdsOf`, `facesAtPoint`, `otherEnd` and `removeUnused`. |
| `linePath.js` | Where a line of a shape runs, as points. `linePoints(shape, edge)` gives one line from `a` to `b`. `entryPath` gives one loop entry in its own direction, and `loopPath` gives a whole loop. The mesh, the face rules and Cut read lines from here. |
| `scene.js` | Objects and shapes, the model-wide counter for `s` and `o` ids, plain data in and out, `extract`, and the one conversion between world space and object space. `objectName(object)` gives the name to show, or "Object 4" for an object with no name. The id letters, the id pattern and the default transform are here too. |
| `faceFinding.js` | The faces that a new line makes: it splits a face when the line completes a path across it, see "Paths across a face" below, or fills the loops that the line closes. A loop inside a face becomes a hole with a new face in it, see "Loops inside a face" below. A loop whose lines all had 2 faces before the fill sits inside a closed solid, so it gets no face. It also turns faces so that they point outward. `withoutLooseFaces` and `isClosed` say which faces make a closed surface, and Cut uses both. |
| `edits.js` | Every edit as a function `(scene, args)`. In `drawLine`, an end on the middle of a line of the same shape splits that line there. `erase` takes `faceIds` as well as `pointIds` and `edgeIds`: a face goes alone and its lines stay. A line of a hole closes that hole. `joinPoints`, the Move tool's join, removes inside faces in the same edit. `separate` with an `edgeId` moves only the piece that holds that line, for "Make new object". `joinObjects` welds points that touch, splits a line where a point of another object lands in its middle, and then removes inside faces. |
| `insideFaces.js` | Finds and removes the faces that Join or drawing closes inside a solid. See "Inside faces" below. |
| `cleanUp.js` | The clean up edit, `cleanUp(scene, { objectId, weldDistance, pointIds, onWeld })`. It returns how many points, lines and faces went, and `changed`. `onWeld(from, into)`, if given, hears each weld. See "What clean up does" below. |
| `openings.js` | For Show openings. `findOpenings(scene)` lists, for every object, its opening lines (1 face) and its lines with extra faces (3 or more faces), and counts the openings. An opening is one group of 1-face lines that share points. A line that one face runs along out and back counts as 2 faces. A line with no face is a plain drawn line and is not listed. The totals count a shape that two objects place twice, as the status counts do. `shapeOpenings(shape)` does the same for one shape. The rule for a closed solid starts here: `SOLID_FACE_COUNT` is the 2 faces that each line has, and `faceUses(faces)` counts how often the faces use each line. |
| `cleanUpPreview.js` | `previewCleanUp(scene, { objectId, weldDistance })` runs the real clean up on a copy of the scene and lists what it would change: the points that join or go, the lines that go or change, the faces that go or change, and the welds. The scene itself does not change. The Clean up preview draws these lists. |

Items in a shape are frozen. Code outside `doc/` reads them, and changes them only through an edit. `scene.toData()` gives exactly the `model` part of plain scene data, so `writeScene({ model: scene.toData(), view })` writes a file. Edits take positions in object space. A tool converts through `scene.space(objectId)`.

New points round to the file's 6 decimals when an edit makes them. Ids come only from the counters, so the same edits on the same scene always give the same ids and the same file bytes.

## Loops inside a face

A closed line, or a loop of several lines, can lie inside a face of the same shape. The face then gets the loop as a hole, and a new face fills the hole. Both faces use the lines of the loop, so a closed solid stays closed, and a moved point reshapes both. `fillFacesAround` in `faceFinding.js` applies these rules:

- The face must be flat, and the whole loop must lie on its plane. The loop must touch no line of the face. Any other loop becomes a face of its own.
- When several faces lie around the loop, the smallest one gets the hole. So a circle in a circle goes into the inner face.
- The new face copies the fields and the front of the face around it.
- If the loop goes round holes that the face already has, those holes move to the new face.

If you erase the new face, the hole stays. If you erase a line or a point of the loop, `closeHolesAlong` closes the hole. The face around it keeps its id and its fields, and takes over the holes of the face that filled the hole. If a line had split that inner face, only the part at the erased line joins, and the hole stays around the rest.

A box drawn on a loop in a closed solid becomes part of that solid, so the face in the hole goes. On an open face, the face in the hole stays as the bottom of the box.

## Paths across a face

A path is one line, or several lines end to end, from one point of a loop of a face to another point of the same loop. When a new line completes a path, the face splits in two along it. Both pieces keep the fields and the front of the face, and each hole goes to the piece that it is in. The order of the lines and the direction of each line do not matter. `pathAcross` in `faceFinding.js` applies these rules:

- The path runs inside the face and touches its loops only at its two ends. If the path has more than one line, the path and the face must be flat.
- Each end of the new line takes the way to the loop with the fewest lines. If two ways have equally many, it takes the lower line id where they part. Loose lines that branch off the path stay in the face.
- A path over a hole, or a path that crosses itself, makes no face. The faces would lie on top of the face that is there.

`drawLine` splits a side when an end lands on it, within `POINT_JOIN_DISTANCE`. So a notch can start and end anywhere on a side. A straight line along a side adds no second line, unless it runs past the end of the side. An arc from a side back to the same side is a new line, so it cuts a piece off the face.

If you erase the one line of a path, the two pieces become one face again. If you erase one line of a longer path, both pieces go, because the lines that are left do not close them.

A loop that touches the face's side at only one point is not a path. It becomes a face on top of the face.

## What clean up does

Cuts and joins leave points, lines and faces behind that the user did not draw. Clean up removes them. The steps repeat until a round changes nothing.

1. Weld. A point joins the closest older point that is closer than `weldDistance`. The older point stays where it is. A line between the two goes. Two straight lines that now join the same two points become one line, unless that line would then have more than 2 faces, and more than either line had. Then both lines stay, and the newer one only has its end moved. Such lines bound two parts of the surface that only touch along them, and as one line they would stop the walls around them from going. On the untidy corners in `test/shapes/bugs/cleanup-corners.json` at 26 mm, point 370 joins point 336, and line 371 then runs beside line 339. Each has 2 faces. As one line, it would have 4, and the 4 walls inside the solid would stay.
2. Fold spikes. A face that runs out along a straight line and turns straight back along part of it gets a spike. The face turns back "along" the line when the turn point is close to the line (see the on-line limit below). The long line is cut short, and the faces that used it run on along the short line, so no gap opens.
3. Remove leftovers. A line that a face used before the clean up, and that no face uses now, goes. So does a point with no lines left.
4. Remove inside walls. A face whose lines all have 3 or more faces is a wall inside a closed solid. It goes by the rule in "Inside faces" below, but Clean up counts every face in its scope as closed in. A face is in scope when every point of it is. So the walls go only when the solid around them stays closed.
5. Remove spare points. A point with exactly two straight lines, which run on in one straight line within the on-line limit and which the same faces use, goes. The older line keeps its id and reaches to the far end of the other line.

The on-line limit is `weldDistance` plus half of `ON_SURFACE_TOLERANCE` (half a millimeter), and never less than `ON_SURFACE_TOLERANCE`. Cuts leave slivers a hair wider than the weld distance, because the solid math and the 6-decimal rounding each add a little. The Clean up button welds at the Clean up distance setting, 1 mm at first, so its limit starts at 1.5 mm. At a large distance, such as 30 mm, the limit is 30.5 mm and not 45 mm, so a point well past the distance the user chose stays. Cut cleans up with the point join distance, so its limit stays at `ON_SURFACE_TOLERANCE`.

A face that ends up with fewer than 3 lines goes only when it has no area. Its area must be under half its length all the way round times the larger of `weldDistance` and the on-line limit. The same rule holds for a hole. A drawn circle is one line with an area, so it stays. A step that would remove a face with area, make a face's loop touch itself, or give two faces one outline does not happen.

Clean up keeps the user's work. It never joins two faces, so a line drawn across a face stays. The one exception is a wall inside a closed solid: it goes even when the user drew it. A point where three or more lines meet stays. A curved line is never joined to another line, and a weld only moves its end when its curve still fits. A loose line with no face stays, because no face used it before the clean up.

## Inside faces

In a closed solid, every line has exactly 2 faces. When Join puts two solids together, or a drawn line or a Move join closes the last gap around a part, the faces where the parts meet end up inside the solid. Their lines then have 3 or more faces. `removeInsideFaces` in `insideFaces.js` removes those faces at the end of the same edit, so one undo takes back the edit and the removal together. Clean up uses it too.

A fill never makes a new wall inside a solid that is already closed. `fillFacesAround` in `faceFinding.js` gives no face to a loop whose lines all had 2 faces before the fill. A line that the user just drew has no faces yet, so the faces of a drawn line are never stopped. This matters most for a Move join on a closed solid: the join fills the loops around the kept point, and before, it filled every flat loop through that point, also the ones inside the solid. That made the thin walls in `test/shapes/bugs/thin-walls.json`.

A face goes only when all of these are true:

1. Every line of the face has 3 or more faces.
2. The edit did not make the face. A face that the user drew in this edit stays, even when it is inside. The one exception is a new face that fills a hole, when the same edit builds walls on that hole.
3. The edit closed the face in. For Join, every line of the face is also used by a face from another of the joined objects, or by a face that the join made. For drawing and for a Move join, the surface that holds the face had a line with only 1 face before the edit. Clean up counts every face in its scope as closed in. So a shape that was already closed keeps the faces that the user drew into it earlier.
4. After the removal, every line of the faces removed still has at least 2 faces. So no line goes from 2 faces to 1. The faces that could go form groups that share lines. For each group, every set of removals is tried, and the set that leaves each line of the group with exactly 2 faces wins. With more than one such set, the one that removes the most faces wins, then the one with lower ids. Faces that overlap on one plane need this. On the thin walls scene, faces 446, 447, 450, 451 and 452 all have lines with 3 or more faces. But 447 is a real face, and only removing 446, 450, 451 and 452 leaves a closed solid. A group of more than 16 faces goes one face at a time, in id order, instead.
5. After the removal, the surface around the removed faces is a closed solid: every line it uses has exactly 2 faces. If one line has 1 face or 3 faces, nothing goes. So a shelf in an open box stays.

The faces next to the removed ones then turn to point outward.

The rule leaves faces in place while the solid is still open. On the "want to join" tile (`test/shapes/bugs/want-to-join.json`), the wedge `o4` has no bottom face. After Join, faces 132 and 134 of `o2` sit under the wedge and keep their place, because lines 130, 157 and 160 would be left with 1 face. When the user draws the bottom of the wedge, that edit removes them.

## How to add an edit

1. Add one exported function to `edits.js` that takes `(scene, args)`, with `args` as one object of named values. Put it under a heading comment like the other edits.
2. Find the shape through `scene.shapeOfObject(objectId)`. Change it only through the shape's functions, such as `addEdge` or `updateFace`.
3. Take every value that a setting controls as an argument with a default. Do not import the settings.
4. Return only what the caller needs, such as a new id. Return nothing when the caller needs nothing.
5. Check the ids from `args` before the first change, so that a bad id throws before the shape changes.
6. Keep face fields: a face that splits gives each piece a copy of its fields, and a merged face keeps the fields of the face with the lower id. When a hole closes, the face around the hole keeps its own fields. `faceFields` in `shape.js` copies them.
7. Add tests to `test/doc/edits.test.js`. Build on the files in `test/shapes/` through `sceneFromFile` in `test/doc/shapeChecks.js`, or on a shape that the test draws.
