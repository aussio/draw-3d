import { describe, expect, it } from 'vitest';
import {
  CLOSED_LINE_SEGMENTS,
  STRAIGHT_CURVE,
  STROKE_POINT_LIMIT,
  curveInSpace,
  curvePoints,
  curves,
  isClosedPath,
  isGoodClosedCurve,
  pathNormal,
  segmentsForNewLine,
  toClosedPathPoints,
  toPathPoints,
} from '../../src/core/curves.js';

// With a at the origin, b on +X and n on +Z, the side direction is +Y. An
// open path point [along, side] then sits at (2 along, 2 side, 0).
const A = [0, 0, 0];
const B = [2, 0, 0];
const NORMAL = [0, 0, 1];
const PATH = { type: 'path', n: NORMAL, points: [[0.25, 0.1], [0.5, -0.05], [0.75, 0.1]] };
const PATH_CORNERS = [[0, 0, 0], [0.5, 0.2, 0], [1, -0.1, 0], [1.5, 0.2, 0], [2, 0, 0]];
// A closed unit square from the origin: along u (+X), then along n × u (+Y).
// Each side is a quarter of the drawn length.
const SQUARE = { type: 'path', n: NORMAL, u: [1, 0, 0], points: [[1, 0], [1, 1], [0, 1]] };
const SQUARE_CORNERS = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 0]];
const TABLE_KEYS = ['check', 'closedAllowed', 'closestT', 'fromWorldPoints', 'piece', 'pointAt', 'reversed', 'round', 'sample'];

function expectPoint(actual, expected) {
  expect(actual).toHaveLength(3);
  expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 9));
}

function distance(first, second) {
  return Math.hypot(...first.map((value, index) => value - second[index]));
}

// The length along a path of corners up to a point that lies on it.
function lengthAlong(corners, point) {
  let total = 0;
  for (let index = 1; index < corners.length; index++) {
    const start = corners[index - 1];
    const end = corners[index];
    const piece = distance(start, end);
    if (Math.abs(distance(start, point) + distance(point, end) - piece) < 1e-9) return total + distance(start, point);
    total += piece;
  }
  throw new Error('point is not on the path');
}

function totalLength(corners) {
  return corners.slice(1).reduce((sum, corner, index) => sum + distance(corners[index], corner), 0);
}

// The t of each corner: its fraction of the drawn length.
function cornerTs(corners) {
  const total = totalLength(corners);
  return corners.map((corner, index) => totalLength(corners.slice(0, index + 1)) / total);
}

// How far a point is from a curve's drawn path.
function gapTo(curve, a, b, point) {
  const entry = curves[curve.type];
  return distance(entry.pointAt(curve, a, b, entry.closestT(curve, a, b, point)), point);
}

describe('curves table', () => {
  it('has exactly the planned entries and functions', () => {
    expect(Object.keys(curves).sort()).toEqual(['line', 'path']);
    for (const entry of Object.values(curves)) expect(Object.keys(entry).sort()).toEqual(TABLE_KEYS);
  });

  it('allows closed paths and no closed straight lines', () => {
    expect(curves.line.closedAllowed).toBe(false);
    expect(curves.path.closedAllowed).toBe(true);
  });

  it('gives a closed line 32 pieces', () => {
    expect(CLOSED_LINE_SEGMENTS).toBe(32);
  });

  it('knows a closed path by its u', () => {
    expect(isClosedPath(SQUARE)).toBe(true);
    expect(isClosedPath(PATH)).toBe(false);
    expect(isClosedPath({ type: 'line' })).toBe(false);
  });

  it('takes only a good closed path as a closed line', () => {
    expect(isGoodClosedCurve(SQUARE, A)).toBe(true);
    expect(isGoodClosedCurve(PATH, A)).toBe(false);
    expect(isGoodClosedCurve({ type: 'line' }, A)).toBe(false);
    expect(isGoodClosedCurve({ ...SQUARE, points: SQUARE.points.slice(0, 1) }, A)).toBe(false);
  });
});

