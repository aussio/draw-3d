// The cutter: how far it reaches, and the side of an open cut line that it
// keeps.
import { Vector2 } from 'three';
import { distanceToLine, ownCrossings } from '../core/paths.js';
import { pointInLoops } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE } from '../core/tolerances.js';

// The cutter reaches this many times the piece's size past it on each side,
// plus a margin in meters, so it always passes all the way through.
const CUTTER_REACH_FACTOR = 2;
const CUTTER_MARGIN = 1;

// How far a cutter must reach to pass all the way through a piece whose box
// is this long from corner to corner.
export function cutterReach(pieceSize) {
  return pieceSize * CUTTER_REACH_FACTOR + CUTTER_MARGIN;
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
