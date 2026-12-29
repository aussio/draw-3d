// Crossings: where the walls of a shape go through each other. Every line of
// such a shape can still have exactly 2 faces, so openings.js finds nothing.
// Walls that only touch, or that lie flat on each other, do not cross.
import { Box3, Line3, Plane, Triangle, Vector3 } from 'three';
import { loopSides, pathLength } from '../core/paths.js';
import { planeFrame, signedArea, toFlat } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE, POINT_JOIN_DISTANCE, SLIGHT_BEND_SHARE } from '../core/tolerances.js';
import { loopPath } from '../doc/linePath.js';
import { meshFace, sampleLines } from '../mesh/meshing.js';
import { faceBend } from './facePlane.js';

const CORNERS = 3;

// Where these faces of the shape cross, as straight pieces [from, to] in the
// shape's own space. With `changed`, a set of face ids, two faces that are
// both outside it are taken as fine.
export function faceCrossings(shape, faceIds, changed = new Set(faceIds)) {
  const lineSamples = sampleLines(shape);
  const walls = faceIds.map((faceId) => wallOf(shape, faceId, lineSamples)).filter(({ mesh }) => mesh.indices.length);
  const found = [];
  walls.forEach((first, index) => {
    if (changed.has(first.faceId)) found.push(...outlineCrossings(first));
    for (const second of walls.slice(index + 1)) {
      if (changed.has(first.faceId) || changed.has(second.faceId)) found.push(...wallCrossings(first, second));
    }
  });
  return found;
}

// The triangles and the sides of the outline are made on first use, because
// most walls are not near a changed one.
function wallOf(shape, faceId, lineSamples) {
  const face = shape.face(faceId);
  const loops = face.loops.map((loop) => loopPath(shape, loop, lineSamples));
  const mesh = meshFace(shape, face, lineSamples);
  const bend = faceBend(shape, faceId);
  let triangles = null;
  let sides = null;
  return {
    faceId,
    loops,
    mesh,
    bend,
    wobble: wobbleOf(bend),
    box: new Box3().setFromArray(mesh.positions),
    get triangles() {
      return (triangles ??= trianglesOf(mesh));
    },
    get sides() {
      return (sides ??= loops.flatMap(loopSides).map(sideOf));
    },
  };
}

function sideOf([from, to]) {
  const line = new Line3(new Vector3(...from), new Vector3(...to));
  return { line, box: new Box3().setFromPoints([line.start, line.end]) };
}

// How far a wall can stray from the side it is meant to be. A side drawn by
// hand bends a little, so near a shared line it can dip through the wall next
// to it by about that much. A wall that is meant to be round gets no more
// than a flat one of its size.
function wobbleOf(bend) {
  if (!bend?.bend) return 0;
  return bend.bend * Math.min(1, SLIGHT_BEND_SHARE / bend.share);
}

function trianglesOf({ positions, indices }) {
  const triangles = [];
  for (let start = 0; start < indices.length; start += CORNERS) {
    const corners = indices.slice(start, start + CORNERS).map((index) => new Vector3().fromArray(positions, index * CORNERS));
    const plane = new Triangle(...corners).getPlane(new Plane());
    triangles.push({ corners, plane, box: new Box3().setFromPoints(corners) });
  }
  return triangles;
}

// --- two walls --------------------------------------------------------------------

function wallCrossings(first, second) {
  if (!first.box.intersectsBox(second.box)) return [];
  const found = [];
  const wobble = ON_SURFACE_TOLERANCE + first.wobble + second.wobble;
  const near = second.triangles.filter(({ box }) => box.intersectsBox(first.box));
  for (const triangle of first.triangles) {
    if (!triangle.box.intersectsBox(second.box)) continue;
    for (const other of near) {
      if (!triangle.box.intersectsBox(other.box)) continue;
      const piece = sharedPiece(triangle, other);
      if (!piece) continue;
      const slope = triangle.plane.normal.clone().cross(other.plane.normal).length();
      const middle = piece.getCenter(new Vector3());
      if ([first, second].every((wall) => isInside(wall, middle, wobble / slope))) found.push([piece.start.toArray(), piece.end.toArray()]);
    }
  }
  return found;
}

// The straight piece that two triangles share, or null when they do not meet,
// lie flat on each other or only touch at a spot.
function sharedPiece(first, second) {
  const ofFirst = cutByPlane(first.corners, second.plane);
  const ofSecond = ofFirst && cutByPlane(second.corners, first.plane);
  if (!ofSecond) return null;
  const [from, to] = ofFirst;
  const length = from.distanceTo(to);
  if (length <= ON_SURFACE_TOLERANCE) return null;
  const along = to.clone().sub(from).divideScalar(length);
  const places = ofSecond.map((point) => point.clone().sub(from).dot(along));
  const start = Math.max(0, Math.min(...places));
  const end = Math.min(length, Math.max(...places));
  if (end - start <= ON_SURFACE_TOLERANCE) return null;
  return new Line3(...[start, end].map((place) => from.clone().addScaledVector(along, place)));
}

// The two spots where a plane cuts the sides of a triangle, or null when the
// triangle does not reach both sides of the plane. A wall that folds along a
// line in another wall, or lies on it, only touches it.
function cutByPlane(corners, plane) {
  const heights = corners.map((corner) => plane.distanceToPoint(corner)).map((height) => (Math.abs(height) <= POINT_JOIN_DISTANCE ? 0 : height));
  if (Math.min(...heights) >= 0 || Math.max(...heights) <= 0) return null;
  const ends = corners.filter((corner, index) => heights[index] === 0);
  heights.forEach((height, index) => {
    const next = (index + 1) % CORNERS;
    if (height * heights[next] < 0) ends.push(corners[index].clone().lerp(corners[next], height / (height - heights[next])));
  });
  return ends.length === 2 ? ends : null;
}

// Whether a spot on a wall is farther than `margin` from every edge of it.
function isInside({ sides }, spot, margin) {
  const closest = new Vector3();
  return sides.every(({ box, line }) => box.distanceToPoint(spot) > margin || line.closestPointToPoint(spot, true, closest).distanceTo(spot) > margin);
}

// --- one wall ---------------------------------------------------------------------

// The whole outline of a flat wall whose lines cross each other, or whose
// hole reaches past its outline. Then the triangles do not fill the area that
// the outline and the holes enclose.
function outlineCrossings({ loops, bend, triangles }) {
  if (!bend?.slight) return [];
  const frame = planeFrame(bend.plane.normal, bend.plane.origin);
  const areaOf = (points) => Math.abs(signedArea(points.map((point) => toFlat(point, frame))));
  const [outline, ...holes] = loops.map(areaOf);
  const enclosed = holes.reduce((area, hole) => area - hole, outline);
  const filled = triangles.reduce((area, { corners }) => area + areaOf(corners.map((corner) => corner.toArray())), 0);
  const length = loops.reduce((sum, loop) => sum + pathLength([...loop, loop[0]]), 0);
  return Math.abs(filled - enclosed) > ON_SURFACE_TOLERANCE * length ? loops.flatMap(loopSides) : [];
}
