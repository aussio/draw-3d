// Measures of a shape and its parts: how much a face bends and where it lies in
// the world, the faces that touch on one plane, how big a piece is and where it
// lies in the world, the outline around several faces, whether a line or a
// face is apart from the rest, where points are in the world, and the box
// around objects with the free place beside others.
import { Box3, Vector3 } from 'three';
import { distance, heightAbove, isOnPlane, planeFrame, signedArea, toFlat } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE, SAME_DIRECTION_COSINE } from '../core/tolerances.js';
import { linePoints, loopPath } from '../doc/linePath.js';
import { edgeIdsOf } from '../doc/shape.js';
import { facePlane } from './faceFinding.js';

// The plane of a bent face can sit off the face's lines by up to the face's
// bend, and can reach past them by as much. So the box of a piece grows by this
// many times the most that any of its faces bends.
const BEND_BOX_FACTOR = 2;
// A box has 8 corners: bit 0 picks x, bit 1 y and bit 2 z.
const BOX_CORNERS = 8;
const AXIS_BITS = [1, 2, 4];

// A box that would land within OVERLAP_MARGIN meters of another goes to its
// right instead, BESIDE_GAP meters past it, as in the old app.
const OVERLAP_MARGIN = 0.25;
const BESIDE_GAP = 1;
const AXES = Object.freeze([0, 1, 2]);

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

// Whether the face shares no line with another face.
export function isLoneFace(shape, faceId) {
  return edgeIdsOf(shape.face(faceId)).every((edgeId) => shape.facesUsingEdge(edgeId).length === 1);
}

// Where points of an object are in world space, as { pointId, position }.
export function pointsInWorld(scene, objectId, pointIds) {
  const shape = scene.shapeOfObject(objectId);
  const space = scene.space(objectId);
  return pointIds.map((pointId) => ({ pointId, position: space.toWorld(shape.pointPosition(pointId)) }));
}

// The length of the piece's box from corner to corner, with its lines as
// they bend.
export function pieceSize(shape, piece) {
  return boxAround(piece.edgeIds.flatMap((edgeId) => linePoints(shape, shape.edge(edgeId)))).getSize(new Vector3()).length();
}

// The box around a piece's faces in world space, as a Box3. It holds their
// lines and their planes as they bend, and a spot that lies on a face touches
// it. It is empty for a piece with no faces. `space` is from scene.space().
export function pieceWorldBox(shape, piece, space) {
  const box = boxAround(piece.faceIds.flatMap((faceId) => shape.face(faceId).loops.flatMap((loop) => loopPath(shape, loop))));
  if (box.isEmpty()) return box;
  box.expandByScalar(BEND_BOX_FACTOR * Math.max(...piece.faceIds.map((faceId) => faceBend(shape, faceId)?.bend ?? 0)));
  return boxAround(boxCorners({ min: box.min.toArray(), max: box.max.toArray() }).map(space.toWorld)).expandByScalar(ON_SURFACE_TOLERANCE);
}

// The corner positions of a box { min, max }.
export function boxCorners({ min, max }) {
  return Array.from({ length: BOX_CORNERS }, (_, corner) => AXIS_BITS.map((bit, axis) => (corner & bit ? max : min)[axis]));
}

// The box around some positions, as a Box3.
export function boxAround(positions) {
  return new Box3().setFromPoints(positions.map((position) => new Vector3(...position)));
}

// The box around these objects of a scene in world space, with their lines as
// they bend: { min, max }, or null when they have no points.
export function worldBox(scene, objectIds = scene.objects().map((object) => object.id)) {
  const box = new Box3();
  for (const objectId of objectIds) {
    if (scene.object(objectId).shape === null) continue;
    const shape = scene.shapeOfObject(objectId);
    const positions = [...shape.points().map((point) => point.position), ...shape.edges().flatMap((edge) => linePoints(shape, edge))];
    box.union(boxAround(positions.map(scene.space(objectId).toWorld)));
  }
  return box.isEmpty() ? null : { min: box.min.toArray(), max: box.max.toArray() };
}

// The offset that takes `box` to the first free place among `boxes`: none
// if it is clear of them all, else to the right by whole meters, so its
// points stay on the grid. Each box is { min, max }.
export function besideOffset(boxes, box) {
  let shift = 0;
  const near = () => boxes.find((other) => boxesNear(other, movedRight(box, shift)));
  for (let other = near(); other; other = near()) shift = Math.ceil(other.max[0] + BESIDE_GAP - box.min[0]);
  return [shift, 0, 0];
}

function movedRight({ min, max }, shift) {
  return { min: [min[0] + shift, min[1], min[2]], max: [max[0] + shift, max[1], max[2]] };
}

function boxesNear(first, second) {
  return AXES.every((axis) => first.min[axis] <= second.max[axis] + OVERLAP_MARGIN && second.min[axis] <= first.max[axis] + OVERLAP_MARGIN);
}

// The corners of a mesh's triangles in world space, three positions each, as
// one flat list of numbers.
export function worldTriangles({ positions, triangles }, space) {
  return [...triangles].flatMap((index) => space.toWorld(positions.slice(index * 3, index * 3 + 3)));
}

// The points of every connected piece that holds a face that `isWanted(faceId)`
// accepts.
export function pointsOfPieces(shape, isWanted) {
  return shape
    .connectedPieces()
    .filter((piece) => piece.faceIds.some(isWanted))
    .flatMap((piece) => piece.pointIds);
}

// A face, and every flat face on its plane that a line joins to it, one after
// another, as ids. `bends` holds what faceBend gives for each face that counts.
// A bent face comes back alone.
export function touchingOnPlane(shape, faceId, bends) {
  const { plane, bend } = bends.get(faceId);
  if (bend > 0) return [faceId];
  const normal = new Vector3(...plane.normal);
  const isOnIt = (other) => other && other.bend === 0 && normal.dot(new Vector3(...other.plane.normal)) > SAME_DIRECTION_COSINE && isOnPlane(other.points, plane);
  const found = new Set([faceId]);
  for (const memberId of found) {
    for (const edgeId of edgeIdsOf(shape.face(memberId))) {
      for (const otherId of shape.facesUsingEdge(edgeId)) if (isOnIt(bends.get(otherId))) found.add(otherId);
    }
  }
  return [...found];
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
