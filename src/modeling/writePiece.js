// New faces and lines written into a shape in place of an old piece.
import { edgeIdsOf, faceFields, removeUnused } from '../doc/shape.js';

// Puts the result of resultFaces (see faces.js) in the place of the old piece,
// { pointIds, faceIds }. Old points and lines that nothing uses then go.
export function writePiece(shape, piece, { vertices, faces, chains }) {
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
  const oldEdgeIds = new Set(piece.faceIds.flatMap((faceId) => edgeIdsOf(shape.face(faceId))));
  replaceFaces(shape, piece.faceIds, faces, loopsOf);
  removeUnused(shape, oldEdgeIds, piece.pointIds);
}

// A face that comes back as one part keeps its id and fields. A face that
// comes back as several is removed, and each part gets a copy of its fields.
// Walls are new faces.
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
