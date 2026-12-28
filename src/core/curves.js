// The curve table: one entry per curve type, with the math for a line's path.
// Every function works from the curve and positions, such as the two end
// positions, and never from ids.
import { Vector3 } from 'three';
import { closestOnSegment, mix, planeFrame, sameSpot } from './planar.js';
import { NEAR_ZERO, PARALLEL_SINE, POINT_DECIMALS, STROKE_DECIMALS, roundToDecimals } from './tolerances.js';

// The most points one path can hold. The file reader has the same limit.
// The settings table imports it under this older name.
export const STROKE_POINT_LIMIT = 1024;

// The `segments` a new line gets (see `segmentsForNewLine`). A straight line
// is one piece. A closed line, such as a drawn circle, gets more, so it looks
// round.
const STRAIGHT_SEGMENTS = 1;
export const CLOSED_LINE_SEGMENTS = 32;

export const STRAIGHT_TYPE = 'line';
const PATH_TYPE = 'path';
// The curve of a straight line, and of a line with no curve in the file.
export const STRAIGHT_CURVE = Object.freeze({ type: STRAIGHT_TYPE });
// A closed path needs two points besides its start, or it has no inside.
export const CLOSED_POINT_MINIMUM = 2;
const OPEN_POINT_MINIMUM = 1;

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

