// The flat side of a cut: where a cut line runs on a face, and the areas that
// the cut lines close off there. Everything here is flat: points are [x, y]
// on the face's plane, and a line is a list of points with straight pieces
// between them, so a drawn line and a straight line take the same path.
import { Vector2 } from 'three';
import { closestOnSegment, flatDistance, mix, pointInLoops, signedArea, triangulateFlat } from '../core/planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { byNumber } from '../doc/shape.js';

// Flat areas smaller than this, in square meters, are not areas.
const MIN_AREA = 1e-9;
// A line drawn by hand wobbles. When it strays from the line it follows by no
// more than this share of its length, it is meant to run along that line.
// Hand-drawn lines in saved scenes stray by up to 0.013.
const HAND_WOBBLE_SHARE = 0.03;

// --- a cut line on a face ---------------------------------------------------------

// The parts of a line inside the face, each as [start, end] in places along
// the line: 1.5 is halfway from point 1 to point 2. The parts that run along
// the face's edge are left out, because there the edge itself is the line.
// `edgePaths` are the face's own lines. Returns { parts, alongEdge }, where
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

// The part of a line between two places along it, as points.
export function stretch(points, from, to) {
  const at = (place) => (Number.isInteger(place) ? points[place] : mix(points[Math.floor(place)], points[Math.ceil(place)], place % 1));
  return [at(from), ...points.slice(Math.floor(from) + 1, Math.ceil(to)), at(to)];
}

// The runs of a line along one edge of the face, longest first, as [start,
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
// parts inside the face. A closed line can start in the middle of a piece, so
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

// --- areas --------------------------------------------------------------------------

// The areas that the lines make on a face, as { going, staying }. Each area is
// { loop, inside }: its counterclockwise loop and a spot well inside it. The
// face's outline and the lines form a flat drawing: every line splits where it
// crosses another, then each area is walked.
//   Everything inside a ring goes, however big it is.
//   The other lines split what is left. Of each part that they split, every
//   area goes except the biggest one.
export function cutAreas(loops, lines, rings) {
  const sides = loops.flatMap(loopSides);
  const areasFrom = (drawn) => walkedAreas([...sides, ...drawn]).filter(({ inside }) => pointInLoops(inside, loops));
  const areas = areasFrom(lines.flatMap(pathSides));
  const sorted = (going) => ({ going, staying: areas.filter((area) => !going.includes(area)) });
  if (!rings.length) return sorted(allButBiggest(areas));
  const ringed = ({ inside }) => rings.some((ring) => pointInLoops(inside, [ring]));
  const leftOver = areas.filter((area) => !ringed(area));
  const partsLeft = areasFrom(rings.flatMap(loopSides)).filter((area) => !ringed(area));
  const split = partsLeft.flatMap((part) => allButBiggest(leftOver.filter((area) => smallestAround(area.inside, partsLeft) === part)));
  return sorted([...areas.filter(ringed), ...split]);
}

// The areas inside the rings only.
export function ringAreas(loops, lines, rings) {
  return walkedAreas([...loops.flatMap(loopSides), ...lines.flatMap(pathSides)])
    .filter(({ inside }) => pointInLoops(inside, loops) && rings.some((ring) => pointInLoops(inside, [ring])))
    .map(({ loop }) => loop);
}

// The areas that lines close off by themselves, with no help from the face's
// edge: the inside of a closed line, or of several lines that meet.
export function ringsOf(lines) {
  return walkedAreas(lines.flatMap(pathSides)).map(({ loop }) => loop);
}

function allButBiggest(areas) {
  if (areas.length < 2) return [];
  const biggest = areas.reduce((best, area) => (area.area > best.area ? area : best));
  return areas.filter((area) => area !== biggest);
}

function smallestAround(point, areas) {
  return areas.filter(({ loop }) => pointInLoops(point, [loop])).reduce((best, area) => (!best || area.area < best.area ? area : best), null);
}

// Every area of a drawing: its loop, its size and a spot well inside it. A
// group of lines that sits free inside an area is a hole in it. The size
// counts the area with its holes filled.
function walkedAreas(lines) {
  const drawing = splitDrawing(lines);
  const walks = walkAreas(drawing);
  const areas = walks.filter(({ area }) => area > MIN_AREA).sort((first, second) => first.area - second.area);
  const holesOf = new Map(areas.map((area) => [area, []]));
  for (const hole of walks.filter(({ area }) => area < -MIN_AREA)) {
    const around = areas.find((area) => !area.ids.includes(hole.ids[0]) && pointInLoops(hole.loop[0], [area.loop]));
    if (around) holesOf.get(around).push(hole.loop);
  }
  return areas.map(({ loop, area }, index) => ({ loop, area, inside: spotInside(loop, holesOf.get(areas[index])) }));
}

