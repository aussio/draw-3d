// Paths: lines as lists of points with straight pieces between them, so a
// curved line and a straight line take the same math. A place along a path is
// a number: 1.5 is halfway from its point 1 to its point 2. The parts that
// find crossings need flat [x, y] points. The others also work in space.
import { byNumber, closestOnSegment, distance, flatDistance, mix, pointInLoops, segmentCrossings } from './planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE, PARALLEL_SINE } from './tolerances.js';

// A line drawn by hand wobbles. When it strays from the line it follows by no
// more than this share of its length, it is meant to run along that line.
// Hand-drawn lines in saved scenes stray by up to 0.013.
const HAND_WOBBLE_SHARE = 0.03;

export function loopSides(loop) {
  return loop.map((point, index) => [point, loop[(index + 1) % loop.length]]);
}

export function pathSides(path) {
  return path.slice(1).map((point, index) => [path[index], point]);
}

export function pathLength(path) {
  return pathSides(path).reduce((length, [start, end]) => length + distance(start, end), 0);
}

// The part of a path between two places along it, as points.
export function stretch(points, from, to) {
  const at = (place) => (Number.isInteger(place) ? points[place] : mix(points[Math.floor(place)], points[Math.ceil(place)], place % 1));
  return [at(from), ...points.slice(Math.floor(from) + 1, Math.ceil(to)), at(to)];
}

export function distanceToLine(point, path) {
  return Math.min(...pathSides(path).map(([start, end]) => closestOnSegment(point, start, end).distance));
}

// The nearest spot to a point on a path: `t` of the way along the straight
// piece that starts at point `index`.
export function nearestOnPath(point, path) {
  let nearest = { distance: Infinity, index: 0, t: 0 };
  pathSides(path).forEach(([start, end], index) => {
    const { distance, t } = closestOnSegment(point, start, end);
    if (distance < nearest.distance) nearest = { distance, index, t };
  });
  return nearest;
}

// The place along a path that is nearest to the point.
export function placeOnPath(point, path) {
  const { index, t } = nearestOnPath(point, path);
  return index + t;
}

// Whether a path runs within the tolerance of the straight line between its
// ends.
export function isStraight(path, tolerance = ON_SURFACE_TOLERANCE) {
  const ends = [path[0], path[path.length - 1]];
  return path.every((point) => distanceToLine(point, ends) < tolerance);
}

// Whether every point of a path lies on another path.
export function follows(path, other, tolerance = ON_SURFACE_TOLERANCE) {
  return path.every((point) => distanceToLine(point, other) <= tolerance);
}

// Whether two paths run along each other, each on the other.
export function samePath(first, second, tolerance = ON_SURFACE_TOLERANCE) {
  return follows(first, second, tolerance) && follows(second, first, tolerance);
}

// Where segment a-b meets segment c-d, as shares along a-b from 0 to 1. The
// ends of c-d that touch a-b count too, which covers lines that overlap.
export function crossings(a, b, c, d) {
  if (areApart(a, b, c, d, 0) || areApart(a, b, c, d, 1)) return [];
  const along = [b[0] - a[0], b[1] - a[1]];
  const other = [d[0] - c[0], d[1] - c[1]];
  const length = Math.hypot(...along);
  if (length < NEAR_ZERO) return [];
  const found = [];
  const denominator = along[0] * other[1] - along[1] * other[0];
  if (Math.abs(denominator) > NEAR_ZERO) {
    const t = ((c[0] - a[0]) * other[1] - (c[1] - a[1]) * other[0]) / denominator;
    const otherT = ((c[0] - a[0]) * along[1] - (c[1] - a[1]) * along[0]) / denominator;
    const otherLength = Math.hypot(...other);
    const inRange = (value, size) => value > -ON_SURFACE_TOLERANCE / size && value < 1 + ON_SURFACE_TOLERANCE / size;
    if (inRange(t, length) && inRange(otherT, otherLength)) found.push(Math.min(1, Math.max(0, t)));
  }
  for (const end of [c, d]) {
    const t = ((end[0] - a[0]) * along[0] + (end[1] - a[1]) * along[1]) / (length * length);
    const off = Math.abs((end[0] - a[0]) * along[1] - (end[1] - a[1]) * along[0]) / length;
    if (t > 0 && t < 1 && off < ON_SURFACE_TOLERANCE) found.push(t);
  }
  return found;
}

