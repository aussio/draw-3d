import { describe, expect, it } from 'vitest';
import { curves } from '../../src/core/curves.js';
import { pathFromWorldPoints } from '../../src/core/strokeFit.js';
import { STROKE_DECIMALS, roundToDecimals } from '../../src/core/tolerances.js';

// With a at the origin, b at (1, 0, 0) and the normal on +Z, a world point
// (along, side, 0) is the path point [along, side].
const A = [0, 0, 0];
const B = [1, 0, 0];
const NORMAL = [0, 0, 1];
const OPTIONS = { normal: NORMAL, tolerance: 0.005, maximumPoints: 64 };
const ZIGZAG_TIPS = [[0.2, 0.05], [0.4, -0.05], [0.6, 0.05], [0.8, -0.05]];

// Pen points along straight runs between corners, `perRun` points per run,
// with an optional small shake that the fit should drop.
function penPath(corners, perRun, shake = 0) {
  const points = [];
  for (let index = 1; index < corners.length; index++) {
    const [startT, startSide] = corners[index - 1];
    const [endT, endSide] = corners[index];
    for (let step = 0; step < perRun; step++) {
      const fraction = step / perRun;
      const wiggle = shake * Math.sin(points.length * 1.7);
      points.push([startT + fraction * (endT - startT), startSide + fraction * (endSide - startSide) + wiggle, 0]);
    }
  }
  points.push([...corners[corners.length - 1], 0]);
  return points;
}

function zigzag() {
  return [[0, 0], ...ZIGZAG_TIPS, [1, 0]];
}

// The side offset at `along` on a path of [along, side] corners.
function sideOf(corners, along) {
  for (let index = 1; index < corners.length; index++) {
    const [startAlong, startSide] = corners[index - 1];
    const [endAlong, endSide] = corners[index];
    if (along <= endAlong) return startSide + ((along - startAlong) / (endAlong - startAlong)) * (endSide - startSide);
  }
  return 0;
}

// A straight line has no points.
function pointCount(curve) {
  return curve.points?.length ?? 0;
}

function distanceToCurve(curve, point) {
  const entry = curves[curve.type];
  const closest = entry.pointAt(curve, A, B, entry.closestT(curve, A, B, point));
  return Math.hypot(...closest.map((value, index) => value - point[index]));
}

