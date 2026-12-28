// Writes a cut plan into the scene: the result of the cut takes the place of
// the piece that it cut, or a wall loses the part inside the outline.
// `cutEdit` gives the edit for that.
import { edgeIdsOf, removeUnused } from '../doc/shape.js';
import { cleanUp as cleanUpShape } from '../modeling/cleanUp.js';
import { resultFaces } from '../modeling/faces.js';
import { writePiece } from '../modeling/writePiece.js';
import { drawWallCut } from './wallCut.js';

export const FAILED_MESSAGE = 'Sorry, that cut did not work.';

// The edit that does the cut: `(scene, cuts) => void` for doc.edit. It
// swaps the piece's faces for the faces of the result and removes the cut
// lines the plan used. With `cleanUp`, a flat wall that lies in the plane of
// an old face next to it joins that face, and then the piece is cleaned up
// (see modeling/cleanUp.js), all in the same edit.
export function cutEdit(plan, { cleanUp = false } = {}) {
  return (scene, cuts) => {
    try {
      const shape = scene.shape(plan.shapeId);
      const firstNewId = shape.nextId;
      if (plan.wall) cutOutWall(scene, shape, plan);
      else replaceWithResult(shape, plan, cleanUp);
      if (cleanUp) cleanUpShape(scene, { objectId: plan.objectId, pointIds: cutPiecePoints(shape, plan, firstNewId) });
    } catch (error) {
      throw new Error(FAILED_MESSAGE, { cause: error });
    }
    const used = new Set(plan.cutLineIndexes);
    const kept = cuts.filter((_, index) => !used.has(index));
    cuts.splice(0, cuts.length, ...kept);
  };
}

// The faces of the result take the place of the piece's own faces.
function replaceWithResult(shape, { pointIds, edgeIds, faceIds, result, walls }, joinWalls) {
  const piece = { pointIds, edgeIds, faceIds };
  writePiece(shape, piece, resultFaces(shape, { solid: result, piece, walls, joinWalls }));
}

// The points of every piece that holds a face the cut wrote: an old face
// it kept, or a face with an id from `firstNewId` on.
function cutPiecePoints(shape, plan, firstNewId) {
  const written = (faceId) => faceId >= firstNewId || plan.faceIds.includes(faceId);
  return shape
    .connectedPieces()
    .filter((piece) => piece.faceIds.some(written))
    .flatMap((piece) => piece.pointIds);
}

// Draws the cut lines on the wall, and then the faces inside the outline go.
function cutOutWall(scene, shape, { objectId, wall }) {
  const drawn = drawWallCut(scene, objectId, wall);
  if (!drawn) throw new Error('the cut lines no longer split the wall');
  const edgeIds = new Set([...drawn.edgeIds, ...drawn.faceIds.flatMap((faceId) => edgeIdsOf(shape.face(faceId)))]);
  const pointIds = new Set([...edgeIds].flatMap((edgeId) => [shape.edge(edgeId).a, shape.edge(edgeId).b]));
  for (const faceId of drawn.faceIds) shape.removeFace(faceId);
  removeUnused(shape, edgeIds, pointIds);
}
