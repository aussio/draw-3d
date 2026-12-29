// Flat geometry: the plane of a loop, 2D positions on that plane, areas,
// inside tests, crossings and triangles. It also holds the small math on
// positions, such as the distance between two. Points are plain [x, y, z] or
// [x, y].
import { ShapeUtils, Vector2, Vector3 } from 'three';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE } from './tolerances.js';

// planeFrame picks the world up axis as its helper direction. When the normal
// is this close to straight up, the cross product gets too short to trust, so
// the helper switches to the X axis.
const UP_AXIS_LIMIT = 0.9;
const UP_AXIS = [0, 1, 0];
const SIDE_AXIS = [1, 0, 0];
const ORIGIN = [0, 0, 0];

// A tetrahedron's volume is the triple product of its sides over 6.
export const TRIPLE_PRODUCT_PER_VOLUME = 6;

// A loop with fewer points than this has no inside.
export const MIN_LOOP_POINTS = 3;

// The distance between two [x, y, z] positions.
export function distance(first, second) {
  return Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2]);
}

// The distance between two flat [x, y] positions.
export function flatDistance(first, second) {
  return Math.hypot(first[0] - second[0], first[1] - second[1]);
}

// The position at `fraction` of the way from `start` to `end`. It works for
// [x, y, z] and for flat [x, y] positions.
export function mix(start, end, fraction) {
  return start.map((value, axis) => value + (end[axis] - value) * fraction);
}

// Two positions are one spot when every coordinate is the same. A closed
// line's ends are one point, so they match bit for bit.
export function sameSpot(first, second) {
  return first.every((coordinate, axis) => coordinate === second[axis]);
}

// `value` counted round a ring of `size` places, such as a loop's entries. A
// value below 0 counts back from the end.
export function positiveModulo(value, size) {
  return ((value % size) + size) % size;
}

// Sorts numbers, such as point, line and face ids, from low to high.
export function byNumber(first, second) {
  return first - second;
}

// The smallest and the largest of some numbers.
export function rangeOf(values) {
  return [Math.min(...values), Math.max(...values)];
}

// The average facing direction of a loop, which also works for a bent loop.
// Returns null when the loop has no area, so it has no direction.
export function newellNormal(points) {
  const sum = new Vector3();
  for (let index = 0; index < points.length; index++) {
    const [ax, ay, az] = points[index];
    const [bx, by, bz] = points[(index + 1) % points.length];
    sum.x += (ay - by) * (az + bz);
    sum.y += (az - bz) * (ax + bx);
    sum.z += (ax - bx) * (ay + by);
  }
  if (sum.length() < NEAR_ZERO) return null;
  return sum.normalize().toArray();
}

// The plane of a loop: its average facing direction through the middle of its
// points. Null when the loop has no area.
export function planeThrough(path) {
  const normal = newellNormal(path);
  if (!normal) return null;
  const middle = path.reduce((sum, point) => sum.add(new Vector3(...point)), new Vector3()).divideScalar(path.length);
  return { normal, origin: middle.toArray() };
}

// Two unit directions u and v on the plane with this normal, with
// u × v = normal. If `direction` is given and not along the normal, u follows
// it, so a line's plane frame lines up with the line.
export function planeFrame(normal, origin = ORIGIN, direction = null) {
  const unitNormal = new Vector3(...normal).normalize();
  const u = direction ? alongPlane(unitNormal, direction) : null;
  const firstAxis = u ?? fallbackAxis(unitNormal);
  const secondAxis = new Vector3().crossVectors(unitNormal, firstAxis);
  return {
    origin: [...origin],
    normal: unitNormal.toArray(),
    u: firstAxis.toArray(),
    v: secondAxis.toArray(),
  };
}

// The 2D position of a point on a plane frame. Points off the plane drop
// straight onto it.
export function toFlat(point, frame) {
  const offset = new Vector3(...point).sub(new Vector3(...frame.origin));
  return [offset.dot(new Vector3(...frame.u)), offset.dot(new Vector3(...frame.v))];
}

// The place in space of a flat point on a plane frame.
export function fromFlat([x, y], frame) {
  return new Vector3(...frame.origin).addScaledVector(new Vector3(...frame.u), x).addScaledVector(new Vector3(...frame.v), y).toArray();
}

// How far a spot is above a plane or a plane frame.
export function heightAbove(point, plane) {
  return new Vector3(...point).sub(new Vector3(...plane.origin)).dot(new Vector3(...plane.normal));
}

// Whether every point is within ON_SURFACE_TOLERANCE of the plane.
export function isOnPlane(points, plane) {
  return points.every((point) => Math.abs(heightAbove(point, plane)) <= ON_SURFACE_TOLERANCE);
}

// The area of a flat loop. Positive when the loop runs counterclockwise.
export function signedArea(points) {
  let twiceArea = 0;
  for (let index = 0; index < points.length; index++) {
    const [ax, ay] = points[index];
    const [bx, by] = points[(index + 1) % points.length];
    twiceArea += ax * by - bx * ay;
  }
  return twiceArea / 2;
}

