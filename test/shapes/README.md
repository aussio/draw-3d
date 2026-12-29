# Test shapes

Version 4 scene files for the Node tests and for the browser check in `test/browser/`. Code in `buildShapes.js` builds each one, and `writeShapes.js` saves them with `writeScene`. Do not edit the `.json` files by hand.

| File | What it is |
|---|---|
| `box.json` | A 1 m cube with 6 four-sided faces. |
| `donut.json` | A 2 by 2 by 1 m block with a 1 m square tunnel from front to back. The front and back faces each have the tunnel as a hole, and 4 walls line the tunnel. |
| `faceWithHole.json` | One flat 2 m square face that fronts +Z, with a 1 m square hole. |
| `strokes.json` | Four lines around a square with no face: three drawn paths and one straight line. The second path doubles back in a sharp zigzag, and it is smooth. |
| `disc.json` | A flat disc of radius 0.5 m that fronts +Z: one closed path of 16 corners, with 32 pieces, that starts and ends on point 1, and one face inside it. |
| `cutLines.json` | The box, plus a view with a camera, two cut lines (one straight, one drawn) and two settings. |

The box and the donut are closed: their faces point outward, outlines run counterclockwise and holes clockwise from the front, and faces that share a line use it in opposite directions. `test/format/testShapes.test.js` checks this.

## Rebuild them

After a change to `buildShapes.js` or to the writer, run this from the repo folder:

```
node test/shapes/writeShapes.js
```

Then commit the changed `.json` files. A test fails if a saved file no longer matches its builder.

## Files from bug reports

`bugs/` holds scene files exactly as users saved them for a bug report. No builder makes them, so do not rebuild them, and the builder check above skips the folder. Most are version 3, so the tests also open old files and upgrade them.

| File | What it is |
|---|---|
| `bugs/cut-did-not-work.json` | A box with a tunnel and wobbly lines, with four cut lines that draw a U on its front, open at the front's bottom edge. The cut failed with "Sorry, that cut did not work." `test/cut/cut.test.js` cuts it. |
| `bugs/empty-cube.json` | The library tile "empty cube": a 1.5 m box, hollowed out by many cuts. The cuts left extra points, two pairs of points less than 1 mm apart, faces with no area and a spike. `test/modeling/cleanUp.test.js` cleans it up, and `test/cut/cut.test.js` cuts two notches into it. |
| `bugs/cleanup-corners.json` | The user's "empty cube" (`o2`) after more cuts, with two bottom corners left untidied: near each corner, a few points sit 9 to 26 mm apart because the lines do not quite meet. `test/modeling/cleanUpPreview.test.js` cleans it up at 26 mm and checks that each corner becomes one point, every line keeps 2 faces and every face still fills. |
| `bugs/want-to-join.json` | The library tile "want to join": a closed solid `o2` and an open wedge `o4` of 3 faces that sits on top of it, with no bottom face. All 8 points of `o4` sit on `o2` points, and 6 of its 10 lines lie on `o2` lines. Draw made `o4` because nothing was open when its first line started on an `o2` point. Join left extra faces inside, and face 95 of `o2` is a thin spike 1.002 mm wide along line 86. `test/tools/drawTool.test.js` drops `o4` and redraws that first line into `o2`. `test/modeling/insideFaces.test.js` joins it and draws the wedge into `o2`, and `test/modeling/cleanUp.test.js` folds the spike. |
| `bugs/open-corner.json` | The library tile "empty cube open corner": one object `o2` named "empty cube", with 40 points, 70 lines and 26 faces. It has two openings, each a loop of 6 lines with 1 face: lines 227, 229, 350, 366, 236 and 234, and lines 301, 324, 337, 372, 318 and 303. No line has 3 or more faces. `test/modeling/openings.test.js` finds both openings. |
| `bugs/thin-walls.json` | The user's scene "line-cube-2026-12-23-2211": one object `o2` named "empty cube", with 59 points, 98 lines, 40 faces and no cut lines. Move joins that collapsed close points filled in thin walls inside the solid. Every line of faces 446, 447, 450, 451 and 452 has 3 or more faces, but 447 is a real face. `test/modeling/cleanUp.test.js` removes 446, 450, 451 and 452. `test/modeling/insideFaces.test.js` erases them and checks that a Move join into point 333 fills no wall. `test/app/objectActions.test.js` deletes them with Delete. Before Clean up, lines 227, 234, 236, 320, 335, 341, 364, 366, 369, 371, 372 and 377 have 3 to 5 faces, which `test/modeling/openings.test.js` finds as extra faces. |
| `bugs/cut-circle.json` | The user's scene of a solid with two loose walls that bend a little (faces 44 and 48), and three cut lines: a circle on each wall and one on the solid. Only the circle on the solid cuts. `test/cut/wallCut.test.js` checks that Cut says why. |
| `bugs/dent-bent-cube.json` | The user's scene of a cube with hand-drawn lines, so its sides bend by up to 6 mm. A square drawn on its top did not become a part of the top, and the push went out of the bottom. That block is still in the file, as a piece of its own. `test/modeling/extrude.test.js` takes the block out, draws the square again and pushes it. `test/tools/extrudeTool.test.js` checks that a loose square from an old file does not go in. |
| `bugs/bent-sides.json` | The user's scene of a cube with a square hole and a tower in the hole. Hand-drawn lines bend the outer sides and two sides of the hole by up to 6 mm, and Extrude refused all of them. The tower also has two small round dents with really round walls. `test/modeling/extrude.test.js` pulls the bent sides and checks that the round walls stay refused. `test/tools/faceHandles.test.js` resizes and tilts a bent side. |
| `bugs/corner-arch.json` | The user's scene of a box with a tunnel and two loose walls, and one cut line: an arc across a top corner of the back. The arc starts 5 mm short of the edge at x = 1, because the start did not snap to it, so it cut nothing. `test/tools/cutTool.test.js` draws it again from the user's view and checks that it starts on the edge and cuts. |
| `bugs/cut-not-work.json` | The user's scene of a hollow box after many cuts, with 558 points, 895 lines and 337 faces, and one closed cut line on its bottom. Many faces are thin strips. The cut failed with "Sorry, that cut did not work." because two spots of the result rounded to one position but stayed two points. `test/cut/cut.test.js` cuts it. |
| `bugs/arc-end-on-point.json` | The user's scene "line-cube-2026-12-28-2148": one hollow box `o2` with cut corners. An arc from point 419 to point 426 did not land on point 426, because the two points lie on no shared face plane. `test/tools/trueCurves.test.js` draws it again from the user's view, and checks that the ends of an arc and of a line land on the same spots. |
| `bugs/extra-face-arcs.json` | The user's scene of one flat face with 4 sides, two of them drawn lines and two arcs that cut into it. The face was drawn past one arc, because a grid stretched between the sides spilled over it. `test/mesh/meshing.test.js` checks that the face fills only its outline. |
