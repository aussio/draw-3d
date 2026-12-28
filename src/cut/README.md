# cut/

The Cut tool's math. It finds the cut that the cut lines make and applies it to the scene. Manifold, the solid math library, cuts closed solids. A wall that is not part of a closed solid takes a flat cut. Nothing here touches the DOM or uses Three.js scene objects, so every file runs in Node tests.

Imports from: `mesh/`, `doc/` and `core/`, and math types from Three.js. The layer rules also allow `format/` and `storage/`. Files in `cut/` may import each other. The loaded Manifold library comes in as a need: `src/main.js` loads it in the browser, and the tests load it in Node.

| File | Job |
|---|---|
| `plan.js` | `planCut({ manifold, scene, objectId, piece, cutLines, strokeSegments })` finds the cut for one connected piece of an object. It returns null when the cut lines make no cut, `{ problem }` when they cannot cut this piece, or `{ plan }`. A plan holds the removed piece as world triangles (`removedTriangles`), the solid that stays (`result`), the cut lines it uses (`cutLineIndexes`), the faces its outline covers (`outlineFaceIds`), the bent walls it makes (`walls`) and the number of pieces of an open drawn line (`strokeSegments`). The plan of a wall cut has `wall`, the lines to draw and the areas that go, in place of `result`, `walls` and `strokeSegments`. Also `cutLinePoints`, the one place that says where a cut line runs. |
| `surfaces.js` | The flat surfaces of a piece, and the cut lines that lie on each. Faces that touch and lie on one plane are one surface. Also `faceBend`, which says how much a face bends. |
| `wallCut.js` | The cut in one wall that is not part of a closed solid. `drawWallCut` draws the cut lines with `drawLine` and finds the faces inside the outline. `wallCut` runs it on a copy for the plan. |
| `areas.js` | Flat drawings: the part of a line inside a surface, the pieces of a line between the lines it meets, and the areas that lines close off there. |
| `sweep.js` | The cutter's solids: a flat loop pushed straight through the piece. Also the side of an open line that a trim keeps. |
| `solid.js` | `pieceSolid` builds a closed Manifold solid from a piece. `solidData` gives a solid back as plain data. |
| `sheets.js` | Sheets: bent faces that run straight in one direction, such as half of a tube. `sheetOfFace` finds one, and `splitSheet` splits it into parts that the screen can draw. |
| `faces.js` | `resultFaces` turns the solid that stays into faces, corners and the lines between them. |
| `chainLines.js` | `lineOfChain` picks the line between two corners: an old line, a part of one, a straight line or a bent line. `lineThrough` makes the new line through a list of positions. |
| `apply.js` | `cutEdit(plan, { cleanUp })` returns the edit function for `doc.edit`. It writes the solid that stays back as points, lines and faces, or takes the faces out of a wall. It removes the cut lines it used. With `cleanUp`, it also joins walls to old faces and cleans up the piece (see step 7 below). The Cut tool passes the Clean up after cut setting. |
| `cutPlans.js` | `createCutPlans({ doc, loadManifold, strokeSegments })` keeps the plans for the document's cut lines. `current()` returns `{ plans, problem, loading }` at once. `find()` waits for Manifold first. A piece keeps its plan while its shape version, its object's place, the cut lines near it and the "Line pieces" setting stay the same. A cut line is near a piece when it touches the piece's box. The box holds the piece's lines as they bend and grows by two times the most any of its faces bends, so a cut line on a bent face's flat plane counts. |

Cut shares these rules with the rest of the app. `doc/linePath.js` says where a line of the shape runs. `core/curves.js` says where a cut line runs and how many pieces a new line gets. `mesh/meshing.js` gives the surface of each bent face, so Cut works on the surface that the screen shows. `withoutLooseFaces` and `isClosed` in `doc/faceFinding.js` say which faces make a closed surface.

## How a cut through a solid works

Every cut line cuts as the user drew it, pushed straight through the piece. A straight line, a bowed line and a circle all take the same path.