// A path is the drawn line: straight pieces through its points. t is the
// fraction of the drawn length, from 0 at a to 1 at b. The file does not
// store t; it comes from the points.
//
// An open path (a is not b) keeps today's frame: each point is
// [along, side], as fractions of the distance from a to b, along b - a and
// along normalize(n × (b - a)). Moving an end stretches the drawing.
//
// A closed path (a is b) has `u`, a direction on its plane. Each point is
// [x, y] in meters from a, along u and along n × u. Moving a moves the loop.
const path = {
  closedAllowed: true,

  pointAt(curve, a, b, t) {
    return pointOnCorners(pathCorners(curve, a, b), t);
  },

  // Points at equal lengths along the drawn path, each with its t, so a hit
  // on the drawn line maps back to the curve.
  sample(curve, a, b, segments) {
    return sampleByLength(pathCorners(curve, a, b), segments);
  },

  // The part from t0 to t1, as a curve between the points at t0 and t1. On
  // an open path t0 < t1. On a closed path t1 may be below t0: the piece
  // then runs through the start. A piece that goes all the way round (t0 is
  // t1, or 0 to 1) is a closed path that starts at the point at t0.
  piece(curve, a, b, from, to) {
    // On a closed path the start sits at both t = 0 and t = 1, so a piece
    // that ends on it ends at 1 and one that starts on it starts at 0.
    const closed = isClosedPath(curve);
    const t0 = closed && from === 1 && to < 1 ? 0 : from;
    const t1 = closed && to === 0 && t0 > 0 ? 1 : to;
    const corners = pathCorners(curve, a, b);
    const start = pointOnCorners(corners, t0);
    const end = pointOnCorners(corners, t1);
    const options = { normal: curve.n, u: curve.u };
    if (!closed) {
      const inside = corners.filter(({ t }) => t > t0 && t < t1).map(({ point }) => point);
      return path.fromWorldPoints(inside, start, end, options);
    }
    const wholeLoop = t0 === t1 || (t0 === 0 && t1 === 1);
    if (wholeLoop) return path.fromWorldPoints(cornersRound(corners, t0), start, start, options);
    if (t0 < t1) return path.fromWorldPoints(between(corners, t0, t1), start, end, options);
    return path.fromWorldPoints([...between(corners, t0, 1), [...a], ...between(corners, 0, t1)], start, end, options);
  },

  // The same path run from b to a. On an open path the side direction flips
  // with the line, so each side offset changes sign. A closed path keeps u
  // and runs its points the other way.
  reversed(curve) {
    if (isClosedPath(curve)) return { type: PATH_TYPE, n: [...curve.n], u: [...curve.u], points: [...curve.points].reverse().map((point) => [...point]) };
    const points = curve.points.map(([along, side]) => [roundPathValue(1 - along), roundPathValue(-side)]).reverse();
    return { type: PATH_TYPE, n: [...curve.n], points };
  },

  closestT(curve, a, b, point) {
    const corners = pathCorners(curve, a, b);
    let best = { t: 0, distance: Infinity };
    for (let index = 1; index < corners.length; index++) {
      const start = corners[index - 1];
      const end = corners[index];
      const hit = closestOnSegment(point, start.point, end.point);
      if (hit.distance < best.distance) best = { t: start.t + hit.t * (end.t - start.t), distance: hit.distance };
    }
    return best.t;
  },

  // A path through world points in the plane with `options.normal`. When a
  // and b are one spot, the path is closed and `options.u`, if given, is its
  // direction on the plane. Points keep their order; it does not simplify.
  // Use strokeFit for pen input. Too few points give a straight line.
  fromWorldPoints(points, a, b, options) {
    const normal = pathNormal(options.normal);
    if (!normal) return straightLine();
    if (sameSpot(a, b)) {
      const u = closedDirection(normal, options.u, points, a);
      const flat = u && toClosedPathPoints(points, normal, u, a);
      if (!flat || flat.length < CLOSED_POINT_MINIMUM) return straightLine();
      return { type: PATH_TYPE, n: normal, u, points: flat };
    }
    const fractions = toPathPoints(points, normal, a, b);
    if (!fractions || !fractions.length) return straightLine();
    return path.round({ type: PATH_TYPE, n: normal, points: fractions });
  },

  // A problem message for the first rule the path breaks, or null. The
  // message starts with the key it is about, so a reader can add the place.
  check(curve, a, b) {
    const normalProblem = checkPathNormal(curve.n);
    if (normalProblem) return normalProblem;
    if (sameSpot(a, b)) return checkClosedPath(curve, a);
    if (isClosedPath(curve)) return 'u: only a closed line has u';
    if (!openFrame(curve.n, a, b)) return 'n: must not be parallel to its line';
    return checkPathPoints(curve.points, OPEN_POINT_MINIMUM);
  },

  // Rounds to the file's decimals: 4 for fractions and directions, and the
  // point decimals for the meters of a closed path. An open path with no
  // points left is a straight line.
  round(curve) {
    if (isClosedPath(curve)) {
      return { type: PATH_TYPE, n: curve.n.map(roundPathValue), u: curve.u.map(roundPathValue), points: curve.points.map((point) => point.map(roundMeters)) };
    }
    const points = curve.points.map((point) => point.map(roundPathValue));
    if (!points.length) return straightLine();
    return { type: PATH_TYPE, n: curve.n.map(roundPathValue), points };
  },
};

export const curves = Object.freeze({ [STRAIGHT_TYPE]: line, [PATH_TYPE]: path });

// Whether a curve is a closed path: one with `u`.
export function isClosedPath(curve) {
  return curve.type === PATH_TYPE && curve.u !== undefined;
}

// Whether a curve can be a closed line that starts and ends at `position`. A
// scene file with a closed line that fails this does not open again, so Draw
// and Cut both ask before they add one.
export function isGoodClosedCurve(curve, position) {
  return curves[curve.type].closedAllowed && isClosedPath(curve) && !curves[curve.type].check(curve, position, position);
}

// Where a line with this curve runs from a to b: segments + 1 positions,
// with the exact ends first and last. A closed curve has a and b the same.
// For a line that is already in a shape, use `linePoints` in
// doc/linePath.js.
export function curvePoints(curve, a, b, segments) {
  return curves[curve.type].sample(curve, a, b, segments).map((sample) => sample.point);
}