// Whether two segments sit clear of each other along one axis. It rules out
// most pairs of a long drawing at once.
function areApart(a, b, c, d, axis) {
  const reach = 2 * ON_SURFACE_TOLERANCE;
  return Math.max(a[axis], b[axis]) + reach < Math.min(c[axis], d[axis]) || Math.max(c[axis], d[axis]) + reach < Math.min(a[axis], b[axis]);
}

// Where two flat lines, each a point and a unit direction, meet, or null when
// they run side by side.
export function lineMeeting(first, second) {
  const denominator = first.along[0] * second.along[1] - first.along[1] * second.along[0];
  if (Math.abs(denominator) < PARALLEL_SINE) return null;
  const offset = [second.point[0] - first.point[0], second.point[1] - first.point[1]];
  const t = (offset[0] * second.along[1] - offset[1] * second.along[0]) / denominator;
  return [first.point[0] + first.along[0] * t, first.point[1] + first.along[1] * t];
}

// Where a flat line crosses itself, in points along the line, both times it
// passes each crossing.
export function ownCrossings(flat, closed) {
  const last = flat.length - 1;
  const found = [];
  for (let index = 0; index + 2 < last; index++) {
    const rest = flat.slice(index + 2);
    for (const { t, sideIndex, sideT } of segmentCrossings(flat[index], flat[index + 1], rest)) {
      const other = index + 2 + sideIndex;
      const meetsAtStart = closed && index === 0 && other === last - 1;
      if (sideIndex < rest.length - 1 && !meetsAtStart) found.push(index + t, other + sideT);
    }
  }
  return found;
}

// --- a line on an area ------------------------------------------------------------

// The parts of a flat line inside the loops of an area, each as [start, end] in places along
// the line: 1.5 is halfway from point 1 to point 2. The parts that run along
// the area's edge are left out, because there the edge itself is the line.
// `edgePaths` are the lines around the area. Returns { parts, alongEdge }, where
// `alongEdge` says that a part was left out.
export function partsInside(line, loops, edgePaths) {
  const sides = loops.flatMap(loopSides);
  const runs = line.length > 2 ? edgePaths.flatMap((path) => edgeRuns(line, path)) : [];
  const inRun = (place) => runs.some(([start, end]) => place > start && place < end);
  const parts = [];
  let part = null;
  let inside = false;
  let alongEdge = false;
  for (let index = 0; index + 1 < line.length; index++) {
    const [a, b] = [line[index], line[index + 1]];
    const length = flatDistance(a, b);
    if (length < NEAR_ZERO) continue;
    const runEnds = runs.flat().map((place) => place - index).filter((t) => t > 0 && t < 1);
    const ts = [0, 1, ...sides.flatMap(([c, d]) => crossings(a, b, c, d)), ...runEnds].sort(byNumber);
    for (let step = 0; step + 1 < ts.length; step++) {
      const [from, to] = [ts[step], ts[step + 1]];
      if (to === from) continue;
      const middle = (from + to) / 2;
      // A piece too short to judge goes the way of the piece before it.
      if ((to - from) * length >= ON_SURFACE_TOLERANCE || !part) {
        const along = inRun(index + middle);
        alongEdge ||= along;
        inside = !along && pointInLoops(mix(a, b, middle), loops);
      }
      if (!inside) {
        part = null;
        continue;
      }
      if (!part) parts.push((part = { start: index + from, length: 0 }));
      part.end = index + to;
      part.length += (to - from) * length;
    }
  }
  return { parts: parts.filter((found) => found.length >= ON_SURFACE_TOLERANCE).map(({ start, end }) => [start, end]), alongEdge };
}

