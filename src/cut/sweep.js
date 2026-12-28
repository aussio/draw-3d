// A drawn line pushed straight through the piece. This makes the cutter's
// solids, and marks each wall triangle with the piece of drawn line that the
// wall came from, so faces.js can put the wall back together as one bent
// face. Manifold keeps that mark through every cut.
import { Vector2, Vector3 } from 'three';
import { distance, flatDistance, mix, pointInLoops, segmentCrossings, toFlat } from '../core/planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { byNumber } from '../doc/shape.js';
import { distanceToLine, stretch } from './areas.js';
import { FLAT_WALL_ID, markedSolid } from './solid.js';

// The cutter reaches this many times the piece's size past it on each side,
// plus a margin in meters, so it always passes all the way through.
const CUTTER_REACH_FACTOR = 2;
const CUTTER_MARGIN = 1;

// How far a cutter must reach to pass all the way through a piece whose box
// is this long from corner to corner.
export function cutterReach(pieceSize) {
  return pieceSize * CUTTER_REACH_FACTOR + CUTTER_MARGIN;
}

// The flat loops `cutLoops` on `frame`, pushed along its normal, `reach` both
// ways. `walls` are the curved walls that can lie on its sides, each as
// { id, points, direction } from `wallsOfLine`. The caller deletes the solid.
export function sweptSolid(manifold, { frame, cutLoops, walls }, reach) {
  const section = new manifold.CrossSection(cutLoops);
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

// Where a flat line crosses itself, in points along the line, both times it
// passes each crossing.
function ownCrossings(flat, closed) {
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

// The side of an open line that holds `keep`, as one big loop on the face's
// plane. The line's ends run on straight, in the direction from its start to
// its end. Returns { loop }, or { loop: null } when `keep` sits on the line,
// or { crossed: true } when the line crosses itself and so has no two sides.
export function sideOfLine(flat, keep, reach) {
  const [start, end] = [new Vector2(...flat[0]), new Vector2(...flat[flat.length - 1])];
  const along = end.clone().sub(start);
  if (along.length() < ON_SURFACE_TOLERANCE) return { crossed: true };
  along.setLength(reach);
  const left = new Vector2(-along.y, along.x);
  const path = [start.clone().sub(along).toArray(), ...flat, end.clone().add(along).toArray()];
  if (flat.length > 2 && ownCrossings(path, false).length) return { crossed: true };
  if (distanceToLine(keep, path) < ON_SURFACE_TOLERANCE) return { loop: null };
  const corners = (side) => [end.clone().add(along).add(side).toArray(), start.clone().sub(along).add(side).toArray()];
  const onLeft = [...path, ...corners(left)];
  if (pointInLoops(keep, [onLeft])) return { loop: onLeft };
  return { loop: [...path, ...corners(left.negate())].reverse() };
}