// Whether a flat point lies inside an outline and outside all of its holes.
// It counts loop crossings on a ray, so the loops can run either way.
export function pointInLoops(point, loops) {
  const [x, y] = point;
  let inside = false;
  for (const loop of loops) {
    for (let index = 0; index < loop.length; index++) {
      const [ax, ay] = loop[index];
      const [bx, by] = loop[(index + 1) % loop.length];
      if (ay > y === by > y) continue;
      const crossingX = ax + ((y - ay) / (by - ay)) * (bx - ax);
      if (crossingX > x) inside = !inside;
    }
  }
  return inside;
}

// Where the flat segment from `start` to `end` meets each side of a flat
// loop, sorted along the segment. `t` is the fraction along the segment and
// `sideT` the fraction along side `sideIndex`, which runs from loop[sideIndex]
// to the next point. A side that runs parallel to the segment never counts.
// `sideT` stops short of 1, so a hit on a loop point counts once.
export function segmentCrossings(start, end, loop) {
  const segment = new Vector2(...end).sub(new Vector2(...start));
  const crossings = [];
  for (let sideIndex = 0; sideIndex < loop.length; sideIndex++) {
    const sideStart = new Vector2(...loop[sideIndex]);
    const side = new Vector2(...loop[(sideIndex + 1) % loop.length]).sub(sideStart);
    const denominator = segment.cross(side);
    if (Math.abs(denominator) < NEAR_ZERO) continue;
    const between = sideStart.clone().sub(new Vector2(...start));
    const t = between.cross(side) / denominator;
    const sideT = between.cross(segment) / denominator;
    if (t >= 0 && t <= 1 && sideT >= 0 && sideT < 1) crossings.push({ t, sideIndex, sideT });
  }
  return crossings.sort((first, second) => first.t - second.t);
}

// Whether a flat closed loop crosses itself: two of its sides that are not
// next to each other meet. Sides that only touch end to end with their
// neighbors do not count. The loop must not repeat its first point at the end.
export function loopCrossesItself(loop) {
  const count = loop.length;
  for (let first = 0; first < count; first++) {
    for (let second = first + 1; second < count; second++) {
      const neighbors = second === first + 1 || (first === 0 && second === count - 1);
      if (neighbors) continue;
      if (sidesMeet(loop[first], loop[(first + 1) % count], loop[second], loop[(second + 1) % count])) return true;
    }
  }
  return false;
}

// Whether the flat segments p1–p2 and q1–q2 share any point.
function sidesMeet(p1, p2, q1, q2) {
  const d1 = turn(q1, q2, p1);
  const d2 = turn(q1, q2, p2);
  const d3 = turn(p1, p2, q1);
  const d4 = turn(p1, p2, q2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (d1 === 0 && onSegment(q1, q2, p1)) || (d2 === 0 && onSegment(q1, q2, p2)) || (d3 === 0 && onSegment(p1, p2, q1)) || (d4 === 0 && onSegment(p1, p2, q2));
}

// Twice the signed area of the triangle a, b, c: above 0 when c is to the
// left of a to b.
function turn(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(start, end, point) {
  return Math.min(start[0], end[0]) <= point[0] && point[0] <= Math.max(start[0], end[0]) && Math.min(start[1], end[1]) <= point[1] && point[1] <= Math.max(start[1], end[1]);
}

// The closest spot to `point` on the segment from `start` to `end`. `t` is
// the fraction along the segment. Flat [x, y] points work too, and then the
// closest point comes back with z = 0.
export function closestOnSegment(point, start, end) {
  const startVector = new Vector3(...start);
  const segment = new Vector3(...end).sub(startVector);
  const lengthSquared = segment.lengthSq();
  const along = lengthSquared < NEAR_ZERO ? 0 : new Vector3(...point).sub(startVector).dot(segment) / lengthSquared;
  const t = Math.min(1, Math.max(0, along));
  const closest = startVector.addScaledVector(segment, t);
  return { t, point: closest.toArray(), distance: closest.distanceTo(new Vector3(...point)) };
}

// Triangles that fill a flat outline with holes. The loops must not repeat
// their first point at the end. Each triangle is three indexes into the
// outline points followed by each hole's points, and runs counterclockwise.
// The triangulation gives every triangle the same turn, so they all turn
// together. Turning each one by its own area would flip some of the slivers
// that points in a row make, and then two triangles would run a shared side
// the same way, which breaks a closed solid.
export function triangulateFlat(outline, holes = []) {
  const allPoints = [outline, ...holes].flat();
  const triangles = ShapeUtils.triangulateShape(
    outline.map((point) => new Vector2(...point)),
    holes.map((hole) => hole.map((point) => new Vector2(...point))),
  );
  const total = triangles.reduce((sum, triangle) => sum + signedArea(triangle.map((index) => allPoints[index])), 0);
  return total < 0 ? triangles.map(([first, second, third]) => [first, third, second]) : triangles.map((triangle) => [...triangle]);
}

// `direction` with its part along the normal taken out, or null when nothing
// is left.
function alongPlane(unitNormal, direction) {
  const vector = new Vector3(...direction);
  vector.addScaledVector(unitNormal, -vector.dot(unitNormal));
  if (vector.length() < NEAR_ZERO) return null;
  return vector.normalize();
}

function fallbackAxis(unitNormal) {
  const helper = Math.abs(unitNormal.y) < UP_AXIS_LIMIT ? UP_AXIS : SIDE_AXIS;
  return new Vector3().crossVectors(new Vector3(...helper), unitNormal).normalize();
}
