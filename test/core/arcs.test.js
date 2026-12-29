// True circles and arcs as points: every point is the same distance from the
// middle, the steps are equal, and shapes with no size give null.
import { describe, expect, it } from 'vitest';
import { arcPoints, arcTopLine, circlePoints } from '../../src/core/arcs.js';
import { distance, mix } from '../../src/core/planar.js';

const DIGITS = 9;
const UP = [0, 1, 0];
// A plane that is square to no axis, and two directions on it.
const SLANTED = { normal: [1, 1, 1], along: [1, -1, 0], across: [1, 1, -2] };
const STEPS = 32;
const START = [1, 0, 2];
const END = [3, 0, 2];
const HALF = 1;

const from = (origin, direction, length) => origin.map((value, axis) => value + (direction[axis] * length) / Math.hypot(...direction));

function expectEvenSteps(points) {
  const first = distance(points[0], points[1]);
  points.slice(1).forEach((point, index) => expect(distance(points[index], point)).toBeCloseTo(first, DIGITS));
}

describe('circlePoints', () => {
  it('gives even steps at one radius, on a slanted plane', () => {
    const middle = [1, 2, 3];
    const rim = from(middle, SLANTED.along, 0.7);
    const points = circlePoints(middle, rim, SLANTED.normal, STEPS);
    expect(points).toHaveLength(STEPS - 1);
    for (const point of points) {
      expect(distance(point, middle)).toBeCloseTo(0.7, DIGITS);
      expect(point[0] + point[1] + point[2]).toBeCloseTo(6, DIGITS);
    }
    expectEvenSteps([rim, ...points, rim]);
  });

  it('stays on the plane of the rim when the middle is a little off it', () => {
    const points = circlePoints([0, 0.0005, 0], [1, 0, 0], UP, STEPS);
    for (const point of points) expect(point[1]).toBeCloseTo(0, DIGITS);
  });

  it('gives null with no size', () => {
    expect(circlePoints(START, START, UP, STEPS)).toBeNull();
  });
});

describe('arcPoints', () => {
  it('gives a half circle when the top is half the line high', () => {
    const points = arcPoints(START, END, [2, HALF, 2], STEPS);
    for (const point of points) expect(distance(point, [2, 0, 2])).toBeCloseTo(HALF, DIGITS);
    points[STEPS / 2 - 1].forEach((value, axis) => expect(value).toBeCloseTo([2, HALF, 2][axis], DIGITS));
    expectEvenSteps([START, ...points, END]);
  });

  it('runs through both ends and the top for a low, a high and a slanted arc', () => {
    const slantedStart = [0, 0, 0];
    const slantedEnd = from(slantedStart, SLANTED.along, 2);
    const arcs = [
      [START, END, [2, 0.2, 2]],
      [START, END, [2, -3, 2]],
      [slantedStart, slantedEnd, from(mix(slantedStart, slantedEnd, 1 / 2), SLANTED.across, 0.6)],
    ];
    for (const [start, end, top] of arcs) {
      const points = arcPoints(start, end, top, STEPS);
      points[STEPS / 2 - 1].forEach((value, axis) => expect(value).toBeCloseTo(top[axis], DIGITS));
      expectEvenSteps([start, ...points, end]);
    }
  });

  it('gives null for an arc with no height', () => {
    expect(arcPoints(START, END, [2, 0, 2], STEPS)).toBeNull();
  });
});

describe('arcTopLine', () => {
  it('runs square to the arc from the middle, with a half circle on each side', () => {
    const { origin, direction, halfCircleTops } = arcTopLine(START, END, UP);
    expect(origin).toEqual([2, 0, 2]);
    expect(Math.abs(direction[2])).toBeCloseTo(1, DIGITS);
    expect(halfCircleTops.map((top) => top[2]).sort()).toEqual([1, 3]);
  });
});
