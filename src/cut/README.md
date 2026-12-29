# cut/

The rules of cutting. This folder finds the cut that the cut lines make and applies it to the scene. The parts that build and change shapes are in `modeling/`, and Cut calls them. Add code here only when it depends on what a cut takes. Manifold, the solid math library, cuts closed solids. A wall that is not part of a closed solid takes a flat cut. Nothing here touches the DOM or uses Three.js scene objects, so every file runs in Node tests.

Imports from: `modeling/`, `mesh/`, `doc/` and `core/`, and math types from Three.js. The layer rules also allow `format/` and `storage/`. Files in `cut/` may import each other. The loaded Manifold library comes in as a need: `src/findWorker.js` loads it in the browser, and the tests load it in Node.

| File | Job |
|---|---|
| `plan.js` | `planCuts({ manifold, scene, objectId, piece, cutLines, strokeSegments })` finds the cuts for one connected piece of an object. It returns `{ plans, problem }`. `problem` is the first reason that some of the cut lines cannot cut, or null. A plan holds the removed piece as world triangles (`removedTriangles`), the solid that stays (`result`), the cut lines it uses (`cutLineIndexes`), the faces its outline covers (`outlineFaceIds`), the bent walls it makes (`walls`) and the number of pieces of an open drawn line (`strokeSegments`). The plan of a wall cut has `wall`, the lines to draw and the areas that go, in place of `result`, `walls` and `strokeSegments`. Also `cutLinePoints`, the one place that says where a cut line runs. |
| `surfaces.js` | The flat surfaces of a piece, and the cut lines that lie on each. Faces that touch and lie on one plane are one surface. It also says how far the cutter reaches past each edge of a surface. |
| `wallCut.js` | The cut in one wall that is not part of a closed solid. `drawWallCut` draws the cut lines with `drawOnWall` from `modeling/wallLines.js` and picks the faces that go. `wallCut` runs it on a copy for the plan. |
| `areas.js` | Which areas a cut takes. The cut lines close off areas on a surface, and `cutAreas` and `ringAreas` choose the ones that go. |
| `apply.js` | `cutEdit(plan, { cleanUp })` returns the edit function for `doc.edit`. It writes the solid that stays back as points, lines and faces, or takes the faces out of a wall. It removes the cut lines it used. With `cleanUp`, it also joins walls to old faces and cleans up the piece (see step 7 below). The Cut tool passes the Clean up after cut setting. |
| `cutJobs.js` | The two slow parts of Cut as jobs on plain data: `findCuts` calls `planCuts`, and `applyCut` calls `cutEdit`. A worker runs them, so the page does not freeze. |
| `cutPlans.js` | `createCutPlans({ doc, jobs, strokeSegments })` keeps the plans for the document's cut lines. `current()` returns `{ plans, problem, loading }` at once, and starts the search for a piece that has no answer. `loading` is true until every piece has one. `find()` waits for that. `onAnswer(listener)` calls the listener each time a search ends. One search runs at a time, for one piece. If the piece or its cut lines change during a search, its answer is dropped. A search that takes more than 20 seconds stops and gives a problem text, and the same search does not start again. A piece keeps its plan while its shape version, its object's place, the cut lines near it and the "Line pieces" setting stay the same. A cut line is near a piece when it touches the piece's box. The box holds the piece's lines as they bend and grows by two times the most any of its faces bends, so a cut line on a bent face's flat plane counts. |

Cut shares these rules with the rest of the app. `modeling/` turns a piece into a solid and a solid back into faces, draws lines on a wall, and says how much a face bends. `core/flatAreas.js` finds the areas that lines close off, and `core/paths.js` finds where lines cross. `doc/linePath.js` says where a line of the shape runs. `core/curves.js` says where a cut line runs and how many pieces a new line gets. `mesh/meshing.js` gives the surface of each bent face, so Cut works on the surface that the screen shows. `closedPart` in `modeling/faceFinding.js` says which faces make a closed surface.

## How a cut through a solid works

Every cut line cuts as the user drew it, pushed straight through the piece. A straight line, a bowed line and a circle all take the same path.

