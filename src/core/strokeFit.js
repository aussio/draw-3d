// Stroke fit: turns pen points, already laid on the drawing plane, into a
// path curve. It simplifies to a tolerance and never smooths, so corners stay.
// The path may turn back, cross itself, or close on its own start.
import { Vector2 } from 'three';
import { curves, pathNormal, toClosedPathPoints, toPathPoints } from './curves.js';
import { closestOnSegment } from './planar.js';
import { STROKE_ROUND_STEP } from './tolerances.js';

// When a path needs more points than the maximum, each new try raises the
// tolerance by this factor. A small factor keeps the result close to the
// tolerance asked for, at the cost of more tries.
const TOLERANCE_GROWTH = 1.25;
// An open path's ends sit at along 0 and 1 with no side offset.
const OPEN_START = [0, 0];
const OPEN_END = [1, 0];
// A closed path starts and ends on a, at [0, 0] in meters.
const CLOSED_END = [0, 0];
// A closed path keeps at least this many points, or it has no inside.
const CLOSED_POINT_MINIMUM = 2;

// `options.normal` is the drawing plane's normal. `options.tolerance` is a
// fraction of the line's size: every pen point stays within that distance of
// the result. An open line's size is the distance between its ends. A closed
// line's size is the farthest its pen points get from its start.
// `options.maximumPoints` caps the path's point count. When a and b are one
// spot, the path is closed, and `options.u` may give its direction.
export function pathFromWorldPoints(points, a, b, options) {
  const normal = pathNormal(options.normal);
  if (!normal) return curves.line.fromWorldPoints(points, a, b, options);
  if (sameSpot(a, b)) return closedPath(points, a, normal, options);
  const fractions = toPathPoints(points, normal, a, b);
  if (!fractions) return curves.line.fromWorldPoints(points, a, b, options);
  const kept = simplifyToCount(withoutRepeats(fractions, OPEN_START, OPEN_END, STROKE_ROUND_STEP), options.tolerance, options.maximumPoints);
  return curves.path.round({ type: 'path', n: normal, points: kept });
}

function closedPath(points, a, normal, options) {
  // Lets the curve table pick u, so it matches the path a closed piece gets.
  const picked = curves.path.fromWorldPoints(points, a, a, { normal, u: options.u });
  if (!picked.u) return picked;
  const flat = toClosedPathPoints(points, normal, picked.u, a);
  const size = Math.max(0, ...flat.map((point) => new Vector2(...point).length()));
  const step = STROKE_ROUND_STEP * size;
  const maximumPoints = Math.max(options.maximumPoints, CLOSED_POINT_MINIMUM);
  const loop = withoutRepeats(flat, CLOSED_END, CLOSED_END, step);
  const simplified = simplifyToCount(loop, options.tolerance * size, maximumPoints, step);
  const kept = simplified.length < CLOSED_POINT_MINIMUM ? widestPair(loop) : simplified;
  return curves.path.round({ type: 'path', n: normal, u: picked.u, points: kept });
}

// The two points that keep the most of a loop when a wide tolerance kept
// fewer: the point farthest from the start, and then the point farthest
// from the straight line between the start and that point. In drawn order.
function widestPair(loop) {
  const inside = loop.slice(1, -1);
  if (inside.length < CLOSED_POINT_MINIMUM) return inside;
  const start = loop[0];
  const farIndex = farthestIndex(inside, (point) => distance(point, start));
  const far = inside[farIndex];
  const others = inside.filter((point, index) => index !== farIndex);
  const sideIndex = farthestIndex(others, (point) => closestOnSegment(point, start, far).distance);
  const sideAt = inside.indexOf(others[sideIndex]);
  return sideAt < farIndex ? [others[sideIndex], far] : [far, others[sideIndex]];
}

function farthestIndex(points, measure) {
  let best = 0;
  points.forEach((point, index) => {
    if (measure(point) > measure(points[best])) best = index;
  });
  return best;
}

// The path from the start to the end through the pen points, without points
// that sit within `step` of the point kept before them. A pen that pauses
// sends the same spot many times. The two ends always stay.
function withoutRepeats(points, start, end, step) {
  const path = [start];
  for (const point of [...points, end]) {
    const last = path[path.length - 1];
    if (distance(point, last) >= step) path.push(point);
    else if (point === end) path[path.length - 1] = end;
  }
  if (path.length === 1) path.push(end);
  return path;
}

// The inside points of the simplified path, raising the tolerance until there
// are no more than `maximumPoints`. The loop ends, because a tolerance wider
// than the whole path keeps no points.
function simplifyToCount(path, tolerance, maximumPoints, smallest = STROKE_ROUND_STEP) {
  const limit = Math.max(0, maximumPoints);
  let currentTolerance = Math.max(tolerance, smallest);
  let kept = simplify(path, currentTolerance);
  while (kept.length > limit) {
    currentTolerance *= TOLERANCE_GROWTH;
    kept = simplify(path, currentTolerance);
  }
  return kept;
}

// Keeps the points the path needs so that every point stays within
// `tolerance` of the result (Ramer–Douglas–Peucker). Returns the inside
// points only, without the two ends.
function simplify(path, tolerance) {
  const keep = new Array(path.length).fill(false);
  markFarthest(path, 0, path.length - 1, tolerance, keep);
  return path.filter((point, index) => keep[index] && index > 0 && index < path.length - 1);
}

function markFarthest(path, startIndex, endIndex, tolerance, keep) {
  let farthestIndex = -1;
  let farthestDistance = tolerance;
  for (let index = startIndex + 1; index < endIndex; index++) {
    const gap = closestOnSegment(path[index], path[startIndex], path[endIndex]).distance;
    if (gap > farthestDistance) {
      farthestIndex = index;
      farthestDistance = gap;
    }
  }
  if (farthestIndex < 0) return;
  keep[farthestIndex] = true;
  markFarthest(path, startIndex, farthestIndex, tolerance, keep);
  markFarthest(path, farthestIndex, endIndex, tolerance, keep);
}

function distance([firstX, firstY], [secondX, secondY]) {
  return Math.hypot(firstX - secondX, firstY - secondY);
}

function sameSpot(a, b) {
  return a.every((coordinate, axis) => coordinate === b[axis]);
}
