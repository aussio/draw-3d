// Stroke fit: turns pen points, already laid on the drawing plane, into a
// stroke curve. It simplifies to a tolerance and never smooths, so corners stay.
import { curves, strokeNormal, toStrokePoints } from './curves.js';
import { closestOnSegment } from './planar.js';
import { STROKE_ROUND_STEP } from './tolerances.js';

// When a stroke needs more points than the maximum, each new try raises the
// tolerance by this factor. A small factor keeps the result close to the
// tolerance asked for, at the cost of more tries.
const TOLERANCE_GROWTH = 1.25;
const STROKE_START = [0, 0];
const STROKE_END = [1, 0];

// `options.normal` is the drawing plane's normal. `options.tolerance` is a
// fraction of the line length: every pen point stays within that distance of
// the result. `options.maximumPoints` caps the stroke's point count.
export function strokeFromWorldPoints(points, a, b, options) {
  const normal = strokeNormal(options.normal);
  const strokePoints = normal && toStrokePoints(points, normal, a, b);
  if (!strokePoints) return curves.line.fromWorldPoints(points, a, b, options);
  const path = pathWithoutRepeats(strokePoints);
  const kept = simplifyToCount(path, options.tolerance, options.maximumPoints);
  return curves.stroke.round({ type: 'stroke', n: normal, points: kept });
}

// The path from the start to the end through the pen points, without points
// that sit on the point kept before them. A pen that pauses sends the same
// spot many times. The two ends always stay.
function pathWithoutRepeats(strokePoints) {
  const path = [STROKE_START];
  for (const point of [...strokePoints, STROKE_END]) {
    const last = path[path.length - 1];
    if (distance(point, last) >= STROKE_ROUND_STEP) path.push(point);
    else if (point === STROKE_END) path[path.length - 1] = STROKE_END;
  }
  return path;
}

// The inside points of the simplified path, raising the tolerance until there
// are no more than `maximumPoints`. The loop ends, because a tolerance wider
// than the whole path keeps no points.
function simplifyToCount(path, tolerance, maximumPoints) {
  const limit = Math.max(0, maximumPoints);
  let currentTolerance = Math.max(tolerance, STROKE_ROUND_STEP);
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

function distance([firstT, firstSide], [secondT, secondSide]) {
  return Math.hypot(firstT - secondT, firstSide - secondSide);
}
