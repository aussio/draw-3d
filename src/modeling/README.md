# modeling/

All the code that makes, changes or measures a shape. It covers every edit, the faces that lines make, solids, bent walls, clean up and measures. A drawn line can be curved, so all of the code works with curved lines too. The data itself is in `doc/`.

Nothing here knows which tool calls it. No name, comment or input speaks of a tool or of a cut. If a tool needs a rule about what the user wants, the rule stays with that tool, and the tool passes in plain values. Nothing here reads settings, touches the DOM or uses Three.js scene objects. Three.js math classes are fine.

Imports from: `mesh/`, `doc/` and `core/`. The layer rules also allow `format/` and `storage/`. Files in `modeling/` may import each other. The loaded Manifold library, which does the solid math, comes in as an argument.

## Edits

| File | Job |
|---|---|
| `edits.js` | Every edit as a function `(scene, args)`. In `drawLine`, an end on the middle of a line of the same shape splits that line there. `erase` takes `faceIds` as well as `pointIds` and `edgeIds`: a face goes alone and its lines stay. A line of a hole closes that hole. `boxFromLine` finds the box that three lines at one corner make, and adds its other lines and faces. `joinPoints` removes inside faces in the same edit. `separate` with an `edgeId` moves only the piece that holds that line. `joinObjects` welds points that touch, splits a line where a point of another object lands in its middle, and then removes inside faces. `turnAndScalePoints` turns and scales points about a center, with the curves between them, from a start that `pointsWithCurves` in `measure.js` saved. |
| `extrude.js` | `extrudeFace(scene, { objectId, faceId, distance })` moves a face straight out along the normal of its average plane, and builds a wall behind each of its lines. The face keeps its id, and the edit returns the ids of its points at the new end. A face that shares no line with another face also leaves a copy of itself at the start, so the result is a closed solid. The new faces of an open shape keep the directions that fit their neighbors, whichever way the face goes. It splits a closed line in two first, because `pieceSolid` cannot use a wall that meets itself. A face that bends a little keeps its bend. It refuses a face that bends more (`slight` in `faceBend`). It does not look at what is in the way: `linesWithWall`, `goesIntoSolidBelow` and `roomBehindFace` in `measure.js` answer that. |
| `faceFinding.js` | The faces that a new line makes: it splits a face when the line completes a path across it, see "Paths across a face" below, or fills the loops that the line closes. A loop inside a face becomes a hole with a new face in it, see "Loops inside a face" below. A loop whose lines all had 2 faces before the fill sits inside a closed solid, so it gets no face. It also turns faces so that they point outward. `closedPart(shape, piece)` gives the part of a piece that makes a closed surface. `isOnClosedSolid(shape, faceId)` says whether a face belongs to that part of its piece. |
| `facePlane.js` | Where a face lies: its plane (`facePlane`), how far its lines bend away from that plane (`faceBend`), and whether that bend is so small that the face counts as a flat side (`slight` in what `faceBend` returns). Extrude, its handles and outlines on a side all use that one rule. |
| `insideFaces.js` | Finds and removes the faces that an edit closes inside a solid. See "Inside faces" below. |
| `cleanUp.js` | The clean up edit, `cleanUp(scene, { objectId, weldDistance, pointIds, onWeld })`. It returns how many points, lines and faces went, and `changed`. `onWeld(from, into)`, if given, hears each weld. See "What clean up does" below. |
| `cleanUpPreview.js` | `previewCleanUp(scene, { objectId, weldDistance })` runs the real clean up on a copy of the scene and lists what it would change: the points that join or go, the lines that go or change, the faces that go or change, and the welds. The scene itself does not change. |
| `breaks.js` | `findBreaks({ before, after })` compares plain shapes from before and after a change, and lists what broke in each closed piece that was fine: lines that lost a face, and crossings that are new. It checks only the faces that changed. A piece that was not closed before is never listed. |
| `crossings.js` | `faceCrossings(shape, faceIds, changed)` finds where walls go through each other, as straight pieces. Every line of such a shape can still have 2 faces, so `openings.js` does not see it. Walls that only touch or lie flat on each other do not count. Near the edge of a wall, a crossing counts only when it is deeper than the walls' own slight bend, so a shape drawn by hand gives no false finds. |
| `openings.js` | `findOpenings(scene)` lists, for every object, its opening lines (1 face) and its lines with extra faces (3 or more faces), and counts the openings. An opening is one group of 1-face lines that share points. A line that one face runs along out and back counts as 2 faces. A line with no face is a plain drawn line and is not listed. The totals count a shape that two objects place twice, as the status counts do. `shapeOpenings(shape)` does the same for one shape. The rule for a closed solid starts here: `SOLID_FACE_COUNT` is the 2 faces that each line has, and `faceUses(faces)` counts how often the faces use each line. |

## Building shapes

