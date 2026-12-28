import { describe, expect, it } from 'vitest';
import {
  NEAR_ZERO,
  ON_SURFACE_TOLERANCE,
  POINT_DECIMALS,
  POINT_JOIN_DISTANCE,
  ROUND_STEP,
  STROKE_DECIMALS,
  STROKE_ROUND_STEP,
  roundPosition,
  roundToDecimals,
} from '../../src/core/tolerances.js';

describe('tolerances', () => {
  it('keeps the order ROUND_STEP < POINT_JOIN_DISTANCE < ON_SURFACE_TOLERANCE', () => {
    expect(ROUND_STEP).toBeLessThan(POINT_JOIN_DISTANCE);
    expect(POINT_JOIN_DISTANCE).toBeLessThan(ON_SURFACE_TOLERANCE);
  });

  it('keeps the zero guard far below the rounding step', () => {
    expect(NEAR_ZERO).toBeLessThan(ROUND_STEP);
  });

  it('matches the decimals in the file format', () => {
    expect(POINT_DECIMALS).toBe(6);
    expect(ROUND_STEP).toBe(0.000001);
    expect(STROKE_DECIMALS).toBe(4);
    expect(STROKE_ROUND_STEP).toBe(0.0001);
  });

  it('rounds a position to the 6 decimals of the file', () => {
    expect(roundPosition([0.1234564, 1.0000004, -0.0000001])).toEqual([0.123456, 1, 0]);
  });

  it('rounds to the shortest number and never gives -0', () => {
    expect(roundToDecimals(0.1 + 0.2, POINT_DECIMALS)).toBe(0.3);
    expect(roundToDecimals(0.12345678, STROKE_DECIMALS)).toBe(0.1235);
    expect(Object.is(roundToDecimals(-0.00001, STROKE_DECIMALS), 0)).toBe(true);
    expect(roundToDecimals(0.5, STROKE_DECIMALS)).toBe(0.5);
  });
});