// The runs of a line along one edge of the area, longest first, as [start,
// end] in places along the line. A run starts and ends where the line touches
// the edge. A closed line is walked from its point farthest from the edge, so
// no run goes past its start.
function edgeRuns(line, edgePath) {
  const strays = line.map((point) => distanceToLine(point, edgePath));
  const count = line.length - 1;
  const closed = flatDistance(line[0], line[count]) < NEAR_ZERO;
  const first = closed ? strays.indexOf(Math.max(...strays)) % count : 0;
  const pointAt = (at) => line[closed ? (first + at) % count : at];
  const strayAt = (at) => strays[closed ? (first + at) % count : at];
  const edgeSides = pathSides(edgePath);
  const touches = [];
  let walked = 0;
  for (let at = 0; at < count; at++) {
    const [a, b] = [pointAt(at), pointAt(at + 1)];
    const length = flatDistance(a, b);
    const ts = edgeSides.flatMap(([c, d]) => crossings(a, b, c, d));
    if (strayAt(at) < ON_SURFACE_TOLERANCE) ts.push(0);
    if (at === count - 1 && strayAt(count) < ON_SURFACE_TOLERANCE) ts.push(1);
    for (const t of ts.sort(byNumber)) touches.push({ at: at + t, walked: walked + t * length });
    walked += length;
  }
  const runs = [];
  let start = 0;
  while (start < touches.length) {
    let end = touches.length - 1;
    while (end > start && !runsAlong(touches[start], touches[end], strayAt)) end--;
    if (end > start) runs.push([touches[start].at, touches[end].at]);
    start = Math.max(end, start + 1);
  }
  return closed ? runs.flatMap(([from, to]) => roundTheStart(from + first, to + first, count)) : runs;
}

function runsAlong(start, end, strayAt) {
  const length = end.walked - start.walked;
  if (length < ON_SURFACE_TOLERANCE) return false;
  for (let at = Math.ceil(start.at); at <= end.at; at++) if (strayAt(at) > length * HAND_WOBBLE_SHARE) return false;
  return true;
}

// A stretch of a closed line, counted on past its last point, as stretches
// that stay within the line's own count.
function roundTheStart(from, to, count) {
  if (from >= count) return [[from - count, to - count]];
  return to <= count ? [[from, to]] : [[from, count], [0, to - count]];
}

// The pieces of a line between the spots where it meets `others`, from its
// parts inside an area. A closed line can start in the middle of a piece, so
// its last piece runs on into its first one there.
export function piecesBetween(parts, others) {
  const sides = others.flatMap(pathSides);
  const isSpot = (piece) => piece.every((point) => flatDistance(point, piece[0]) < ON_SURFACE_TOLERANCE);
  const pieces = [];
  for (const part of parts) {
    let piece = [part[0]];
    for (const [a, b] of pathSides(part)) {
      for (const t of sides.flatMap(([c, d]) => crossings(a, b, c, d)).sort(byNumber)) {
        const spot = mix(a, b, t);
        if (isSpot([spot, ...piece])) continue;
        pieces.push([...piece, spot]);
        piece = [spot];
      }
      piece.push(b);
    }
    if (!isSpot(piece)) pieces.push(piece);
  }
  const [first, last] = [pieces[0], pieces[pieces.length - 1]];
  if (pieces.length < 2 || flatDistance(first[0], last[last.length - 1]) >= NEAR_ZERO) return pieces;
  if (others.some((other) => distanceToLine(first[0], other) < ON_SURFACE_TOLERANCE)) return pieces;
  return [...pieces.slice(1, -1), [...last, ...first.slice(1)]];
}