describe('pathFromWorldPoints', () => {
  it('keeps a deliberate zigzag and drops the shake around it', () => {
    const pen = penPath(zigzag(), 25, 0.001);
    const curve = pathFromWorldPoints(pen, A, B, OPTIONS);
    expect(curve.type).toBe('path');
    expect(curve.points).toHaveLength(ZIGZAG_TIPS.length);
    curve.points.forEach(([along, side], index) => {
      expect(Math.abs(along - ZIGZAG_TIPS[index][0])).toBeLessThan(0.01);
      expect(Math.abs(side - ZIGZAG_TIPS[index][1])).toBeLessThan(0.002);
    });
  });

  it('keeps every pen point within the tolerance', () => {
    const pen = penPath(zigzag(), 25, 0.001);
    const curve = pathFromWorldPoints(pen, A, B, OPTIONS);
    for (const point of pen) expect(distanceToCurve(curve, point)).toBeLessThan(OPTIONS.tolerance + 0.0001);
  });

  it('gives the same path however many pen points it gets', () => {
    const sparse = pathFromWorldPoints(penPath(zigzag(), 5), A, B, OPTIONS);
    const dense = pathFromWorldPoints(penPath(zigzag(), 200), A, B, OPTIONS);
    expect(dense).toEqual(sparse);
  });

  it('respects the maximum point count by raising the tolerance', () => {
    // Three big bends with fine teeth on top. A wider tolerance drops the
    // teeth and keeps the bends.
    const bends = [[0.25, 0.1], [0.5, -0.1], [0.75, 0.1]];
    const bent = [[0, 0], ...bends, [1, 0]];
    const teeth = Array.from({ length: 39 }, (unused, index) => {
      const along = (index + 1) / 40;
      return [along, sideOf(bent, along) + (index % 2 ? -0.01 : 0.01)];
    });
    const pen = penPath([[0, 0], ...teeth, [1, 0]], 10);
    expect(pathFromWorldPoints(pen, A, B, OPTIONS).points.length).toBeGreaterThan(10);
    const capped = pathFromWorldPoints(pen, A, B, { ...OPTIONS, maximumPoints: 10 });
    expect(capped.points.length).toBeLessThanOrEqual(10);
    for (const [bendAlong] of bends) expect(capped.points.some(([along]) => Math.abs(along - bendAlong) < 0.03)).toBe(true);
    expect(pointCount(pathFromWorldPoints(pen, A, B, { ...OPTIONS, maximumPoints: 1 }))).toBeLessThanOrEqual(1);
  });

  it('keeps a path that starts before a, turns back and runs past b, rounded to 4 decimals', () => {
    const corners = [[-0.05, 0.01], [0.3, 0.08], [0.7, 0.03], [0.45, -0.06], [0.55, 0.07], [0.9, -0.04], [1.05, 0.01]];
    const pen = penPath(corners, 17, 0.0003);
    const curve = pathFromWorldPoints(pen, A, B, OPTIONS);
    expect(curve.points.length).toBeGreaterThan(2);
    expect(curve.points[0][0]).toBeLessThan(0);
    expect(curve.points[curve.points.length - 1][0]).toBeGreaterThan(1);
    expect(curve.points.some(([along], index) => index > 0 && along < curve.points[index - 1][0])).toBe(true);
    for (const point of curve.points) point.forEach((value) => expect(value).toBe(roundToDecimals(value, STROKE_DECIMALS)));
    for (const point of pen) expect(distanceToCurve(curve, point)).toBeLessThan(OPTIONS.tolerance + 0.0001);
    expect(curves.path.check(curve, A, B)).toBeNull();
  });

  it('keeps the crossing of a figure 8', () => {
    const corners = [[0, 0], [0.75, 0.25], [0.75, 0], [0.25, 0.25], [0.25, 0], [1, 0]];
    const pen = penPath(corners, 20, 0.0003);
    const curve = pathFromWorldPoints(pen, A, B, OPTIONS);
    expect(curve.points).toHaveLength(4);
    for (const point of pen) expect(distanceToCurve(curve, point)).toBeLessThan(OPTIONS.tolerance + 0.0001);
  });

  it('drops repeated pen points', () => {
    const pen = penPath(zigzag(), 10);
    const paused = pen.flatMap((point) => [point, point, [...point]]);
    expect(pathFromWorldPoints(paused, A, B, OPTIONS)).toEqual(pathFromWorldPoints(pen, A, B, OPTIONS));
  });

  it('stores the normal at unit length, rounded', () => {
    const curve = pathFromWorldPoints(penPath(zigzag(), 10), A, B, { ...OPTIONS, normal: [0, 0.00001, 3] });
    expect(curve.n).toEqual([0, 0, 1]);
  });

  it('gives a straight line for a straight pen path', () => {
    const pen = penPath([[0, 0], [1, 0]], 30, 0.001);
    expect(pathFromWorldPoints(pen, A, B, OPTIONS)).toEqual({ type: 'line' });
  });

  it('gives a straight line when the normal runs along the line', () => {
    const pen = penPath(zigzag(), 10);
    expect(pathFromWorldPoints(pen, A, B, { ...OPTIONS, normal: [1, 0, 0] })).toEqual({ type: 'line' });
  });
});

describe('pathFromWorldPoints on a closed line', () => {
  const RADIUS = 0.5;
  const CENTER = [RADIUS, 0, 0];
  // Pen points round a circle that starts and ends at the origin.
  function circlePen(count) {
    return Array.from({ length: count - 1 }, (unused, index) => {
      const angle = Math.PI + (2 * Math.PI * (index + 1)) / count;
      return [CENTER[0] + RADIUS * Math.cos(angle), RADIUS * Math.sin(angle), 0];
    });
  }

  it('gives a closed path with u that stays within the tolerance', () => {
    const pen = circlePen(200);
    const curve = pathFromWorldPoints(pen, A, A, OPTIONS);
    expect(curve.type).toBe('path');
    expect(curve.u).toBeDefined();
    expect(curve.points.length).toBeGreaterThan(4);
    expect(curves.path.check(curve, A, A)).toBeNull();
    // The tolerance of a closed line is a share of its size: the farthest
    // point from its start, here the circle's width.
    const allowed = OPTIONS.tolerance * 2 * RADIUS + 0.0001;
    for (const point of pen) {
      const closest = curves.path.pointAt(curve, A, A, curves.path.closestT(curve, A, A, point));
      expect(Math.hypot(...closest.map((value, index) => value - point[index]))).toBeLessThan(allowed);
    }
  });

  it('keeps at least two points even at a tiny maximum', () => {
    const curve = pathFromWorldPoints(circlePen(50), A, A, { ...OPTIONS, maximumPoints: 0 });
    expect(curve.points).toHaveLength(2);
  });

  it('uses the u it is given', () => {
    const curve = pathFromWorldPoints(circlePen(50), A, A, { ...OPTIONS, u: [0, 1, 0] });
    expect(curve.u).toEqual([0, 1, 0]);
  });
});