// How many pieces (`segments`) a new line with this curve gets. An open drawn
// line gets `strokeSegments`, the setting, which the caller passes in.
export function segmentsForNewLine(curve, strokeSegments) {
  if (curve.type === STRAIGHT_TYPE) return STRAIGHT_SEGMENTS;
  return isClosedPath(curve) ? CLOSED_LINE_SEGMENTS : strokeSegments;
}

// The curve after its line moved to another space by a turn and a uniform
// scale, as Join does when it copies a line into another object. Its
// directions turn and a closed path's meters scale; fractions stay.
// `turn(direction)` turns one direction.
export function curveInSpace(curve, turn, scale) {
  if (curve.type !== PATH_TYPE) return structuredClone(curve);
  const n = pathNormal(turn(curve.n)) ?? [...curve.n];
  if (!isClosedPath(curve)) return { ...structuredClone(curve), n };
  const u = pathNormal(turn(curve.u)) ?? [...curve.u];
  return { type: PATH_TYPE, n, u, points: curve.points.map((point) => point.map((value) => roundMeters(value * scale))) };
}

// World points as open path points [along, side] for the line from a to b,
// or null when the line has no length or the normal runs along it.
export function toPathPoints(points, normal, a, b) {
  const frame = openFrame(normal, a, b);
  if (!frame) return null;
  return points.map((point) => {
    const offset = new Vector3(...point).sub(frame.origin);
    return [offset.dot(frame.chord) / frame.length ** 2, offset.dot(frame.side) / frame.length];
  });
}

// World points as closed path points [x, y] in meters from a, or null when
// u runs along the normal.
export function toClosedPathPoints(points, normal, u, a) {
  const frame = closedFrame(normal, u, a);
  if (!frame) return null;
  return points.map((point) => {
    const offset = new Vector3(...point).sub(frame.origin);
    return [roundMeters(offset.dot(frame.u)), roundMeters(offset.dot(frame.v))];
  });
}

// The normal of a new path as the file stores it: unit length, then
// rounded. Path points are worked out against this rounded normal, so they
// match the path that gets saved. Null when the normal has zero length.
// A closed path's u is rounded the same way.
export function pathNormal(normal) {
  if (!isNumberList(normal, 3)) return null;
  const vector = new Vector3(...normal);
  if (vector.length() < NEAR_ZERO) return null;
  return vector.normalize().toArray().map(roundPathValue);
}

function straightLine() {
  return { type: STRAIGHT_TYPE };
}

