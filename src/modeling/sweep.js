// Flat loops pushed straight out into a solid. Each wall triangle gets a mark
// for the piece of drawn line that the wall came from, so faces.js can put the
// wall back together as one bent face. Manifold keeps that mark through all of
// its solid math.
import { Vector3 } from 'three';
import { distanceToLine, ownCrossings, stretch } from '../core/paths.js';
import { byNumber, distance, flatDistance, mix, toFlat } from '../core/planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { FLAT_WALL_ID, markedSolid } from './solid.js';

// A push through a piece goes this many times the piece's size past it on each
// side, plus a margin in meters, so it always comes out the other side.
const REACH_FACTOR = 2;
const REACH_MARGIN = 1;

// How far to push loops so that they pass all the way through a piece whose
// box is `size` long from corner to corner.
export function reachThrough(size) {
  return size * REACH_FACTOR + REACH_MARGIN;
}

// The flat `loops` on `frame`, pushed along its normal, `reach` both
// ways. `walls` are the curved walls that can lie on its sides, each as
// { id, points, direction } from `wallsOfLine`. The caller deletes the solid.
export function sweptSolid(manifold, { frame, loops, walls }, reach) {
  const section = new manifold.CrossSection(loops);
  const extruded = manifold.Manifold.extrude(section, 2 * reach);
  const flatWalls = walls.map((wall) => ({ id: wall.id, flat: wall.points.map((point) => toFlat(point, frame)) }));
  const marked = markedSolid(manifold, extruded, (corners) => sideMark(corners, flatWalls));
  try {
    const { u, v, normal, origin } = frame;
    const start = new Vector3(...origin).addScaledVector(new Vector3(...normal), -reach);
    return marked.transform([...u, 0, ...v, 0, ...normal, 0, ...start.toArray(), 1]);
  } finally {
    for (const solid of [section, extruded, marked]) solid.delete();
  }
}

// The wall that one triangle of a pushed-out solid belongs to. A triangle on
// a side covers one side of the loop, whose middle says which line it is on.
// A triangle on an end covers more than one side, and is flat.
function sideMark(corners, flatWalls) {
  const [first, second, third] = corners;
  const other = flatDistance(first, second) > NEAR_ZERO ? second : third;
  const last = other === second ? third : second;
  if (flatDistance(last, first) > NEAR_ZERO && flatDistance(last, other) > NEAR_ZERO) return FLAT_WALL_ID;
  const middle = mix(first.slice(0, 2), other.slice(0, 2), 1 / 2);
  let best = { id: FLAT_WALL_ID, off: ON_SURFACE_TOLERANCE };
  for (const { id, flat } of flatWalls) {
    const off = distanceToLine(middle, flat);
    if (off < best.off) best = { id, off };
  }
  return best.id;
}

// The walls that a line makes when it is pushed through along the frame's
// normal, each as { points, direction }. A line that crosses itself starts a
// new wall at each crossing, and a wall that comes back to its own start
// splits halfway, so a closed line makes two and no wall ever meets itself. A
// straight line makes none: its wall is flat, and flat walls join by their
// plane.
export function wallsOfLine(points, frame) {
  if (points.length < 3) return [];
  const flat = points.map((point) => toFlat(point, frame));
  const last = points.length - 1;
  const ends = [...new Set([0, ...ownCrossings(flat, flatDistance(flat[0], flat[last]) < NEAR_ZERO), last])].sort(byNumber);
  return ends.slice(1).flatMap((end, index) => {
    const start = ends[index];
    const line = stretch(points, start, end);
    if (distance(line[0], line[line.length - 1]) > ON_SURFACE_TOLERANCE) return [{ points: line, direction: frame.normal }];
    const half = Math.round((start + end) / 2);
    return [stretch(points, start, half), stretch(points, half, end)].map((part) => ({ points: part, direction: frame.normal }));
  });
}