| File | Job |
|---|---|
| `solid.js` | `pieceSolid` builds a closed Manifold solid from a piece. `solidData` gives a solid back as plain data. Every triangle carries the id of the face or the wall that it came from. `isCrumb` says whether a solid is too thin to keep. |
| `sweep.js` | `sweptSolid(manifold, { frame, loops, walls }, reach)` pushes flat loops straight out into a solid, `reach` both ways. `wallsOfLine(points, frame)` gives the curved walls that a line makes when it is pushed out. `reachThrough(size)` says how far to push to pass all the way through a piece. |
| `faces.js` | `resultFaces(shape, { solid, piece, walls, joinWalls })` turns a solid that came from a piece into faces, corners and the lines between them. A part of an old face keeps the link to that face. With `joinWalls`, a flat new wall joins an old face next to it on the same plane. |
| `chainLines.js` | `lineOfChain` picks the line between two corners: an old line, a part of one, a straight line or a bent line. `lineThrough` makes the new line through a list of positions. |
| `sheets.js` | Sheets: bent faces that run straight in one direction, such as half of a tube. `sheetOfFace` finds one, and `splitSheet` splits it into parts that the screen can draw. |
| `writePiece.js` | `writePiece(shape, piece, { vertices, faces, chains })` puts what `resultFaces` gives in the place of the old piece. An old face that comes back as one part keeps its id and its fields. |
| `wallLines.js` | Lines drawn on a flat wall, which does not have to be a side of a closed solid. `linesOnWall` splits lines where they meet the wall's lines or each other. `drawOnWall` draws them and says which faces they make. |
| `measure.js` | Measures: a face's plane in world space (`worldFacePlane`), its middle (`faceMiddle`), how far it reaches one way (`faceRim`), its shortest line (`shortestLine`), the faces that touch on one plane (`touchingOnPlane`), the lines of a face where another face goes past its plane (`linesWithWall`), whether a face lies on a side of a solid and a way goes into that solid (`goesIntoSolidBelow`), how far a face can go back before it meets another face (`roomBehindFace`), the size of a piece (`pieceSize`), its box in world space (`pieceWorldBox`), the points of whole pieces (`pointsOfPieces`), the triangles of a mesh in world space (`worldTriangles`), the outline around several faces (`outerLoops`), whether a line is apart from the rest (`isLoose`), whether a face shares no line with another face (`isLoneFace`), where points are in world space (`pointsInWorld`), where they are in object space with the curves between them (`pointsWithCurves`), the box around objects in world space (`worldBox`), its corners (`boxCorners`), and the first free place beside other boxes (`besideOffset`), which places a library tile and a paste. |

To rebuild part of a shape with solid math, use these files in this order:

1. Get the solid with `pieceSolid`.
2. Make the second solid with `sweptSolid`. Give each curved wall an id that no face of the shape has.
3. Combine the two with Manifold, and take the result out with `solidData`.
4. Pass the result to `resultFaces`, and pass what it returns to `writePiece`.
5. Delete each Manifold solid that you made.

## Loops inside a face

A closed line, or a loop of several lines, can lie inside a face of the same shape. The face then gets the loop as a hole, and a new face fills the hole. Both faces use the lines of the loop, so a closed solid stays closed, and a moved point reshapes both. `fillFacesAround` in `faceFinding.js` applies these rules:

- The face must be flat or bend only a little, and the whole loop must lie on its plane. `SLIGHT_BEND_SHARE` in `core/tolerances.js` is the limit: 5% of the width of the face. The plane of a bent face is its best-fit plane, where Draw puts lines. A bent face with a hole fills flat, so its inside can move a little when it gets one. Its edges stay where they are. The loop must touch no line of the face. Any other loop becomes a face of its own.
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

A loop that touches the face's side at only one point is not a path. It becomes a face on top of the face. So does a loop on a side that bends too much to take a hole. `goesIntoSolidBelow` in `measure.js` keeps Extrude from pushing such a face into the solid.

## What clean up does

Edits that rebuild a solid or join shapes leave points, lines and faces behind that the user did not draw. Clean up removes them. The steps repeat until a round changes nothing.

1. Weld. A point joins the closest older point that is closer than `weldDistance`. The older point stays where it is. A line between the two goes. Two straight lines that now join the same two points become one line, unless that line would then have more than 2 faces, and more than either line had. Then both lines stay, and the newer one only has its end moved. Such lines bound two parts of the surface that only touch along them, and as one line they would stop the walls around them from going. On the untidy corners in `test/shapes/bugs/cleanup-corners.json` at 26 mm, point 370 joins point 336, and line 371 then runs beside line 339. Each has 2 faces. As one line, it would have 4, and the 4 walls inside the solid would stay.
2. Fold spikes. A face that runs out along a straight line and turns straight back along part of it gets a spike. The face turns back "along" the line when the turn point is close to the line (see the on-line limit below). The long line is cut short, and the faces that used it run on along the short line, so no gap opens.
3. Remove leftovers. A line that a face used before the clean up, and that no face uses now, goes. So does a point with no lines left.
4. Remove inside walls. A face whose lines all have 3 or more faces is a wall inside a closed solid. It goes by the rule in "Inside faces" below, but Clean up counts every face in its scope as closed in. A face is in scope when every point of it is. So the walls go only when the solid around them stays closed.
5. Remove spare points. A point with exactly two straight lines, which run on in one straight line within the on-line limit and which the same faces use, goes. The older line keeps its id and reaches to the far end of the other line.