// The straight direction, its length and the side direction
// normalize(n × (b − a)) of an open path, or null when they are not defined.
function openFrame(normal, a, b) {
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

// The two unit directions of a closed path's plane: u with its part along
// the normal taken out, and n × u. Null when u runs along the normal.
function closedFrame(normal, u, a) {
  if (!isNumberList(u, 3)) return null;
  const unitNormal = new Vector3(...normal).normalize();
  const direction = new Vector3(...u);
  if (direction.length() < NEAR_ZERO) return null;
  direction.normalize();
  const flat = direction.clone().addScaledVector(unitNormal, -direction.dot(unitNormal));
  if (flat.length() < PARALLEL_SINE) return null;
  flat.normalize();
  return { origin: new Vector3(...a), u: flat, v: new Vector3().crossVectors(unitNormal, flat) };
}

// The u of a new closed path: the one asked for, else the direction to the
// first point, else any direction on the plane. Rounded as the file keeps it.
function closedDirection(normal, wanted, points, a) {
  const choices = [wanted, points.length ? new Vector3(...points[0]).sub(new Vector3(...a)).toArray() : null];
  for (const choice of choices) {
    const u = choice && pathNormal(choice);
    if (u && closedFrame(normal, u, a)) return u;
  }
  const fallback = pathNormal(planeFrame(normal).u);
  return fallback && closedFrame(normal, fallback, a) ? fallback : null;
}

// The ends and every path point in world space, each with its t as the
// fraction of the drawn length. A path whose frame is broken is the
// straight line from a to b.
function pathCorners(curve, a, b) {
  const points = worldPoints(curve, a, b);
  const all = [[...a], ...points, [...b]];
  const lengths = [0];
  for (let index = 1; index < all.length; index++) lengths.push(lengths[index - 1] + lengthBetween(all[index - 1], all[index]));
  const total = lengths[lengths.length - 1];
  return all.map((point, index) => ({ t: total < NEAR_ZERO ? index / (all.length - 1) : lengths[index] / total, point }));
}

function worldPoints(curve, a, b) {
  if (isClosedPath(curve)) {
    const frame = closedFrame(curve.n, curve.u, a);
    if (!frame) return [];
    return curve.points.map(([x, y]) => frame.origin.clone().addScaledVector(frame.u, x).addScaledVector(frame.v, y).toArray());
  }
  const frame = openFrame(curve.n, a, b);
  if (!frame) return [];
  return curve.points.map(([along, side]) => frame.origin.clone().addScaledVector(frame.chord, along).addScaledVector(frame.side, side * frame.length).toArray());
}

// The point at t along corners that carry their t.
function pointOnCorners(corners, t) {
  if (t <= 0) return [...corners[0].point];
  if (t >= 1) return [...corners[corners.length - 1].point];
  for (let index = 1; index < corners.length; index++) {
    const start = corners[index - 1];
    const end = corners[index];
    if (t <= end.t) {
      const span = end.t - start.t;
      return mix(start.point, end.point, span < NEAR_ZERO ? 0 : (t - start.t) / span);
    }
  }
  return [...corners[corners.length - 1].point];
}

// The corner points with t strictly between `from` and `to`.
function between(corners, from, to) {
  return corners.filter(({ t }) => t > from && t < to).map(({ point }) => [...point]);
}

// The corners of a closed loop met when it runs once round from t, without
// the spot at t itself.
function cornersRound(corners, t) {
  if (t <= 0 || t >= 1) return between(corners, 0, 1);
  return [...between(corners, t, 1), [...corners[0].point], ...between(corners, 0, t)];
}

// segments + 1 points spaced evenly by length along a path of corners.
function sampleByLength(corners, segments) {
  const lengths = [0];
  for (let index = 1; index < corners.length; index++) lengths.push(lengths[index - 1] + lengthBetween(corners[index].point, corners[index - 1].point));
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

// The same length as `distance` in planar.js, but its last bit can differ.
// It stays apart because these lengths place every point of a curved line,
// and a new last bit would move the points of lines that are already saved.
function lengthBetween(first, second) {
  return new Vector3(...first).distanceTo(new Vector3(...second));
}

function roundPathValue(value) {
  return roundToDecimals(value, STROKE_DECIMALS);
}

function roundMeters(value) {
  return roundToDecimals(value, POINT_DECIMALS);
}

function checkPathNormal(normal) {
  if (!isNumberList(normal, 3)) return 'n: must be three numbers';
  if (new Vector3(...normal).length() < NEAR_ZERO) return 'n: must not have zero length';
  return null;
}

function checkClosedPath(curve, a) {
  if (curve.u === undefined) return 'u: is missing, and a closed line needs it';
  if (!isNumberList(curve.u, 3)) return 'u: must be three numbers';
  if (!closedFrame(curve.n, curve.u, a)) return 'u: must not be parallel to n';
  return checkPathPoints(curve.points, CLOSED_POINT_MINIMUM);
}

function checkPathPoints(points, minimum) {
  if (!Array.isArray(points) || points.length < minimum) return `points: must be a list with at least ${minimum} point${minimum === 1 ? '' : 's'}`;
  if (points.length > STROKE_POINT_LIMIT) return `points: must hold at most ${STROKE_POINT_LIMIT} points`;
  const badIndex = points.findIndex((point) => !isNumberList(point, 2));
  if (badIndex >= 0) return `points[${badIndex}]: must be two numbers`;
  return null;
}

function isNumberList(value, count) {
  return Array.isArray(value) && value.length === count && value.every(Number.isFinite);
}