1. Faces that touch and lie on one plane are one surface, so the lines between them do not close off an area. Cut lines on one surface that close off an area make an outline. The outline cuts straight through the shape, along the surface's normal. A closed cut line always removes its inside, however big that is. Of the other areas, all go except the biggest one. A cut line that wobbles along an edge of the surface counts as that edge.
2. Cut lines on another side of the piece trim the cut. An open line keeps the side of it that holds the middle of the outline, and its ends run on straight. A closed line, or lines that close off an area together, keep what is inside. A line that runs in the cut's direction sets how deep the cut goes.
3. Manifold subtracts the cutter from the piece's solid. The part that goes is the removed piece; the view draws it pink.
4. The walls that one drawn line makes become bent faces. Each wall triangle carries the id of the line it came from, and Manifold keeps that id. A closed line makes two walls, so a round hole has two half tubes. A bent wall then splits with straight lines at its corners until every part has 4 sides or is flat, because the screen draws only those right.
5. Applying the plan writes the solid that stays back into the shape. Faces the cut does not touch keep their ids and face fields. A face that the cut splits gives each piece a copy of its fields. New faces on the cut walls get the default fields. If a line of the result does not have a face on each side, the cut stops and changes nothing.
6. A line that stays where it was keeps its curve. A line that the cut makes shorter keeps that piece of its curve; a piece of a path with none of the path's bend points inside is a straight line. A new line along a cut line, or along its copy on the far side, follows that cut line. New points round to 6 decimals, as every new point does.
7. With Clean up after cut on, a cut wall that lies in the plane of an old face next to it joins that face. The joined face keeps the old face's id and fields. One face never takes in two old faces, and a face with a material takes no walls. Then `cleanUp` from `doc/cleanUp.js` runs on the piece with the point join distance, all in the same undo step. Without this, every old point stays as a corner, so a second cut next to a first one leaves the first one's corners behind.

## How a wall cut works

A lone face, a wall of an open box and a stray face next to a solid have no inside to cut. There Cut does what Draw does with the same lines, and then it removes the faces inside the outline. It cuts only the wall that the outline is drawn on.

1. The surfaces and the areas that go come from the same code as in step 1 above, so both kinds of cut pick the same side.
2. Each cut line splits where it meets a line of the wall or another cut line, because `drawLine` joins lines only at their ends. The pieces that are no side of an area that goes stay out, so a cut leaves no loose lines.
3. `drawWallCut` draws the pieces with `drawLine`. A loop makes a hole and a face that fills it. A path across the wall splits it.
4. The faces on the wall's plane inside the areas go. `drawLine` can also fill a loop beside the wall. The cut removes that new face again.
5. The lines and points that no face uses any more go too. Clean up after cut then works as in step 7 above.

The plan runs steps 2 to 4 on a copy of the object, and applying the plan runs them on the scene. So the pink preview is the part that goes. If the drawn lines do not split the wall into those areas, there is no plan, and Cut shows "Cut needs a closed shape".

## Stray faces

A face with a side that no other face of the piece shares cannot be part of a closed surface. A face that runs along a line out and back closes that line by itself. Lines drawn in empty space next to a solid can make a stray face. `planCut` leaves these stray faces out of the solid, and also each face that is left with a lone side once they are out. The rest of the piece cuts as usual, and the cut leaves the stray faces as they are. Cut lines on a stray face make a wall cut. When cut lines on both make an outline, the solid is cut first. When no closed part is left, every face takes a wall cut.

## Limits

- Stray faces can close a space of their own. Then no face has a lone side, but some lines have three or more faces on them, so the piece has no closed surface. Every flat wall of it takes a wall cut, and nothing cuts straight through.
- A wall cut needs a flat wall, because Draw splits only flat faces.
- A wall cut cannot run from the edge of a wall to a hole in it, because Draw does not split a face there. A new outline that crosses only the hole, or goes round it, works.
- A wall cut never removes all the faces of a shape.
- On bent faces, such as faces whose lines are strokes, the cutter reaches out past the face's edges by up to two times the face's bend. That keeps thin slivers out of the result. Next to a wall that rises from the cut face, the cut can then take a thin strip off that wall. Beside the bent wall of an earlier cut, the cutter reaches out by 2 mm for the same reason.
- An open cut line that crosses itself on a trimming side has no clear sides. The cut then shows "A cut line crosses or meets itself, so Cut cannot tell which side goes."
- A cut line needs a flat or gently bent face under it. A round wall takes no cut lines.
- A gently bent face that is not a sheet fills flat when a cut leaves it with more than 4 sides, so it can lose its bend.
- Loose parts of the result that are thinner than 1 mm go away.
- Where two wavy walls cross, they meet in a line that lies on no plane. It becomes many short lines. A third cut through such a place can fail or leave a shape that Cut cannot cut again.
- A shape that two objects use changes for both objects.
