// The curve table: one entry per curve type, with the math for a line's path.
// Every function works from the curve and positions, such as the two end
// positions, and never from ids.
import { Vector3 } from 'three';
import { closestOnSegment } from './planar.js';
import { NEAR_ZERO, PARALLEL_SINE, STROKE_DECIMALS, STROKE_ROUND_STEP, roundToDecimals } from './tolerances.js';

// The most points one stroke can hold. The file reader has the same limit.
export const STROKE_POINT_LIMIT = 1024;

const STRAIGHT_TYPE = 'line';
const STROKE_TYPE = 'stroke';
// A stroke's ends sit at t = 0 and t = 1 with no side offset.
const STROKE_START = [0, 0];
const STROKE_END = [1, 0];

const line = {
  closedAllowed: false,

  pointAt(curve, a, b, t) {
    return mix(a, b, t);
  },

  // Equal steps in t are equal steps in length on a straight line. The ends
  // are exact, because a + (b - a) is not always b in floating point, and
  // lines that meet at a point must share it bit for bit.
  sample(curve, a, b, segments) {
    const samples = evenTs(segments).map((t) => ({ t, point: mix(a, b, t) }));
    samples[0] = { t: 0, point: [...a] };
    samples[segments] = { t: 1, point: [...b] };
    return samples;
  },

  piece() {
    return straightLine();
  },

  reversed() {
    return straightLine();
  },

  closestT(curve, a, b, point) {
    return closestOnSegment(point, a, b).t;
  },

  fromWorldPoints() {
    return straightLine();
  },

  check() {
    return null;
  },

  round() {
    return straightLine();
  },
};

const stroke = {
  // Its side offsets are fractions of the distance from a to b, which is 0
  // on a closed line.
  closedAllowed: false,

  pointAt(curve, a, b, t) {
    const axes = strokeAxes(curve.n, a, b);
    if (!axes) return mix(a, b, t);
    return fromStrokeSpace([t, sideAt(curve.points, t)], axes);
  },

  // Points at equal lengths along the drawn path, each with its t, so a hit
  // on the drawn line maps back to the curve.
  sample(curve, a, b, segments) {
    return sampleByLength(strokeCorners(curve, a, b), segments);
  },

  // The part between t0 and t1 (t0 < t1), as a curve between the points at
  // t0 and t1.
  piece(curve, a, b, t0, t1) {
    const start = stroke.pointAt(curve, a, b, t0);
    const end = stroke.pointAt(curve, a, b, t1);
    const inside = curve.points.filter(([t]) => t > t0 && t < t1).map(([t]) => stroke.pointAt(curve, a, b, t));
    return stroke.fromWorldPoints(inside, start, end, { normal: curve.n });
  },

  // The same path run from b to a. The side direction flips with the line,
  // so each side offset changes sign.
  reversed(curve) {
    const points = curve.points.map(([t, side]) => [roundStrokeValue(1 - t), roundStrokeValue(-side)]).reverse();
    return { type: STROKE_TYPE, n: [...curve.n], points };
  },

  closestT(curve, a, b, point) {
    const corners = strokeCorners(curve, a, b);
    let best = { t: 0, distance: Infinity };
    for (let index = 1; index < corners.length; index++) {
      const start = corners[index - 1];
      const end = corners[index];
      const hit = closestOnSegment(point, start.point, end.point);
      if (hit.distance < best.distance) best = { t: start.t + hit.t * (end.t - start.t), distance: hit.distance };
    }
    return best.t;
  },

  // A stroke through world points in the plane with `options.normal`. Points
  // keep their order; it does not simplify. Use strokeFit for pen input.
  fromWorldPoints(points, a, b, options) {
    const normal = strokeNormal(options.normal);
    const strokePoints = normal && toStrokePoints(points, normal, a, b);
    if (!strokePoints) return straightLine();
    return stroke.round({ type: STROKE_TYPE, n: normal, points: strokePoints });
  },

  // A problem message for the first rule the stroke breaks, or null. The
  // message starts with the key it is about, so a reader can add the place.
  check(curve, a, b) {
    return checkStrokeNormal(curve.n, a, b) ?? checkStrokePoints(curve.points);
  },

  // Rounds to the file's 4 decimals and makes t rise strictly inside (0, 1).
  // A stroke with no points left is a straight line.
  round(curve) {
    const points = roundStrokePoints(curve.points);
    if (!points.length) return straightLine();
    return { type: STROKE_TYPE, n: curve.n.map(roundStrokeValue), points };
  },
};

export const curves = Object.freeze({ [STRAIGHT_TYPE]: line, [STROKE_TYPE]: stroke });

// World points as stroke points [t, side] for the line from a to b, or null
// when the line has no length or the normal runs along it.
export function toStrokePoints(points, normal, a, b) {
  const axes = strokeAxes(normal, a, b);
  if (!axes) return null;
  return points.map((point) => {
    const offset = new Vector3(...point).sub(axes.origin);
    return [offset.dot(axes.chord) / axes.length ** 2, offset.dot(axes.side) / axes.length];
  });
}

// The normal of a new stroke as the file stores it: unit length, then
// rounded. Stroke points are worked out against this rounded normal, so they
// match the stroke that gets saved. Null when the normal has zero length.
export function strokeNormal(normal) {
  const vector = new Vector3(...normal);
  if (vector.length() < NEAR_ZERO) return null;
  return vector.normalize().toArray().map(roundStrokeValue);
}

