// Measures of a shape and its parts: where a face lies in the world, its
// middle and rim, the faces that touch on one plane, how big a piece is and
// where it lies in the world, the walls beside a face and the room behind it,
// the outline around several faces, whether a line or a face is apart from the
// rest, where points are, and the box around objects with the free place
// beside others.
import { Box3, Ray, Vector3 } from 'three';
import { centerOf } from '../core/flatAreas.js';
import { distance, fromFlat, heightAbove, isOnPlane, mix, planeFrame, pointInLoops, segmentCrossings, toFlat, triangulateFlat } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE, SAME_DIRECTION_COSINE } from '../core/tolerances.js';
import { linePoints, loopPath } from '../doc/linePath.js';
import { edgeIdsOf, facesAtPoint, pointIdsOf } from '../doc/shape.js';
import { meshShape } from '../mesh/meshing.js';
import { triangleHits } from '../mesh/triangleHits.js';
import { isOnClosedSolid } from './faceFinding.js';
import { faceBend, facePlane } from './facePlane.js';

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

// A face that goes into its solid stops this many meters before the next
// face. It is well above ON_SURFACE_TOLERANCE, so the two never count as one.
const ROOM_CLEARANCE = 0.01;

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

// The spot where the inside of a face's outline would balance, on the face's
// plane, in object space. The origin of `facePlane` is only the average of the
// outline's points, so on a half circle it sits nearer the curve.
export function faceMiddle(shape, faceId) {
  const plane = facePlane(shape, faceId);
  const frame = planeFrame(plane.normal, plane.origin);
  return fromFlat(centerOf([loopPath(shape, shape.face(faceId).loops[0]).map((point) => toFlat(point, frame))]), frame);
}

// The spot straight out from the face's middle, on its plane, as far as the
// outline reaches that way. `direction` is a unit direction on the plane.
export function faceRim(shape, faceId, direction) {
  const middle = new Vector3(...faceMiddle(shape, faceId));
  const way = new Vector3(...direction);
  const reach = Math.max(...loopPath(shape, shape.face(faceId).loops[0]).map((point) => new Vector3(...point).sub(middle).dot(way)));
  return middle.addScaledVector(way, reach).toArray();
}

// The shortest straight distance between the two ends of a line of the face.
// Closed lines do not count, and a face with no other lines gives Infinity.
export function shortestLine(shape, faceId) {
  const lines = edgeIdsOf(shape.face(faceId)).map(shape.edge).filter(({ a, b }) => a !== b);
  return Math.min(...lines.map(({ a, b }) => distance(shape.pointPosition(a), shape.pointPosition(b))));
}

// Where these points are and how the lines between them run now, in object
// space, as { points: [{ pointId, position }], curves: [{ edgeId, curve }] }.
// A line counts when both its ends are among the points.
export function pointsWithCurves(shape, pointIds) {
  const chosen = new Set(pointIds);
  const edgeIds = new Set(pointIds.flatMap((pointId) => shape.edgesAt(pointId)));
  const inside = [...edgeIds].map(shape.edge).filter(({ a, b }) => chosen.has(a) && chosen.has(b));
  return {
    points: pointIds.map((pointId) => ({ pointId, position: shape.pointPosition(pointId) })),
    curves: inside.map(({ id, curve }) => ({ edgeId: id, curve })),
  };
}

// Whether the face shares no line with another face.
export function isLoneFace(shape, faceId) {
  return edgeIdsOf(shape.face(faceId)).every((edgeId) => shape.facesUsingEdge(edgeId).length === 1);
}

// The lines of a face where another face reaches past its plane: in front of
// it for `side` 1, and behind it for `side` -1. A new wall that goes that way
// from such a line could lie on that other face. The small bends of the face
// itself and of the side that it is a part of do not count.
export function linesWithWall(shape, faceId, side) {
  const { plane, bend } = faceBend(shape, faceId);
  const reachesPast = (otherId) => {
    const slack = bend + slightBend(shape, otherId);
    return shape.face(otherId).loops.some((loop) => loopPath(shape, loop).some((point) => side * heightAbove(point, plane) > slack));
  };
  return edgeIdsOf(shape.face(faceId)).filter((edgeId) => shape.facesUsingEdge(edgeId).some((otherId) => otherId !== faceId && reachesPast(otherId)));
}

// How far the lines of a face can be from the plane of an outline drawn on it,
// when the face counts as a flat side. A face that bends more than slightly
// gets no more room than a flat one.
function slightBend(shape, faceId) {
  const found = faceBend(shape, faceId);
  return ON_SURFACE_TOLERANCE + (found?.slight ? found.bend : 0);
}

