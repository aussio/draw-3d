# cut/

The Cut tool's math. It finds the cut that the cut lines make and applies it to the scene. Manifold, the solid math library, does the solid work. Nothing here touches the DOM or uses Three.js scene objects, so every file runs in Node tests.

Imports from: `mesh/`, `doc/` and `core/`, and math types from Three.js. The layer rules also allow `format/` and `storage/`. Files in `cut/` may import each other. The loaded Manifold library comes in as a need: `src/main.js` loads it in the browser, and the tests load it in Node.

| File | Job |
|---|---|
| `plan.js` | `planCut({ manifold, scene, objectId, piece, cutLines })` finds the cut for one connected piece of an object. It returns null when the cut lines make no cut, `{ problem }` when they cannot cut this piece, or `{ plan }`. A plan holds the removed piece as world triangles (`removedTriangles`), the solid that stays (`result`), the cut lines it uses (`cutLineIndexes`) and the faces its outline lies on (`outlineFaceIds`). |
| `apply.js` | `cutEdit(plan, { strokeSegments, cleanUp })` returns the edit function for `doc.edit`. It turns the solid that stays back into points, lines and faces, and removes the cut lines it used. With `cleanUp`, it also joins walls to old faces and cleans up the piece (see step 6 below). The Cut tool passes the Clean up after cut setting. Also `pieceSolid`, which builds a closed Manifold solid from a piece. |
| `cutPlans.js` | `createCutPlans({ doc, loadManifold })` keeps the plans for the document's cut lines. `current()` returns `{ plans, problem, loading }` at once. `find()` waits for Manifold first. A piece keeps its plan while its shape version, its object's place and the cut lines near it stay the same. A cut line is near a piece when it touches the piece's box. The box holds the piece's lines as they bend and grows by two times the most any of its faces bends, so a cut line on a bent face's flat plane counts. |

Cut shares these rules with the rest of the app. `doc/linePath.js` says where a line of the shape runs. `core/curves.js` says how many pieces a new line gets. `SOLID_FACE_COUNT` in `doc/openings.js` says how many faces each line of a solid has.

## How a cut works

1. Cut lines on one face that close off an area make an outline. The outline cuts straight through the shape, along the face's normal.
2. A cut line on another side of the piece is a knife. It trims the cut with a flat plane through the line.
3. Manifold subtracts the cutter from the piece's solid. The part that goes is the removed piece; the view draws it pink.
4. Applying the plan writes the solid that stays back into the shape. Faces the cut does not touch keep their ids and face fields. A face that the cut splits gives each piece a copy of its fields. New faces on the cut walls get the default fields.
5. A line that stays where it was keeps its curve. A line that the cut makes shorter keeps that piece of its curve; a piece of a path with none of the path's bend points inside is a straight line. A new line along a cut line takes that cut line's curve. New points round to 6 decimals, as every new point does.
6. With Clean up after cut on, a cut wall that lies in the plane of an old face next to it joins that face. The joined face keeps the old face's id and fields. One face never takes in two old faces, and a face with a material takes no walls. Then `cleanUp` from `doc/cleanUp.js` runs on the piece with the point join distance, all in the same undo step. Without this, every old point stays as a corner, so a second cut next to a first one leaves the first one's corners behind.

## Stray faces

A face with a side that no other face of the piece shares cannot be part of a closed surface. Lines drawn in empty space next to a solid can make such a face. `planCut` leaves these stray faces out of the solid, and also each face that is left with a lone side once they are out. The rest of the piece cuts as usual, and the cut leaves the stray faces as they are. When no closed part is left, the cut shows "Cut needs a closed shape".

## Limits

- Stray faces that close a space of their own still stop the cut. Then no face has a lone side, but some lines have three or more faces on them, so the piece has no closed surface.
- On bent faces, such as faces whose lines are strokes, the cutter reaches out past the face's edges by up to two times the face's bend. That keeps thin slivers out of the result. Next to a wall that rises from the cut face, the cut can then take a thin strip off that wall.
- A shape that two objects use changes for both objects.