describe('line', () => {
  const line = curves.line;
  const curve = { type: 'line' };

  it('finds points along the straight line', () => {
    expectPoint(line.pointAt(curve, A, B, 0.25), [0.5, 0, 0]);
  });

  it('samples evenly with t values', () => {
    const samples = line.sample(curve, A, B, 4);
    expect(samples.map((sample) => sample.t)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    samples.forEach((sample) => expectPoint(sample.point, line.pointAt(curve, A, B, sample.t)));
  });

  it('ends its samples exactly on both points', () => {
    // 0.2 + (0.9 - 0.2) is 0.8999999999999999 in floating point.
    const start = [0.2, 0.2, 0.2];
    const end = [0.9, 0.9, 0.9];
    const samples = line.sample(curve, start, end, 3);
    expect(samples[0].point).toEqual(start);
    expect(samples[3].point).toEqual(end);
  });

  it('finds the closest t', () => {
    expect(line.closestT(curve, A, B, [1.5, 3, 0])).toBeCloseTo(0.75);
  });

  it('stays straight through piece, reversed, fromWorldPoints and round', () => {
    expect(line.piece(curve, A, B, 0.2, 0.6)).toEqual(curve);
    expect(line.reversed(curve)).toEqual(curve);
    expect(line.fromWorldPoints([[1, 1, 0]], A, B, { normal: NORMAL })).toEqual(curve);
    expect(line.round(curve)).toEqual(curve);
    expect(line.check(curve, A, B)).toBeNull();
  });
});

describe('open path pointAt and sample', () => {
  const path = curves.path;
  const ts = cornerTs(PATH_CORNERS);

  it('places each point at its share of the drawn length', () => {
    PATH_CORNERS.forEach((corner, index) => expectPoint(path.pointAt(PATH, A, B, ts[index]), corner));
    expectPoint(path.pointAt(PATH, A, B, (ts[0] + ts[1]) / 2), [0.25, 0.1, 0]);
  });

  it('moves with its end points', () => {
    expectPoint(path.pointAt(PATH, [0, 0, 0], [0, 4, 0], ts[1]), [-0.4, 1, 0]);
  });

  it('samples at equal lengths along the drawn path, with matching t values', () => {
    const segments = 7;
    const samples = path.sample(PATH, A, B, segments);
    expect(samples).toHaveLength(segments + 1);
    expect(samples[0]).toEqual({ t: 0, point: A });
    expect(samples[segments]).toEqual({ t: 1, point: B });
    const total = totalLength(PATH_CORNERS);
    samples.forEach((sample, index) => {
      expect(sample.t).toBeCloseTo(index / segments, 9);
      expectPoint(sample.point, path.pointAt(PATH, A, B, sample.t));
      expect(lengthAlong(PATH_CORNERS, sample.point)).toBeCloseTo((total * index) / segments, 9);
    });
  });

  it('falls back to the straight line when the normal runs along it', () => {
    const along = { ...PATH, n: [1, 0, 0] };
    expectPoint(path.pointAt(along, A, B, 0.25), [0.5, 0, 0]);
  });
});

describe('open path that goes backward or crosses itself', () => {
  const path = curves.path;
  // A rainbow: up from a, over, and down to b, with points before a and
  // past b along the line.
  const RAINBOW = { type: 'path', n: NORMAL, points: [[-0.25, 0.5], [0.5, 1], [1.25, 0.5]] };
  const RAINBOW_CORNERS = [A, [-0.5, 1, 0], [1, 2, 0], [2.5, 1, 0], B];
  // A figure 8 from a to b. Its first and third pieces cross at (0.9, 0.6).
  const EIGHT = { type: 'path', n: NORMAL, points: [[0.75, 0.5], [0.75, 0], [0.25, 0.5], [0.25, 0]] };
  const EIGHT_CORNERS = [A, [1.5, 1, 0], [1.5, 0, 0], [0.5, 1, 0], [0.5, 0, 0], B];

  it('accepts points outside the line and running back toward a', () => {
    expect(path.check(RAINBOW, A, B)).toBeNull();
    expect(path.check(EIGHT, A, B)).toBeNull();
  });

  it('places each point at its share of the drawn length', () => {
    for (const [curve, corners] of [[RAINBOW, RAINBOW_CORNERS], [EIGHT, EIGHT_CORNERS]]) {
      const ts = cornerTs(corners);
      corners.forEach((corner, index) => expectPoint(path.pointAt(curve, A, B, ts[index]), corner));
    }
  });

  it('keeps its corners through fromWorldPoints, in the order drawn', () => {
    expect(path.fromWorldPoints(RAINBOW_CORNERS.slice(1, -1), A, B, { normal: NORMAL })).toEqual(RAINBOW);
    expect(path.fromWorldPoints(EIGHT_CORNERS.slice(1, -1), A, B, { normal: NORMAL })).toEqual(EIGHT);
  });

  it('maps the crossing to one of the two times the path passes it', () => {
    const ts = cornerTs(EIGHT_CORNERS);
    const t = path.closestT(EIGHT, A, B, [0.9, 0.6, 0]);
    expectPoint(path.pointAt(EIGHT, A, B, t), [0.9, 0.6, 0]);
    const first = t > ts[0] && t < ts[1];
    const second = t > ts[2] && t < ts[3];
    expect(first || second).toBe(true);
  });

  it('cuts into pieces that keep the backward part', () => {
    const ts = cornerTs(EIGHT_CORNERS);
    const middle = (ts[2] + ts[3]) / 2;
    const first = path.piece(EIGHT, A, B, 0, middle);
    const end = path.pointAt(EIGHT, A, B, middle);
    expectPoint(end, [1, 0.5, 0]);
    expect(first.points).toHaveLength(2);
    for (const corner of EIGHT_CORNERS.slice(1, 3)) expect(gapTo(first, A, end, corner)).toBeLessThan(0.001);
  });

  it('runs the same way back when reversed', () => {
    const reversed = path.reversed(RAINBOW);
    for (const t of [0.1, 0.3, 0.6, 0.9]) expectPoint(path.pointAt(reversed, B, A, 1 - t), path.pointAt(RAINBOW, A, B, t));
  });
});

describe('open path piece', () => {
  const path = curves.path;
  const ts = cornerTs(PATH_CORNERS);

  it('keeps the drawn path between t0 and t1', () => {
    const start = path.pointAt(PATH, A, B, 0.1);
    const end = path.pointAt(PATH, A, B, 0.9);
    const piece = path.piece(PATH, A, B, 0.1, 0.9);
    expect(piece.points).toHaveLength(3);
    for (const corner of PATH_CORNERS.slice(1, -1)) expect(gapTo(piece, start, end, corner)).toBeLessThan(0.001);
  });

  it('gives two halves that join where the line was split', () => {
    const split = (ts[1] + ts[2]) / 2;
    const middle = path.pointAt(PATH, A, B, split);
    const first = path.piece(PATH, A, B, 0, split);
    const second = path.piece(PATH, A, B, split, 1);
    expect(first.points).toHaveLength(1);
    expect(second.points).toHaveLength(2);
    expect(gapTo(first, A, middle, PATH_CORNERS[1])).toBeLessThan(0.001);
    expect(gapTo(second, middle, B, PATH_CORNERS[3])).toBeLessThan(0.001);
  });

  it('is a straight line when no path point falls inside', () => {
    expect(path.piece(PATH, A, B, ts[1] + 0.01, ts[2] - 0.01)).toEqual({ type: 'line' });
  });
});

describe('open path reversed', () => {
  const path = curves.path;

  it('runs the same path from b to a', () => {
    const reversed = path.reversed(PATH);
    for (const t of [0.1, 0.25, 0.6, 0.75]) {
      expectPoint(path.pointAt(reversed, B, A, 1 - t), path.pointAt(PATH, A, B, t));
    }
  });

  it('gives the original back when reversed twice', () => {
    expect(path.reversed(path.reversed(PATH))).toEqual(PATH);
    expect(path.reversed(PATH).points[0]).toEqual([0.25, -0.1]);
  });
});

describe('open path closestT', () => {
  const path = curves.path;

  it('maps a point on the drawn path back to its t', () => {
    for (const t of [0.1, 0.25, 0.6, 0.9]) {
      expect(path.closestT(PATH, A, B, path.pointAt(PATH, A, B, t))).toBeCloseTo(t, 9);
    }
  });

  it('uses the drawn path, not the straight line', () => {
    expect(path.closestT(PATH, A, B, [0.5, 0.5, 0])).toBeCloseTo(cornerTs(PATH_CORNERS)[1], 9);
  });
});

describe('open path fromWorldPoints', () => {
  const path = curves.path;

  it('gives the path back from its own world points', () => {
    expect(path.fromWorldPoints(PATH_CORNERS.slice(1, -1), A, B, { normal: NORMAL })).toEqual(PATH);
  });

  it('keeps every point, rounded, in the order given', () => {
    const curve = path.fromWorldPoints([[1, 0.123456, 0], [0.9, 0.2, 0], [1.2, 0, 0]], A, B, { normal: [0, 0, 2] });
    expect(curve).toEqual({ type: 'path', n: [0, 0, 1], points: [[0.5, 0.0617], [0.45, 0.1], [0.6, 0]] });
  });

  it('gives a straight line when the normal runs along the line or has no length', () => {
    expect(path.fromWorldPoints([[1, 1, 0]], A, B, { normal: [1, 0, 0] })).toEqual({ type: 'line' });
    expect(path.fromWorldPoints([[1, 1, 0]], A, B, { normal: [0, 0, 0] })).toEqual({ type: 'line' });
    expect(path.fromWorldPoints([], A, B, { normal: NORMAL })).toEqual({ type: 'line' });
  });
});

describe('path check', () => {
  const path = curves.path;
  const withPoints = (points) => ({ ...PATH, points });

  it('accepts a good open path and a good closed path', () => {
    expect(path.check(PATH, A, B)).toBeNull();
    expect(path.check(SQUARE, A, A)).toBeNull();
  });

  it('names the broken rule', () => {
    expect(path.check({ ...PATH, n: [0, 0] }, A, B)).toBe('n: must be three numbers');
    expect(path.check({ ...PATH, n: [0, 0, 0] }, A, B)).toBe('n: must not have zero length');
    expect(path.check({ ...PATH, n: [1, 0, 0] }, A, B)).toBe('n: must not be parallel to its line');
    expect(path.check(withPoints([]), A, B)).toBe('points: must be a list with at least 1 point');
    expect(path.check(withPoints([[0.5, 'x']]), A, B)).toBe('points[0]: must be two numbers');
    expect(path.check({ ...PATH, u: [1, 0, 0] }, A, B)).toBe('u: only a closed line has u');
  });

  it('names the broken rule of a closed path', () => {
    expect(path.check(PATH, A, A)).toBe('u: is missing, and a closed line needs it');
    expect(path.check({ ...SQUARE, u: [1, 0] }, A, A)).toBe('u: must be three numbers');
    expect(path.check({ ...SQUARE, u: [0, 0, 2] }, A, A)).toBe('u: must not be parallel to n');
    expect(path.check({ ...SQUARE, points: [[1, 0]] }, A, A)).toBe('points: must be a list with at least 2 points');
  });

  it('refuses more points than the limit', () => {
    const points = Array.from({ length: STROKE_POINT_LIMIT + 1 }, (unused, index) => [(index + 1) / (STROKE_POINT_LIMIT + 2), 0]);
    expect(path.check(withPoints(points), A, B)).toBe(`points: must hold at most ${STROKE_POINT_LIMIT} points`);
    expect(path.check(withPoints(points.slice(1)), A, B)).toBeNull();
  });
});

describe('path round', () => {
  const path = curves.path;

  it('rounds to 4 decimals and gives no -0', () => {
    const rounded = path.round({ type: 'path', n: [0.000001, -0.00001, 1.00004], points: [[0.123456, -0.00002]] });
    expect(rounded).toEqual({ type: 'path', n: [0, 0, 1], points: [[0.1235, 0]] });
    expect(Object.is(rounded.n[1], 0)).toBe(true);
    expect(Object.is(rounded.points[0][1], 0)).toBe(true);
  });

  it('changes nothing on a path that is already rounded', () => {
    expect(path.round(PATH)).toEqual(PATH);
    expect(path.round(SQUARE)).toEqual(SQUARE);
  });

  it('keeps points before a, past b and running back', () => {
    const rounded = path.round({ type: 'path', n: NORMAL, points: [[-0.1, 0.1], [0.3, 0.1], [0.2, 0.1], [1.2, 0.1]] });
    expect(rounded.points).toEqual([[-0.1, 0.1], [0.3, 0.1], [0.2, 0.1], [1.2, 0.1]]);
  });

  it('keeps a closed path in meters to the point decimals', () => {
    const rounded = path.round({ ...SQUARE, points: [[1.23456789, 0], [1, 1], [0, 1]] });
    expect(rounded.points[0]).toEqual([1.234568, 0]);
  });

  it('is a straight line when no point is left', () => {
    expect(path.round({ type: 'path', n: NORMAL, points: [] })).toEqual({ type: 'line' });
  });
});

describe('closed path', () => {
  const path = curves.path;

  it('runs from a round its points and back to a', () => {
    SQUARE_CORNERS.forEach((corner, index) => expectPoint(path.pointAt(SQUARE, A, A, index / 4), corner));
    expectPoint(path.pointAt(SQUARE, A, A, 0.375), [1, 0.5, 0]);
  });

  it('moves with its point and keeps its size', () => {
    const start = [5, 5, 5];
    expectPoint(path.pointAt(SQUARE, start, start, 0.25), [6, 5, 5]);
    expectPoint(path.pointAt(SQUARE, start, start, 0.5), [6, 6, 5]);
  });

  it('samples at equal lengths, starting and ending on a', () => {
    const samples = path.sample(SQUARE, A, A, 8);
    expect(samples).toHaveLength(9);
    expect(samples[0].point).toEqual(A);
    expect(samples[8].point).toEqual(A);
    samples.forEach((sample, index) => expect(sample.t).toBeCloseTo(index / 8, 9));
    expectPoint(samples[3].point, [1, 0.5, 0]);
  });

  it('maps a point on the loop back to its t', () => {
    for (const t of [0.1, 0.3, 0.6, 0.9]) expect(path.closestT(SQUARE, A, A, path.pointAt(SQUARE, A, A, t))).toBeCloseTo(t, 9);
  });

  it('gives an open piece between two places on the loop', () => {
    const start = [1, 0, 0];
    const end = [0, 1, 0];
    const piece = path.piece(SQUARE, A, A, 0.25, 0.75);
    expect(isClosedPath(piece)).toBe(false);
    expect(piece.points).toHaveLength(1);
    expectPoint(path.pointAt(piece, start, end, 0.5), [1, 1, 0]);
  });

  it('runs a piece through its start when t1 is below t0', () => {
    const start = [0, 1, 0];
    const end = [1, 0, 0];
    const piece = path.piece(SQUARE, A, A, 0.75, 0.25);
    expect(piece.points).toHaveLength(1);
    expectPoint(path.pointAt(piece, start, end, 0.5), [0, 0, 0]);
  });

  it('gives the whole loop from any start when t0 is t1', () => {
    const start = [1, 1, 0];
    const whole = path.piece(SQUARE, A, A, 0.5, 0.5);
    expect(isClosedPath(whole)).toBe(true);
    expect(whole.points).toHaveLength(3);
    expectPoint(path.pointAt(whole, start, start, 0.25), [0, 1, 0]);
    expectPoint(path.pointAt(whole, start, start, 0.5), [0, 0, 0]);
    expect(path.piece(SQUARE, A, A, 0, 1)).toEqual(SQUARE);
  });

  it('does not repeat the start when a piece ends or starts on it', () => {
    const toStart = path.piece(SQUARE, A, A, 0.5, 0);
    expect(toStart.points).toHaveLength(1);
    expectPoint(path.pointAt(toStart, [1, 1, 0], A, 0.5), [0, 1, 0]);
    const fromStart = path.piece(SQUARE, A, A, 1, 0.5);
    expect(fromStart.points).toHaveLength(1);
    expectPoint(path.pointAt(fromStart, A, [1, 1, 0], 0.5), [1, 0, 0]);
  });

  it('runs the other way when reversed and keeps u', () => {
    const reversed = path.reversed(SQUARE);
    expect(reversed.u).toEqual(SQUARE.u);
    for (const t of [0.1, 0.3, 0.6, 0.9]) expectPoint(path.pointAt(reversed, A, A, 1 - t), path.pointAt(SQUARE, A, A, t));
    expect(path.reversed(reversed)).toEqual(SQUARE);
  });

  it('comes from world points when a and b are one spot', () => {
    const curve = path.fromWorldPoints(SQUARE_CORNERS.slice(1, -1), A, A, { normal: [0, 0, 3] });
    expect(curve).toEqual(SQUARE);
    const turned = path.fromWorldPoints(SQUARE_CORNERS.slice(1, -1), A, A, { normal: NORMAL, u: [0, 1, 0] });
    expect(turned.u).toEqual([0, 1, 0]);
    expect(turned.points).toEqual([[0, -1], [1, -1], [1, 0]]);
  });

  it('is a straight line from too few points', () => {
    expect(path.fromWorldPoints([[1, 0, 0]], A, A, { normal: NORMAL })).toEqual({ type: 'line' });
  });
});

describe('curveInSpace', () => {
  // A quarter turn about +Z: +X goes to +Y.
  const quarterTurn = ([x, y, z]) => [-y, x, z];

  it('turns a closed path and scales its meters', () => {
    const moved = curveInSpace(SQUARE, quarterTurn, 2);
    expect(moved).toEqual({ type: 'path', n: [0, 0, 1], u: [0, 1, 0], points: [[2, 0], [2, 2], [0, 2]] });
  });

  it('turns an open path and keeps its fractions', () => {
    const moved = curveInSpace({ ...PATH, n: [1, 0, 0] }, quarterTurn, 2);
    expect(moved).toEqual({ ...PATH, n: [0, 1, 0] });
  });

  it('copies a straight line as it is', () => {
    expect(curveInSpace({ type: 'line' }, quarterTurn, 2)).toEqual({ type: 'line' });
  });
});

describe('path helpers', () => {
  it('turns world points into open path points [along, side]', () => {
    expect(toPathPoints([[0.5, 0.2, 0]], NORMAL, A, B)[0].map((value) => +value.toFixed(9))).toEqual([0.25, 0.1]);
    expect(toPathPoints([[0.5, 0.2, 0]], NORMAL, A, A)).toBeNull();
  });

  it('turns world points into closed path points in meters', () => {
    expect(toClosedPathPoints([[1, 2, 0]], NORMAL, [0, 1, 0], [1, 1, 0])).toEqual([[1, 0]]);
    expect(toClosedPathPoints([[1, 2, 0]], NORMAL, [0, 0, 1], A)).toBeNull();
  });

  it('makes a path direction unit length and rounded', () => {
    expect(pathNormal([0, 3, 4])).toEqual([0, 0.6, 0.8]);
    expect(pathNormal([1, 1, 0])).toEqual([0.7071, 0.7071, 0]);
    expect(pathNormal([0, 0, 0])).toBeNull();
  });
});

describe('curvePoints', () => {
  it('gives only the two ends for a straight line of one piece', () => {
    expect(curvePoints(STRAIGHT_CURVE, A, B, 1)).toEqual([A, B]);
  });

  it('follows an open path and keeps its ends exact', () => {
    const points = curvePoints(PATH, A, B, 16);
    expect(points).toEqual(curves.path.sample(PATH, A, B, 16).map((sample) => sample.point));
    expect(points).toHaveLength(17);
    expect([points[0], points[16]]).toEqual([A, B]);
  });

  it('runs a closed path round from its start back to its start', () => {
    curvePoints(SQUARE, A, A, 4).forEach((point, index) => expectPoint(point, SQUARE_CORNERS[index]));
  });
});

describe('segmentsForNewLine', () => {
  const STROKE_SEGMENTS = 16;

  it('gives a straight line one piece', () => {
    expect(segmentsForNewLine(STRAIGHT_CURVE, STROKE_SEGMENTS)).toBe(1);
  });

  it('gives an open drawn line the number from the setting', () => {
    expect(segmentsForNewLine(PATH, STROKE_SEGMENTS)).toBe(STROKE_SEGMENTS);
  });

  it('gives a closed line its own number', () => {
    expect(segmentsForNewLine(SQUARE, STROKE_SEGMENTS)).toBe(CLOSED_LINE_SEGMENTS);
  });
});
