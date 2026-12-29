// The points of true circles and arcs in space. A circle comes from its middle
// and a spot on it, and an arc from its two ends and its top, which is the
// spot halfway along it. Points are plain [x, y, z].
import { Vector3 } from 'three';
import { mix } from './planar.js';
import { ON_SURFACE_TOLERANCE } from './tolerances.js';

const FULL_TURN = 2 * Math.PI;

// A circle in `steps` equal steps, on the plane with this normal through
// `rim`, which is the spot where the circle starts and ends. Returns the
// points between, without `rim` itself, or null when the circle is too small
// to have an inside. A middle that is a little off the plane, as on a bent
// face, drops onto it.
export function circlePoints(middle, rim, normal, steps) {
  const up = new Vector3(...normal).normalize();
  const start = new Vector3(...rim);
  const radius = start.clone().sub(new Vector3(...middle));
  radius.addScaledVector(up, -radius.dot(up));
  if (radius.length() < ON_SURFACE_TOLERANCE) return null;
  const center = start.clone().sub(radius);
  return stepsBetween(steps).map((share) => radius.clone().applyAxisAngle(up, share * FULL_TURN).add(center).toArray());
}

// An arc in `steps` equal steps from `start` to `end`, with its top at the
// height of `top` above the straight line between them. Returns the points
// between the ends, or null when the arc is too flat to tell from that line.
export function arcPoints(start, end, top, steps) {
  const middle = new Vector3(...mix(start, end, 1 / 2));
  const along = new Vector3(...end).sub(middle);
  const half = along.length();
  along.normalize();
  const rise = new Vector3(...top).sub(middle);
  rise.addScaledVector(along, -rise.dot(along));
  const height = rise.length();
  if (height < ON_SURFACE_TOLERANCE) return null;
  rise.normalize();
  const radius = (half * half + height * height) / (2 * height);
  const center = middle.addScaledVector(rise, height - radius);
  // The angle at the center from the top to each end.
  const reach = 2 * Math.atan2(height, half);
  return stepsBetween(steps).map((share) => {
    const angle = (2 * share - 1) * reach;
    return center.clone().addScaledVector(rise, radius * Math.cos(angle)).addScaledVector(along, radius * Math.sin(angle)).toArray();
  });
}

// Where the top of an arc from `start` to `end` can be, on the plane with this
// normal: a line { origin, direction } from the middle between the ends,
// square to the straight line between them. `halfCircleTops` are the two spots
// on it that give a half circle, one on each side.
export function arcTopLine(start, end, normal) {
  const origin = mix(start, end, 1 / 2);
  const chord = new Vector3(...end).sub(new Vector3(...start));
  const direction = new Vector3(...normal).cross(chord).normalize();
  const topAt = (height) => new Vector3(...origin).addScaledVector(direction, height).toArray();
  return { origin, direction: direction.toArray(), halfCircleTops: [topAt(chord.length() / 2), topAt(-chord.length() / 2)] };
}

// The shares of the way at each step, without 0 and 1.
function stepsBetween(steps) {
  return Array.from({ length: steps - 1 }, (_, index) => (index + 1) / steps);
}
