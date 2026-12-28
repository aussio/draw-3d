// Measures of a shape and its parts: how much a face bends and where it lies in
// the world, how big a piece is, the outline around several faces, and whether
// a line is apart from the rest.
import { Box3, Vector3 } from 'three';
import { distance, heightAbove, planeFrame, signedArea, toFlat } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { linePoints, loopPath } from '../doc/linePath.js';
import { facePlane, isOnPlane } from './faceFinding.js';

// How much a face bends, or null for a face with no area:
//   plane   its average plane
//   points  the points of its lines
//   bend    how far those stray from the plane at the most, or 0 when they
//           are all on it
//   share   the bend as a share of the face's width
export function faceBend(shape, faceId) {
  const plane = facePlane(shape, faceId);
  if (!plane) return null;
  const paths = shape.face(faceId).loops.map((loop) => loopPath(shape, loop));
  const points = paths.flat();
  if (isOnPlane(points, plane)) return { plane, points, bend: 0, share: 0 };
  const bend = Math.max(...points.map((point) => Math.abs(heightAbove(point, plane))));
  return { plane, points, bend, share: bend / widthOf(paths[0], plane) };
}

// A face's area over its longest reach, which is about its short side.
function widthOf(path, plane) {
  const frame = planeFrame(plane.normal, plane.origin);
  const longest = Math.max(...path.map((point) => Math.max(...path.map((other) => distance(point, other)))));
  return Math.abs(signedArea(path.map((point) => toFlat(point, frame)))) / longest;
}

// The face's plane as { origin, normal, reach } in world space, with a unit
// normal, or null when the face has no area. A bent face gives its best-fit
// plane. `reach` says in meters how far the face's own lines stray from it, so
// its points and lines still count as on it.
export function worldFacePlane(scene, objectId, faceId) {
  const shape = scene.shapeOfObject(objectId);
  const plane = facePlane(shape, faceId);
  if (!plane) return null;
  const space = scene.space(objectId);
  const origin = space.toWorld(plane.origin);
  const normal = new Vector3(...space.directionToWorld(plane.normal)).normalize().toArray();
  const points = shape.face(faceId).loops.flatMap((loop) => loopPath(shape, loop));
  const bend = Math.max(0, ...points.map((point) => Math.abs(heightAbove(space.toWorld(point), { origin, normal }))));
  return { origin, normal, reach: Math.max(ON_SURFACE_TOLERANCE, bend) };
}

// The length of the piece's box from corner to corner, with its lines as
// they bend.
export function pieceSize(shape, piece) {
  const box = new Box3();
  for (const edgeId of piece.edgeIds) for (const point of linePoints(shape, shape.edge(edgeId))) box.expandByPoint(new Vector3(...point));
  return box.getSize(new Vector3()).length();
}

// The loops around several faces that touch: their lines without the ones
// between two of them.
export function outerLoops(shape, entries) {
  const used = new Set(entries);
  const outer = entries.filter((entry) => !used.has(-entry));
  const loops = [];
  while (outer.length) {
    const loop = [outer.shift()];
    const start = shape.entryEnds(loop[0]).start;
    for (let at = shape.entryEnds(loop[0]).end; at !== start; at = shape.entryEnds(loop[loop.length - 1]).end) {
      const next = outer.findIndex((entry) => shape.entryEnds(entry).start === at);
      if (next < 0) break;
      loop.push(...outer.splice(next, 1));
    }
    loops.push(loop);
  }
  return loops;
}

// Whether a new line is apart from all that its shape held before: every
// point of the line's connected piece is new. `firstNewId` is the shape's
// next id from before the line. A face joins the lines of its outline and
// its holes, so a loop that became a hole in an older face is not loose. A
// line that is the only piece of its shape is not loose.
export function isLoose(shape, edgeId, firstNewId) {
  const pieces = shape.connectedPieces();
  const own = pieces.find((piece) => piece.edgeIds.includes(edgeId));
  return pieces.length > 1 && own.pointIds.every((pointId) => pointId >= firstNewId);
}