// The middle of the area's biggest triangle, which sits well clear of its
// lines.
export function spotInside(loop, holes) {
  const points = [loop, ...holes].flat();
  const triangles = triangulateFlat(loop, holes).map((corners) => corners.map((index) => points[index]));
  if (!triangles.length) return loop[0];
  const [a, b, c] = triangles.reduce((best, triangle) => (signedArea(triangle) > signedArea(best) ? triangle : best));
  return new Vector2(...a).add(new Vector2(...b)).add(new Vector2(...c)).divideScalar(3).toArray();
}

// The drawing's points, joined when close, and its lines in pieces that meet
// only at their ends, as pairs of point numbers.
function splitDrawing(lines) {
  const points = [];
  const pointId = (point) => {
    const found = points.findIndex((other) => Math.abs(other[0] - point[0]) < ON_SURFACE_TOLERANCE && flatDistance(other, point) < ON_SURFACE_TOLERANCE);
    if (found >= 0) return found;
    points.push(point);
    return points.length - 1;
  };
  const pieces = new Set();
  lines.forEach(([a, b], index) => {
    const ts = [0, 1, ...lines.flatMap((other, otherIndex) => (otherIndex === index ? [] : crossings(a, b, other[0], other[1])))].sort(byNumber);
    let previous = pointId(a);
    for (const t of ts) {
      const id = pointId(mix(a, b, t));
      if (id !== previous) pieces.add(previous < id ? `${previous},${id}` : `${id},${previous}`);
      previous = id;
    }
  });
  return { points, pieces: [...pieces].map((piece) => piece.split(',').map(Number)) };
}

// Each area walked with its inside on the left, with its signed area. The
// outside of a group of lines walks clockwise and has a negative area.
// `points` are flat, and `pieces` are pairs of point numbers that meet only
// at their ends.
export function walkAreas({ points, pieces }) {
  const neighbors = neighborsByAngle(points, pieces);
  const walked = new Set();
  const areas = [];
  for (const [start, list] of neighbors) {
    for (const first of list) {
      if (walked.has(`${start}>${first}`)) continue;
      const ids = [];
      let [from, to] = [start, first];
      while (!walked.has(`${from}>${to}`)) {
        walked.add(`${from}>${to}`);
        ids.push(from);
        const around = neighbors.get(to);
        const next = around[(around.indexOf(from) - 1 + around.length) % around.length];
        [from, to] = [to, next];
      }
      const loop = ids.map((id) => points[id]);
      areas.push({ ids, loop, area: signedArea(loop) });
    }
  }
  return areas;
}

// For each point the points it has a line to, sorted by angle.
function neighborsByAngle(points, pieces) {
  const neighbors = new Map();
  for (const [first, second] of pieces) {
    neighbors.set(first, [...(neighbors.get(first) ?? []), second]);
    neighbors.set(second, [...(neighbors.get(second) ?? []), first]);
  }
  const angle = (from, to) => Math.atan2(points[to][1] - points[from][1], points[to][0] - points[from][0]);
  for (const [point, list] of neighbors) list.sort((first, second) => angle(point, first) - angle(point, second));
  return neighbors;
}

// Where segment a-b meets segment c-d, as shares along a-b from 0 to 1. The
// ends of c-d that touch a-b count too, which covers lines that overlap.
function crossings(a, b, c, d) {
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

// --- small helpers -------------------------------------------------------------------

export function loopSides(loop) {
  return loop.map((point, index) => [point, loop[(index + 1) % loop.length]]);
}

export function pathSides(path) {
  return path.slice(1).map((point, index) => [path[index], point]);
}

export function distanceToLine(point, path) {
  return Math.min(...pathSides(path).map(([start, end]) => closestOnSegment(point, start, end).distance));
}

// Where on a path the point is nearest: 2.5 is halfway from its point 2 to its
// point 3.
export function placeOnPath(point, path) {
  let nearest = { distance: Infinity, place: 0 };
  pathSides(path).forEach(([start, end], index) => {
    const { distance, t } = closestOnSegment(point, start, end);
    if (distance < nearest.distance) nearest = { distance, place: index + t };
  });
  return nearest.place;
}

// Whether every point of a path lies on another path.
export function follows(path, other, tolerance = ON_SURFACE_TOLERANCE) {
  return path.every((point) => distanceToLine(point, other) <= tolerance);
}

// Whether two paths run along each other, each on the other.
export function samePath(first, second, tolerance = ON_SURFACE_TOLERANCE) {
  return follows(first, second, tolerance) && follows(second, first, tolerance);
}