// Whether the face lies on top of a side of a closed solid, no farther from its
// plane than the side bends, and the way to `side` of it goes into that solid.
// A loop that touches the edge of a side makes such a face (see "Paths across a
// face" in README.md). So does an outline on a side that is too curved to take
// it. Its own front can look either way, so the front of the side below says where the solid is.
export function goesIntoSolidBelow(shape, faceId, side) {
  const { plane, points } = faceBend(shape, faceId);
  const frame = planeFrame(plane.normal, plane.origin);
  const flatLoops = (id) => shape.face(id).loops.map((loop) => loopPath(shape, loop).map((point) => toFlat(point, frame)));
  const [outline, ...holes] = flatLoops(faceId);
  const flatPoints = [outline, ...holes].flat();
  // The middle of a triangle is inside the face, never on its lines.
  const spots = triangulateFlat(outline, holes).map((corners) => middleOf(corners.map((index) => flatPoints[index])));
  return shape.faces().some(({ id }) => {
    const below = id === faceId ? null : faceBend(shape, id);
    if (!below) return false;
    const facing = new Vector3(...plane.normal).dot(new Vector3(...below.plane.normal));
    const reach = ON_SURFACE_TOLERANCE + below.bend;
    if (side * facing > -SAME_DIRECTION_COSINE || points.some((point) => Math.abs(heightAbove(point, below.plane)) > reach)) return false;
    return spots.some((spot) => pointInLoops(spot, flatLoops(id))) && isOnClosedSolid(shape, id);
  });
}

function middleOf(points) {
  return points[0].map((_, axis) => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
}

// How far a face can go straight back, in object space, and still stay clear of
// every other face of its connected piece. The way starts at the deepest spot of
// the face, so a bent face can stop a little early, but never late. The nearest
// spot of a triangle behind the face is at one of its corners, where one of its
// sides crosses the face's outline, or straight behind a point of that outline.
export function roomBehindFace(shape, faceId) {
  const { plane, bend } = faceBend(shape, faceId);
  const frame = planeFrame(plane.normal, plane.origin);
  // Flat on the face, with the depth behind it as z.
  const toDepth = (point) => [...toFlat(point, frame), -heightAbove(point, plane)];
  const rims = shape.face(faceId).loops.map((loop) => loopPath(shape, loop).map(toDepth));
  const behind = boxAround(rims.flat()).expandByScalar(ON_SURFACE_TOLERANCE);
  behind.max.z = Infinity;
  // The faces that touch this one can dip as far behind its plane as both bend.
  const touching = new Set(pointIdsOf(shape, shape.face(faceId)).flatMap((pointId) => facesAtPoint(shape, pointId)));
  const rays = rims.flat().map((point) => new Ray(new Vector3(...point), new Vector3(0, 0, 1)));
  const { faceIds } = shape.connectedPieces().find((piece) => piece.faceIds.includes(faceId));
  const meshes = meshShape(shape);
  const depthPoints = ({ positions }) => Array.from({ length: positions.length / 3 }, (_, index) => toDepth(positions.slice(index * 3, index * 3 + 3)));
  const deepest = Math.max(...[...depthPoints(meshes.get(faceId)), ...rims.flat()].map((point) => point[2]));
  let room = Infinity;
  const meet = (depth) => {
    if (depth > -ON_SURFACE_TOLERANCE) room = Math.min(room, depth);
  };
  for (const id of faceIds.filter((other) => other !== faceId)) {
    const { indices } = meshes.get(id);
    const points = depthPoints(meshes.get(id));
    behind.min.z = touching.has(id) ? bend + slightBend(shape, id) : ON_SURFACE_TOLERANCE;
    if (!boxAround(points).intersectsBox(behind)) continue;
    for (const ray of rays) for (const hit of triangleHits(ray, { positions: points.flat(), indices })) meet(hit.z);
    for (let at = 0; at < indices.length; at++) {
      const start = points[indices[at]];
      const end = points[indices[at % 3 === 2 ? at - 2 : at + 1]];
      if (Math.min(start[2], end[2]) >= room) continue;
      if (pointInLoops(start, rims)) meet(start[2]);
      for (const rim of rims) for (const { t } of segmentCrossings(start, end, rim)) meet(mix(start, end, t)[2]);
    }
  }
  return Math.max(0, room - deepest - ROOM_CLEARANCE);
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
