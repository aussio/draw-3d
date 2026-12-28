// Lines drawn on a wall, and the faces that they make there. A wall is one or
// more touching faces on one plane, as { faceIds, frame }. It does not have to
// be a side of a closed solid.
import { curves } from '../core/curves.js';
import { spotInside } from '../core/flatAreas.js';
import { distanceToLine, piecesBetween } from '../core/paths.js';
import { distance, fromFlat, toFlat } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { entryPath, linePoints, loopPath } from '../doc/linePath.js';
import { edgeIdsOf } from '../doc/shape.js';
import { lineThrough } from './chainLines.js';
import { drawLine } from './edits.js';
import { isOnPlane } from './faceFinding.js';

// The new lines that `paths` make on the wall, as { a, b, fields } in the
// object's space, ready for drawOnWall. Each path is { parts, closed }: its
// flat parts inside the wall, and whether it closes on itself. A path splits
// where it meets another path or a line of the wall, because drawLine joins
// lines only at their ends. Only the pieces that `isWanted` accepts stay in.
// An entry is null when no line can follow a piece.
export function linesOnWall(shape, { faceIds, frame }, paths, isWanted) {
  const wallPaths = edgeIdsOfFaces(shape, faceIds).map((edgeId) => entryPath(shape, edgeId).map((point) => toFlat(point, frame)));
  // Closed paths go in last. After a circle makes a hole, drawLine cannot split
  // the wall along a line from the edge to that hole.
  const inOrder = [false, true].flatMap((closed) => paths.filter((path) => path.closed === closed));
  return inOrder.flatMap((path) => {
    const others = paths.filter((other) => other !== path).flatMap((other) => other.parts);
    return piecesBetween(path.parts, [...wallPaths, ...others])
      .filter(isWanted)
      .map((piece) => {
        const positions = piece.map((point) => fromFlat(point, frame));
        const found = lineThrough(positions, frame.normal);
        return found && { a: positions[0], b: positions[positions.length - 1], fields: found.fields };
      });
  });
}

// Draws lines from linesOnWall on the wall. Returns null when a line cannot go
// in, or:
//   edgeIds      the lines
//   faces        every new face, and every face of the wall that is left, each
//                as { faceId, isNew, flat, spot }: its loops on the wall's plane
//                and a spot well inside it, both null for a face off that plane
//   lostFaceIds  the faces next to the wall that the lines took away
export function drawOnWall(scene, objectId, { faceIds, frame }, lines) {
  const shape = scene.shapeOfObject(objectId);
  const before = shape.faces().map((face) => face.id);
  const firstNewId = shape.nextId;
  const wallIds = new Set(edgeIdsOfFaces(shape, faceIds).flatMap((edgeId) => [edgeId, shape.edge(edgeId).a, shape.edge(edgeId).b]));
  const isOfWall = ({ id }) => id >= firstNewId || wallIds.has(id);
  const edgeIds = lines.map(({ a, b, fields }) => drawLine(scene, { objectId, start: lineEnd(shape, isOfWall, a), end: lineEnd(shape, isOfWall, b), ...fields, replaces: false })?.edgeId);
  if (edgeIds.includes(undefined)) return null;

  const [oldFaces, wallFaces] = [new Set(before), new Set(faceIds)];
  const faces = shape
    .faces()
    .filter((face) => !oldFaces.has(face.id) || wallFaces.has(face.id))
    .map((face) => {
      const paths = face.loops.map((loop) => loopPath(shape, loop));
      const flat = isOnPlane(paths.flat(), frame) ? paths.map((path) => path.map((point) => toFlat(point, frame))) : null;
      return { faceId: face.id, isNew: !oldFaces.has(face.id), flat, spot: flat && spotInside(flat[0], flat.slice(1)) };
    });
  return { edgeIds, faces, lostFaceIds: before.filter((faceId) => !shape.hasFace(faceId) && !wallFaces.has(faceId)) };
}

function edgeIdsOfFaces(shape, faceIds) {
  return [...new Set(faceIds.flatMap((faceId) => edgeIdsOf(shape.face(faceId))))];
}

// Where a line ends, for drawLine: the point of the wall it is on, or the spot
// on the line of the wall it is on, or else the position. A spot that is a
// little off a line counts as on it here, and drawLine needs it closer. A
// curved line shows as straight pieces, so the spot on its curve can be
// farther off.
function lineEnd(shape, isOfWall, position) {
  const near = nearest(shape.points().filter(isOfWall), (point) => distance(point.position, position));
  if (near) return { pointId: near.id };
  const edge = nearest(shape.edges().filter(isOfWall), (item) => distanceToLine(position, linePoints(shape, item)));
  if (!edge) return { position };
  const table = curves[edge.curve.type];
  const [a, b] = [edge.a, edge.b].map(shape.pointPosition);
  return { position: table.pointAt(edge.curve, a, b, table.closestT(edge.curve, a, b, position)) };
}

// The item nearest to a spot, or null when none is on it.
function nearest(items, distanceOf) {
  let best = { item: null, gap: ON_SURFACE_TOLERANCE };
  for (const item of items) {
    const gap = distanceOf(item);
    if (gap < best.gap) best = { item, gap };
  }
  return best.item;
}
