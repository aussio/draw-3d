// Writes a cut plan into the scene: the result of the cut takes the place of
// the piece that it cut, or a wall loses the part inside the outline.
// `cutEdit` gives the doc/ edit for that.
import { cleanUp as cleanUpShape } from '../doc/cleanUp.js';
import { edgeIdsOf, faceFields } from '../doc/shape.js';
import { resultFaces } from './faces.js';
import { drawWallCut } from './wallCut.js';

export const FAILED_MESSAGE = 'Sorry, that cut did not work.';

// The doc/ edit that does the cut: `(scene, cuts) => void` for doc.edit. It
// swaps the piece's faces for the faces of the result and removes the cut
// lines the plan used. With `cleanUp`, a flat wall that lies in the plane of
// an old face next to it joins that face, and then the piece is cleaned up
// (see doc/cleanUp.js), all in the same edit.
export function cutEdit(plan, { cleanUp = false } = {}) {
  return (scene, cuts) => {
    try {
      const shape = scene.shape(plan.shapeId);
      const firstNewId = shape.nextId;
      if (plan.wall) cutOutWall(scene, shape, plan);
      else writePiece(shape, plan, resultFaces(shape, plan, { joinWalls: cleanUp }));
      if (cleanUp) cleanUpShape(scene, { objectId: plan.objectId, pointIds: cutPiecePoints(shape, plan, firstNewId) });
    } catch (error) {
      throw new Error(FAILED_MESSAGE, { cause: error });
    }
    const used = new Set(plan.cutLineIndexes);
    const kept = cuts.filter((_, index) => !used.has(index));
    cuts.splice(0, cuts.length, ...kept);
  };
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

// Removes those of the lines that no face uses, and then those of the points
// that no line uses.
function removeUnused(shape, edgeIds, pointIds) {
  for (const edgeId of edgeIds) if (shape.hasEdge(edgeId) && !shape.facesUsingEdge(edgeId).length) shape.removeEdge(edgeId);
  for (const pointId of pointIds) if (shape.hasPoint(pointId) && !shape.edgesAt(pointId).length) shape.removePoint(pointId);
}

function writePiece(shape, plan, { vertices, faces, chains }) {
  const pointOf = new Map();
  const pointFor = (vertex) => {
    if (!pointOf.has(vertex)) pointOf.set(vertex, vertices[vertex].pointId ?? shape.addPoint(vertices[vertex].position));
    return pointOf.get(vertex);
  };
  const lineOf = new Map();
  for (const chain of chains) {
    const a = pointFor(chain.vertices[0]);
    const b = pointFor(chain.vertices[chain.vertices.length - 1]);
    const { edgeId, forward = true, fields } = chain.line;
    lineOf.set(chain, { edgeId: edgeId ?? shape.addEdge({ a, b, ...fields }), forward });
  }
  const entryOf = ({ chain, forward }) => {
    const line = lineOf.get(chain);
    return forward === line.forward ? line.edgeId : -line.edgeId;
  };
  const loopsOf = (face) => face.loops.map((loop) => loop.map(entryOf));
  const oldEdgeIds = new Set(plan.faceIds.flatMap((faceId) => edgeIdsOf(shape.face(faceId))));
  replaceFaces(shape, plan.faceIds, faces, loopsOf);
  removeUnused(shape, oldEdgeIds, plan.pointIds);
}

// A face that comes back as one piece keeps its id and fields. A face that
// the cut splits is removed, and each piece gets a copy of its fields. Walls
// are new faces.
function replaceFaces(shape, oldFaceIds, faces, loopsOf) {
  const piecesOf = new Map();
  for (const face of faces) piecesOf.set(face.from, [...(piecesOf.get(face.from) ?? []), face]);
  const fieldsOf = new Map(oldFaceIds.map((faceId) => [faceId, faceFields(shape.face(faceId))]));
  for (const faceId of oldFaceIds) if (piecesOf.get(faceId)?.length !== 1) shape.removeFace(faceId);
  for (const face of faces) {
    if (face.from !== null && piecesOf.get(face.from).length === 1) shape.updateFace(face.from, { loops: loopsOf(face) });
    else shape.addFace({ ...(face.from === null ? {} : structuredClone(fieldsOf.get(face.from))), loops: loopsOf(face) });
  }
}
