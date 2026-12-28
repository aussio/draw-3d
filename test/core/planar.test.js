import { describe, expect, it } from 'vitest';
import {
  closestOnSegment,
  distance,
  flatDistance,
  fromFlat,
  mix,
  newellNormal,
  planeFrame,
  pointInLoops,
  positiveModulo,
  sameSpot,
  segmentCrossings,
  signedArea,
  toFlat,
  triangulateFlat,
} from '../../src/core/planar.js';

const SQUARE = [[0, 0], [2, 0], [2, 2], [0, 2]];
const SQUARE_HOLE = [[0.5, 0.5], [0.5, 1.5], [1.5, 1.5], [1.5, 0.5]];

function expectClose(actual, expected) {
  expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value));
}

describe('newellNormal', () => {
  it('points out of the front of a counterclockwise loop', () => {
    expectClose(newellNormal([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]), [0, 0, 1]);
    expectClose(newellNormal([[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]), [0, 0, -1]);
  });

  it('gives null for a loop with no area', () => {
    expect(newellNormal([[0, 0, 0], [1, 0, 0], [2, 0, 0]])).toBeNull();
  });
});

describe('planeFrame, toFlat and fromFlat', () => {
  it('makes u and v at right angles with u × v along the normal', () => {
    for (const normal of [[0, 0, 1], [0, 1, 0], [1, 2, 3]]) {
      const frame = planeFrame(normal);
      const [ux, uy, uz] = frame.u;
      const [vx, vy, vz] = frame.v;
      expect(ux * vx + uy * vy + uz * vz).toBeCloseTo(0);
      expectClose([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], frame.normal);
    }
  });

  it('lines u up with a given direction', () => {
    const frame = planeFrame([0, 0, 1], [0, 0, 0], [3, 0, 1]);
    expectClose(frame.u, [1, 0, 0]);
    expectClose(frame.v, [0, 1, 0]);
  });

  it('flattens points relative to the origin, and puts them back', () => {
    const frame = planeFrame([0, 0, 1], [1, 1, 5], [1, 0, 0]);
    expectClose(toFlat([3, 4, 5], frame), [2, 3]);
    expectClose(fromFlat([2, 3], frame), [3, 4, 5]);
  });
});

describe('signedArea', () => {
  it('is positive counterclockwise and negative clockwise', () => {
    expect(signedArea(SQUARE)).toBe(4);
    expect(signedArea([...SQUARE].reverse())).toBe(-4);
  });
});

describe('pointInLoops', () => {
  it('is inside the outline and outside the hole', () => {
    expect(pointInLoops([0.25, 1], [SQUARE, SQUARE_HOLE])).toBe(true);
    expect(pointInLoops([1, 1], [SQUARE, SQUARE_HOLE])).toBe(false);
    expect(pointInLoops([3, 1], [SQUARE, SQUARE_HOLE])).toBe(false);
  });
});

describe('segmentCrossings', () => {
  it('finds each side the segment crosses, in order along it', () => {
    const crossings = segmentCrossings([-1, 1], [3, 1], SQUARE);
    expect(crossings.map((crossing) => crossing.sideIndex)).toEqual([3, 1]);
    expect(crossings[0].t).toBeCloseTo(0.25);
    expect(crossings[1].t).toBeCloseTo(0.75);
    expect(crossings[1].sideT).toBeCloseTo(0.5);
  });

  it('counts a hit on a loop point once', () => {
    expect(segmentCrossings([-1, -1], [1, 1], SQUARE)).toHaveLength(1);
  });

  it('skips sides that run parallel', () => {
    expect(segmentCrossings([-1, 0], [3, 0], SQUARE).map((crossing) => crossing.sideIndex)).toEqual([1]);
  });
});

describe('closestOnSegment', () => {
  it('finds the closest spot and clamps to the ends', () => {
    const middle = closestOnSegment([1, 1, 0], [0, 0, 0], [2, 0, 0]);
    expect(middle.t).toBeCloseTo(0.5);
    expectClose(middle.point, [1, 0, 0]);
    expect(middle.distance).toBeCloseTo(1);
    expect(closestOnSegment([-5, 0, 0], [0, 0, 0], [2, 0, 0]).t).toBe(0);
    expect(closestOnSegment([9, 0, 0], [0, 0, 0], [2, 0, 0]).t).toBe(1);
  });

  it('handles a segment with no length', () => {
    expect(closestOnSegment([1, 0, 0], [0, 0, 0], [0, 0, 0])).toEqual({ t: 0, point: [0, 0, 0], distance: 1 });
  });
});

describe('triangulateFlat', () => {
  function totalArea(triangles, points) {
    return triangles.reduce((sum, triangle) => sum + signedArea(triangle.map((index) => points[index])), 0);
  }

  it('fills a square with counterclockwise triangles', () => {
    const triangles = triangulateFlat(SQUARE);
    expect(triangles).toHaveLength(2);
    expect(totalArea(triangles, SQUARE)).toBeCloseTo(4);
  });

  it('leaves the hole empty', () => {
    const triangles = triangulateFlat(SQUARE, [SQUARE_HOLE]);
    const points = [...SQUARE, ...SQUARE_HOLE];
    for (const triangle of triangles) expect(signedArea(triangle.map((index) => points[index]))).toBeGreaterThan(0);
    expect(totalArea(triangles, points)).toBeCloseTo(3);
  });

  it('makes counterclockwise triangles from a clockwise outline too', () => {
    const outline = [...SQUARE].reverse();
    expect(totalArea(triangulateFlat(outline), outline)).toBeCloseTo(4);
  });
});

describe('small math on positions', () => {
  it('measures the distance between two positions, in space and flat', () => {
    expect(distance([1, 2, 3], [3, 5, 9])).toBe(7);
    expect(flatDistance([1, 1], [4, 5])).toBe(5);
  });

  it('mixes two positions, in space and flat', () => {
    expect(mix([0, 2, 4], [4, 2, 0], 0.25)).toEqual([1, 2, 3]);
    expect(mix([0, 2], [4, 0], 0.5)).toEqual([2, 1]);
  });

  it('calls two positions one spot only when every number is the same', () => {
    expect(sameSpot([1, 2, 3], [1, 2, 3])).toBe(true);
    expect(sameSpot([1, 2, 3], [1, 2, 3.0000001])).toBe(false);
  });

  it('counts round a ring, also from below 0', () => {
    expect([-1, 0, 4, 5].map((value) => positiveModulo(value, 4))).toEqual([3, 0, 0, 1]);
  });
});