The on-line limit is `weldDistance` plus half of `ON_SURFACE_TOLERANCE` (half a millimeter), and never less than `ON_SURFACE_TOLERANCE`. Solid math leaves slivers a hair wider than the weld distance, because it and the 6-decimal rounding each add a little. At a weld distance of 1 mm, the limit is 1.5 mm. At a large distance, such as 30 mm, the limit is 30.5 mm and not 45 mm, so a point well past the distance the user chose stays. At the point join distance, the limit is `ON_SURFACE_TOLERANCE`.

A face that ends up with fewer than 3 lines goes only when it has no area. Its area must be under half its length all the way round times the larger of `weldDistance` and the on-line limit. The same rule holds for a hole. A drawn circle is one line with an area, so it stays. A step that would remove a face with area, make a face's loop touch itself, or give two faces one outline does not happen.

Clean up keeps the user's work. It never joins two faces, so a line drawn across a face stays. The one exception is a wall inside a closed solid: it goes even when the user drew it. A point where three or more lines meet stays. A curved line is never joined to another line, and a weld only moves its end when its curve still fits. A loose line with no face stays, because no face used it before the clean up.

## Inside faces

In a closed solid, every line has exactly 2 faces. When a join puts two solids together, or a new line or a join of two points closes the last gap around a part, the faces where the parts meet end up inside the solid. Their lines then have 3 or more faces. `removeInsideFaces` in `insideFaces.js` removes those faces at the end of the same edit, so one undo takes back the edit and the removal together. Clean up uses it too.

A fill never makes a new wall inside a solid that is already closed. `fillFacesAround` in `faceFinding.js` gives no face to a loop whose lines all had 2 faces before the fill. A line that the user just drew has no faces yet, so the faces of a drawn line are never stopped. This matters most for a join of two points on a closed solid: the join fills the loops around the kept point, and before, it filled every flat loop through that point, also the ones inside the solid. That made the thin walls in `test/shapes/bugs/thin-walls.json`.

A face goes only when all of these are true:

1. Every line of the face has 3 or more faces.
2. The edit did not make the face. A face that the user drew in this edit stays, even when it is inside. The one exception is a new face that fills a hole, when the same edit builds walls on that hole.
3. The edit closed the face in. For a join of objects, every line of the face is also used by a face from another of the joined objects, or by a face that the join made. For a new line and for a join of two points, the surface that holds the face had a line with only 1 face before the edit. Clean up counts every face in its scope as closed in. So a shape that was already closed keeps the faces that the user drew into it earlier.
4. After the removal, every line of the faces removed still has at least 2 faces. So no line goes from 2 faces to 1. The faces that could go form groups that share lines. For each group, every set of removals is tried, and the set that leaves each line of the group with exactly 2 faces wins. With more than one such set, the one that removes the most faces wins, then the one with lower ids. Faces that overlap on one plane need this. On the thin walls scene, faces 446, 447, 450, 451 and 452 all have lines with 3 or more faces. But 447 is a real face, and only removing 446, 450, 451 and 452 leaves a closed solid. A group of more than 16 faces goes one face at a time, in id order, instead.
5. After the removal, the surface around the removed faces is a closed solid: every line it uses has exactly 2 faces. If one line has 1 face or 3 faces, nothing goes. So a shelf in an open box stays.

The faces next to the removed ones then turn to point outward.

The rule leaves faces in place while the solid is still open. On the "want to join" tile (`test/shapes/bugs/want-to-join.json`), the wedge `o4` has no bottom face. After the join, faces 132 and 134 of `o2` sit under the wedge and keep their place, because lines 130, 157 and 160 would be left with 1 face. When the user draws the bottom of the wedge, that edit removes them.

## How to add an edit

1. Add one exported function to `edits.js` that takes `(scene, args)`, with `args` as one object of named values. Put it under a heading comment like the other edits.
2. Find the shape through `scene.shapeOfObject(objectId)`. Change it only through the shape's functions, such as `addEdge` or `updateFace`.
3. Take every value that a setting controls as an argument with a default. Do not import the settings.
4. Return only what the caller needs, such as a new id. Return nothing when the caller needs nothing.
5. Check the ids from `args` before the first change, so that a bad id throws before the shape changes.
6. Keep face fields: a face that splits gives each piece a copy of its fields, and a merged face keeps the fields of the face with the lower id. When a hole closes, the face around the hole keeps its own fields. `faceFields` in `shape.js` copies them.
7. Add tests to `test/modeling/edits.test.js`. Build on the files in `test/shapes/` through `sceneFromFile` in `test/doc/shapeChecks.js`, or on a shape that the test draws.