1. Faces that touch and lie on one plane are one surface, so the lines between them do not close off an area. Cut lines on one surface that close off an area make an outline. The outline cuts straight through the shape, along the surface's normal. A closed cut line always removes its inside, however big that is. Of the other areas, all go except the biggest one. A cut line that wobbles along an edge of the surface counts as that edge.
2. Cut lines on another side of the piece trim the cut. An open line keeps the side of it that holds the middle of the outline, and its ends run on straight. A closed line, or lines that close off an area together, keep what is inside. A line that runs in the cut's direction sets how deep the cut goes.
3. Manifold subtracts the cutter from the piece's solid. The part that goes is the removed piece; the view draws it pink.
4. The walls that one drawn line makes become bent faces. Each wall triangle carries the id of the line it came from, and Manifold keeps that id. A closed line makes two walls, so a round hole has two half tubes. A bent wall then splits with straight lines at its corners until every part has 4 sides or is flat, because the screen draws only those right.
5. Applying the plan writes the solid that stays back into the shape. Faces the cut does not touch keep their ids and face fields. A face that the cut splits gives each piece a copy of its fields. New faces on the cut walls get the default fields. If a line of the result does not have a face on each side, the cut stops and changes nothing.
6. A line that stays where it was keeps its curve. A line that the cut makes shorter keeps that piece of its curve; a piece of a path with none of the path's bend points inside is a straight line. That piece gets one mesh piece for each straight side it has, up to its share of the old line's pieces by length, and more only when it needs them to meet its corners. A new line along a cut line, or along its copy on the far side, follows that cut line. New points round to 6 decimals, as every new point does.
7. With Clean up after cut on, a cut wall that lies in the plane of an old face next to it joins that face. The joined face keeps the old face's id and fields. One face never takes in two old faces, and a face with a material takes no walls. Then `cleanUp` from `modeling/cleanUp.js` runs on the piece with the point join distance, all in the same undo step. Without this, every old point stays as a corner, so a second cut next to a first one leaves the first one's corners behind.

## Several cuts at once

`planCuts` finds the cut with the oldest outline first, and sets aside the lines that this cut uses: the lines on the sides of its outline, and the lines on other sides that trim it. A line whose trim would leave nothing of the cut is not used, so it can make its own cut. Then it looks for the next cut in the lines that are left, until no line closes off an area. After the solid, each flat wall outside it gets its own cut in the same way.

Each cut is its own pink piece, and you can apply them in any order. Applying one removes only its own cut lines. The other cuts are then found again on the new shape. Circles on two sides whose paths through the solid meet are still one cut: the second trims the first. Outlines on sides that face the same way are also one cut. A cut that fails gives a problem and does not hide the others.

## How a wall cut works

A lone face, a wall of an open box and a stray face next to a solid have no inside to cut. There Cut does what Draw does with the same lines, and then it removes the faces inside the outline. Each cut takes only the wall that its outline is drawn on.

1. The surfaces and the areas that go come from the same code as in step 1 above, so both kinds of cut pick the same side.
2. Each cut line splits where it meets a line of the wall or another cut line, because `drawLine` joins lines only at their ends. The pieces that are no side of an area that goes stay out, so a cut leaves no loose lines.
3. `drawWallCut` draws the pieces with `drawLine`. A loop makes a hole and a face that fills it. A path across the wall splits it.
4. The faces on the wall's plane inside the areas go. `drawLine` can also fill a loop beside the wall. The cut removes that new face again.
5. The lines and points that no face uses any more go too. Clean up after cut then works as in step 7 above.

The plan runs steps 2 to 4 on a copy of the object, and applying the plan runs them on the scene. So the pink preview is the part that goes. If the drawn lines do not split the wall into those areas, there is no plan, and Cut shows "Cut cannot take that part out of this open wall."

## Stray faces

A face with a side that no other face of the piece shares cannot be part of a closed surface. A face that runs along a line out and back closes that line by itself. Lines drawn in empty space next to a solid can make a stray face. `planCuts` leaves these stray faces out of the solid, and also each face that is left with a lone side once they are out. The rest of the piece cuts as usual, and the cut leaves the stray faces as they are. Cut lines on a stray face make a wall cut. When cut lines on both make an outline, the solid and the wall each get a cut. When no closed part is left, every face takes a wall cut.

## Limits

- Stray faces can close a space of their own. Then no face has a lone side, but some lines have three or more faces on them, so the piece has no closed surface. Every flat wall of it takes a wall cut, and nothing cuts straight through.
- A wall cut needs a flat wall, because Draw splits only flat faces. An outline on a bent open wall shows "This open wall bends a little. Cut works on an open wall only when it is perfectly flat."
- A wall cut cannot run from the edge of a wall to a hole in it, because Draw does not split a face there. A new outline that crosses only the hole, or goes round it, works.
- A wall cut never removes all the faces of a shape.
- On bent faces, such as faces whose lines are strokes, the cutter reaches out past the face's edges by up to two times the face's bend. That keeps thin slivers out of the result. Next to a wall that rises from the cut face, the cut can then take a thin strip off that wall. Beside the bent wall of an earlier cut, the cutter reaches out by 2 mm for the same reason.
- An open cut line that crosses itself on a trimming side has no clear sides. The cut then shows "A cut line crosses or meets itself, so Cut cannot tell which side goes."
- A cut line needs a flat or gently bent face under it. A round wall takes no cut lines.
- A gently bent face that is not a sheet fills flat when a cut leaves it with more than 4 sides, so it can lose its bend.
- Loose parts of the result that are thinner than 1 mm go away.
- Where two wavy walls cross, they meet in a line that lies on no plane. It becomes many short lines. A third cut through such a place can fail or leave a shape that Cut cannot cut again.
- A shape that two objects use changes for both objects.
