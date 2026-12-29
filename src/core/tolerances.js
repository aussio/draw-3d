// Every geometry tolerance that more than one file uses, plus the rounding
// that keeps new values on the file's decimal grid.

// Decimal rounding works in powers of ten.
const DECIMAL_BASE = 10;

// Points round to 6 decimals when they are made, so a point moves at most
// half a micrometer.
export const POINT_DECIMALS = 6;
export const ROUND_STEP = DECIMAL_BASE ** -POINT_DECIMALS;

// Two points closer than this are one point.
export const POINT_JOIN_DISTANCE = 0.0001;

// A point closer than this to a plane or a line is on it.
export const ON_SURFACE_TOLERANCE = 0.001;

// A face that bends by no more than this share of its width still counts as a
// flat side, so an outline drawn on it becomes a part of it. Sides drawn by
// hand at full wobble can bend by about two thirds of this. A face with a hole fills
// flat, so a much larger limit would visibly flatten a side meant to be curved.
export const SLIGHT_BEND_SHARE = 0.05;

// Stroke values (t, side and the stroke normal) round to 4 decimals.
export const STROKE_DECIMALS = 4;
export const STROKE_ROUND_STEP = DECIMAL_BASE ** -STROKE_DECIMALS;

// A length below this counts as zero before we divide by it. It sits far
// below ROUND_STEP, so it only catches lengths that really are zero.
export const NEAR_ZERO = 1e-12;

// A stroke normal whose angle to its line has a sine below this counts as
// parallel to the line. The side direction then has no stable meaning.
export const PARALLEL_SINE = 0.001;

// Two unit directions whose dot product is above this point the same way.
// The angle between them is then below about 2.6 degrees.
export const SAME_DIRECTION_COSINE = 0.999;

// Rounds to a number of decimals. It never returns -0, because the file
// writes -0 as 0 and the two must compare equal.
export function roundToDecimals(value, decimals) {
  const scale = DECIMAL_BASE ** decimals;
  const rounded = Math.round(value * scale) / scale;
  return rounded === 0 ? 0 : rounded;
}

// A position on the file's 6-decimal grid, where every new point goes.
export function roundPosition(position) {
  return position.map((value) => roundToDecimals(value, POINT_DECIMALS));
}
