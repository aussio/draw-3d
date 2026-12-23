import { describe, expect, it } from 'vitest';
import { STROKE_POINT_LIMIT, curves, strokeNormal, toStrokePoints } from '../../src/core/curves.js';

// With a at the origin, b on +X and n on +Z, the side direction is +Y. A
// stroke point [t, side] then sits at (2t, 2 side, 0).
const A = [0, 0, 0];
const B = [2, 0, 0];
const NORMAL = [0, 0, 1];
const STROKE = { type: 'stroke', n: NORMAL, points: [[0.25, 0.1], [0.5, -0.05], [0.75, 0.1]] };
const STROKE_CORNERS = [[0, 0, 0], [0.5, 0.2, 0], [1, -0.1, 0], [1.5, 0.2, 0], [2, 0, 0]];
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

describe('curves table', () => {
  it('has exactly the planned entries and functions', () => {
    expect(Object.keys(curves).sort()).toEqual(['line', 'stroke']);
    for (const entry of Object.values(curves)) expect(Object.keys(entry).sort()).toEqual(TABLE_KEYS);
  });

  it('allows no closed lines yet', () => {
    expect(curves.line.closedAllowed).toBe(false);
    expect(curves.stroke.closedAllowed).toBe(false);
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

describe('stroke pointAt and sample', () => {
  const stroke = curves.stroke;

  it('places each stroke point by its t and side', () => {
    STROKE.points.forEach(([t], index) => expectPoint(stroke.pointAt(STROKE, A, B, t), STROKE_CORNERS[index + 1]));
    expectPoint(stroke.pointAt(STROKE, A, B, 0), A);
    expectPoint(stroke.pointAt(STROKE, A, B, 1), B);
    expectPoint(stroke.pointAt(STROKE, A, B, 0.375), [0.75, 0.05, 0]);
  });

  it('moves with its end points', () => {
    expectPoint(stroke.pointAt(STROKE, [0, 0, 0], [0, 4, 0], 0.25), [-0.4, 1, 0]);
  });

  it('samples at equal lengths along the drawn path, with matching t values', () => {
    const segments = 7;
    const samples = stroke.sample(STROKE, A, B, segments);
    expect(samples).toHaveLength(segments + 1);
    expect(samples[0]).toEqual({ t: 0, point: A });
    expect(samples[segments]).toEqual({ t: 1, point: B });
    const total = lengthAlong(STROKE_CORNERS, B);
    samples.forEach((sample, index) => {
      expectPoint(sample.point, stroke.pointAt(STROKE, A, B, sample.t));
      expect(lengthAlong(STROKE_CORNERS, sample.point)).toBeCloseTo((total * index) / segments, 9);
    });
  });

  it('falls back to the straight line when the normal runs along it', () => {
    const along = { ...STROKE, n: [1, 0, 0] };
    expectPoint(stroke.pointAt(along, A, B, 0.25), [0.5, 0, 0]);
  });
});

describe('stroke piece', () => {
  const stroke = curves.stroke;

  it('keeps the drawn path between t0 and t1', () => {
    const start = stroke.pointAt(STROKE, A, B, 0.1);
    const end = stroke.pointAt(STROKE, A, B, 0.9);
    const piece = stroke.piece(STROKE, A, B, 0.1, 0.9);
    expect(piece.points).toHaveLength(3);
    piece.points.forEach(([t], index) => {
      expect(distance(stroke.pointAt(piece, start, end, t), STROKE_CORNERS[index + 1])).toBeLessThan(0.001);
    });
  });

  it('gives two halves that join where the line was split', () => {
    const middle = stroke.pointAt(STROKE, A, B, 0.4);
    const first = stroke.piece(STROKE, A, B, 0, 0.4);
    const second = stroke.piece(STROKE, A, B, 0.4, 1);
    expect(first.points).toHaveLength(1);
    expect(second.points).toHaveLength(2);
    expect(distance(stroke.pointAt(first, A, middle, first.points[0][0]), STROKE_CORNERS[1])).toBeLessThan(0.001);
    expect(distance(stroke.pointAt(second, middle, B, second.points[1][0]), STROKE_CORNERS[3])).toBeLessThan(0.001);
  });

  it('is a straight line when no stroke point falls inside', () => {
    expect(stroke.piece(STROKE, A, B, 0.3, 0.45)).toEqual({ type: 'line' });
  });
});

describe('stroke reversed', () => {
  const stroke = curves.stroke;

  it('runs the same path from b to a', () => {
    const reversed = stroke.reversed(STROKE);
    for (const t of [0.1, 0.25, 0.6, 0.75]) {
      expectPoint(stroke.pointAt(reversed, B, A, 1 - t), stroke.pointAt(STROKE, A, B, t));
    }
  });

  it('gives the original back when reversed twice', () => {
    expect(stroke.reversed(stroke.reversed(STROKE))).toEqual(STROKE);
    expect(stroke.reversed(STROKE).points[0]).toEqual([0.25, -0.1]);
  });
});

describe('stroke closestT', () => {
  const stroke = curves.stroke;

  it('maps a point on the drawn path back to its t', () => {
    for (const t of [0.1, 0.25, 0.6, 0.9]) {
      expect(stroke.closestT(STROKE, A, B, stroke.pointAt(STROKE, A, B, t))).toBeCloseTo(t, 9);
    }
  });

  it('uses the drawn path, not the straight line', () => {
    expect(stroke.closestT(STROKE, A, B, [0.5, 0.5, 0])).toBeCloseTo(0.25, 9);
  });
});

describe('stroke fromWorldPoints', () => {
  const stroke = curves.stroke;

  it('gives the stroke back from its own world points', () => {
    expect(stroke.fromWorldPoints(STROKE_CORNERS.slice(1, -1), A, B, { normal: NORMAL })).toEqual(STROKE);
  });

  it('keeps every point, rounded, and makes t rise', () => {
    const curve = stroke.fromWorldPoints([[1, 0.123456, 0], [0.9, 0.2, 0], [1.2, 0, 0]], A, B, { normal: [0, 0, 2] });
    expect(curve).toEqual({ type: 'stroke', n: [0, 0, 1], points: [[0.5, 0.0617], [0.5001, 0.1], [0.6, 0]] });
  });

  it('gives a straight line when the normal runs along the line or has no length', () => {
    expect(stroke.fromWorldPoints([[1, 1, 0]], A, B, { normal: [1, 0, 0] })).toEqual({ type: 'line' });
    expect(stroke.fromWorldPoints([[1, 1, 0]], A, B, { normal: [0, 0, 0] })).toEqual({ type: 'line' });
    expect(stroke.fromWorldPoints([], A, B, { normal: NORMAL })).toEqual({ type: 'line' });
  });
});

describe('stroke check', () => {
  const stroke = curves.stroke;
  const withPoints = (points) => ({ ...STROKE, points });

  it('accepts a good stroke', () => {
    expect(stroke.check(STROKE, A, B)).toBeNull();
  });

  it('names the broken rule', () => {
    expect(stroke.check({ ...STROKE, n: [0, 0] }, A, B)).toBe('n: must be three numbers');
    expect(stroke.check({ ...STROKE, n: [0, 0, 0] }, A, B)).toBe('n: must not have zero length');
    expect(stroke.check({ ...STROKE, n: [1, 0, 0] }, A, B)).toBe('n: must not be parallel to its line');
    expect(stroke.check(withPoints([]), A, B)).toBe('points: must be a list with at least one point');
    expect(stroke.check(withPoints([[0.5, 'x']]), A, B)).toBe('points[0]: must be two numbers, [t, side]');
    expect(stroke.check(withPoints([[0, 0.1]]), A, B)).toBe('points[0]: t must be above 0');
    expect(stroke.check(withPoints([[0.5, 0.1], [0.5, 0.2]]), A, B)).toBe('points[1]: t must be above 0.5');
    expect(stroke.check(withPoints([[1, 0.1]]), A, B)).toBe('points[0]: t must be below 1');
  });

  it('refuses more points than the limit', () => {
    const points = Array.from({ length: STROKE_POINT_LIMIT + 1 }, (unused, index) => [(index + 1) / (STROKE_POINT_LIMIT + 2), 0]);
    expect(stroke.check(withPoints(points), A, B)).toBe(`points: must hold at most ${STROKE_POINT_LIMIT} points`);
    expect(stroke.check(withPoints(points.slice(1)), A, B)).toBeNull();
  });
});

describe('stroke round', () => {
  const stroke = curves.stroke;

  it('rounds to 4 decimals and gives no -0', () => {
    const rounded = stroke.round({ type: 'stroke', n: [0.000001, -0.00001, 1.00004], points: [[0.123456, -0.00002]] });
    expect(rounded).toEqual({ type: 'stroke', n: [0, 0, 1], points: [[0.1235, 0]] });
    expect(Object.is(rounded.n[1], 0)).toBe(true);
    expect(Object.is(rounded.points[0][1], 0)).toBe(true);
  });

  it('changes nothing on a stroke that is already rounded', () => {
    expect(stroke.round(STROKE)).toEqual(STROKE);
  });

  it('makes t rise strictly inside (0, 1)', () => {
    const rounded = stroke.round({ type: 'stroke', n: NORMAL, points: [[-0.1, 0.1], [0.3, 0.1], [0.2, 0.1], [0.99996, 0.1], [1.2, 0.1]] });
    expect(rounded.points).toEqual([[0.3, 0.1], [0.3001, 0.1]]);
  });

  it('is a straight line when no point is left', () => {
    expect(stroke.round({ type: 'stroke', n: NORMAL, points: [[1.5, 0.1]] })).toEqual({ type: 'line' });
  });
});

describe('stroke helpers', () => {
  it('turns world points into [t, side]', () => {
    expect(toStrokePoints([[0.5, 0.2, 0]], NORMAL, A, B)[0].map((value) => +value.toFixed(9))).toEqual([0.25, 0.1]);
    expect(toStrokePoints([[0.5, 0.2, 0]], NORMAL, A, A)).toBeNull();
  });

  it('makes a stroke normal unit length and rounded', () => {
    expect(strokeNormal([0, 3, 4])).toEqual([0, 0.6, 0.8]);
    expect(strokeNormal([1, 1, 0])).toEqual([0.7071, 0.7071, 0]);
    expect(strokeNormal([0, 0, 0])).toBeNull();
  });
});