function straightLine() {
  return { type: STRAIGHT_TYPE };
}

// The straight direction, its length and the side direction
// normalize(n × (b − a)) of a stroke, or null when they are not defined.
function strokeAxes(normal, a, b) {
  const origin = new Vector3(...a);
  const chord = new Vector3(...b).sub(origin);
  const length = chord.length();
  const unitNormal = new Vector3(...normal);
  if (length < NEAR_ZERO || unitNormal.length() < NEAR_ZERO) return null;
  unitNormal.normalize();
  const side = new Vector3().crossVectors(unitNormal, chord).divideScalar(length);
  if (side.length() < PARALLEL_SINE) return null;
  return { origin, chord, length, side: side.normalize() };
}

function fromStrokeSpace([t, side], axes) {
  return axes.origin.clone().addScaledVector(axes.chord, t).addScaledVector(axes.side, side * axes.length).toArray();
}

// The side offset at t, read along the straight pieces between the stroke's
// points and its two ends.
function sideAt(points, t) {
  const knots = [STROKE_START, ...points, STROKE_END];
  for (let index = 1; index < knots.length; index++) {
    const [startT, startSide] = knots[index - 1];
    const [endT, endSide] = knots[index];
    if (t >= startT && t <= endT) return startSide + ((t - startT) / (endT - startT)) * (endSide - startSide);
  }
  return 0;
}

// The ends and every stroke point in world space, each with its t.
function strokeCorners(curve, a, b) {
  const axes = strokeAxes(curve.n, a, b);
  const inside = axes ? curve.points.map((strokePoint) => ({ t: strokePoint[0], point: fromStrokeSpace(strokePoint, axes) })) : [];
  return [{ t: 0, point: [...a] }, ...inside, { t: 1, point: [...b] }];
}

// segments + 1 points spaced evenly by length along a path of corners.
function sampleByLength(corners, segments) {
  const lengths = [0];
  for (let index = 1; index < corners.length; index++) {
    lengths.push(lengths[index - 1] + new Vector3(...corners[index].point).distanceTo(new Vector3(...corners[index - 1].point)));
  }
  const total = lengths[lengths.length - 1];
  if (total < NEAR_ZERO) return evenTs(segments).map((t) => ({ t, point: [...corners[0].point] }));
  const samples = [];
  let piece = 1;
  for (let step = 0; step <= segments; step++) {
    const target = (total * step) / segments;
    while (piece < corners.length - 1 && lengths[piece] < target) piece++;
    const span = lengths[piece] - lengths[piece - 1];
    const fraction = span < NEAR_ZERO ? 0 : Math.min(1, Math.max(0, (target - lengths[piece - 1]) / span));
    const start = corners[piece - 1];
    const end = corners[piece];
    samples.push({ t: start.t + fraction * (end.t - start.t), point: mix(start.point, end.point, fraction) });
  }
  // The ends are exact, so lines that meet at a point share it bit for bit.
  samples[0] = { t: 0, point: [...corners[0].point] };
  samples[segments] = { t: 1, point: [...corners[corners.length - 1].point] };
  return samples;
}

function evenTs(segments) {
  return Array.from({ length: segments + 1 }, (unused, step) => step / segments);
}

function mix(start, end, fraction) {
  return new Vector3(...start).lerp(new Vector3(...end), fraction).toArray();
}

function roundStrokeValue(value) {
  return roundToDecimals(value, STROKE_DECIMALS);
}

// Rounds each point, then moves any t that does not rise to just above the
// t before it. Points that end up outside (0, 1) are dropped.
function roundStrokePoints(points) {
  const result = [];
  let previousT = 0;
  for (const [t, side] of points) {
    const roundedT = roundStrokeValue(t);
    if (roundedT <= 0) continue;
    const risingT = Math.max(roundedT, roundStrokeValue(previousT + STROKE_ROUND_STEP));
    if (risingT >= 1) break;
    result.push([risingT, roundStrokeValue(side)]);
    previousT = risingT;
  }
  return result;
}

function checkStrokeNormal(normal, a, b) {
  if (!isNumberList(normal, 3)) return 'n: must be three numbers';
  if (new Vector3(...normal).length() < NEAR_ZERO) return 'n: must not have zero length';
  if (!strokeAxes(normal, a, b)) return 'n: must not be parallel to its line';
  return null;
}

function checkStrokePoints(points) {
  if (!Array.isArray(points) || !points.length) return 'points: must be a list with at least one point';
  if (points.length > STROKE_POINT_LIMIT) return `points: must hold at most ${STROKE_POINT_LIMIT} points`;
  let previousT = 0;
  for (let index = 0; index < points.length; index++) {
    if (!isNumberList(points[index], 2)) return `points[${index}]: must be two numbers, [t, side]`;
    const [t] = points[index];
    if (t <= previousT) return `points[${index}]: t must be above ${previousT}`;
    if (t >= 1) return `points[${index}]: t must be below 1`;
    previousT = t;
  }
  return null;
}

function isNumberList(value, count) {
  return Array.isArray(value) && value.length === count && value.every(Number.isFinite);
}
