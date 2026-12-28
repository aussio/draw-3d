// The line drag: the axis lock keys, auto direction and the drawing plane.
import { describe, expect, it } from 'vitest';
import { toolEvent } from '../../src/input/pointer.js';
import { createLineDrag } from '../../src/tools/lineDrag.js';
import { queryParts, settingsWith } from '../query/viewHelpers.js';

const CAMERA = [3, 4, 5];
const ORIGIN = [0, 0, 0];
// A pen spot that is off every axis from the origin, so a locked line must
// leave two of its coordinates behind.
const DIAGONAL = [0.6, 0.7, 0.8];
const CLOSE = 6;
const TAP_PIXELS = 3;

function dragFrom(startPosition, fileName = null, curvePlane = null) {
  const parts = queryParts(fileName, CAMERA, ORIGIN);
  const downAt = parts.viewport.toScreen(startPosition);
  const start = { position: startPosition, snap: null, point: null };
  return { ...parts, drag: createLineDrag({ viewport: parts.viewport, snapping: parts.snapping, start, downAt, curvePlane }) };
}

function moveTo(parts, worldPosition, settingChanges = {}, keys = {}) {
  const screen = parts.viewport.toScreen(worldPosition);
  parts.drag.move(toolEvent({ screen, pressed: true, keys, settings: settingsWith({ snapToGrid: false, ...settingChanges }) }));
  return parts.drag.end;
}

describe('line drag: axis lock', () => {
  it.each([
    ['x', 0],
    ['y', 1],
    ['z', 2],
  ])('keeps the end on the %s axis whatever way the pen goes', (axis, index) => {
    const parts = dragFrom(ORIGIN);
    const end = moveTo(parts, DIAGONAL, { lineDirection: axis });
    expect(end.axis).toBe(axis);
    end.position.forEach((value, other) => {
      if (other !== index) expect(value).toBeCloseTo(0, CLOSE);
    });
    expect(Math.abs(end.position[index])).toBeGreaterThan(0);
  });

  it('lets no point pull a locked end off its axis', () => {
    // Box point 7 at (1, 1, 1) is under the pen, but the line is locked to X.
    const parts = dragFrom([2, 0, 1], 'box.json');
    const end = moveTo(parts, [1, 1, 1], { lineDirection: 'x' });
    expect(end.snap).not.toBe('point');
    expect(end.position[1]).toBeCloseTo(0, CLOSE);
    expect(end.position[2]).toBeCloseTo(1, CLOSE);
  });

  it('shows the locked axis as the rail of the drawing plane', () => {
    const parts = dragFrom(ORIGIN);
    moveTo(parts, DIAGONAL, { lineDirection: 'x' });
    const plane = parts.drag.plane();
    expect(plane.rail).toBe('x');
    expect(plane.railDirection).toEqual([1, 0, 0]);
    expect(plane.normal[0]).toBe(0);
  });

  it('picks the axis from the pen in auto direction', () => {
    const parts = dragFrom(ORIGIN);
    expect(moveTo(parts, [0, 0.8, 0], { lineDirection: 'auto' }).axis).toBe('y');
  });

  it('moves freely on the drawing plane in free direction', () => {
    const parts = dragFrom(ORIGIN);
    const end = moveTo(parts, DIAGONAL, { lineDirection: 'free' });
    expect(end.axis).toBeNull();
    const across = { x: 0, y: 1, z: 2 }[end.planeAxis];
    expect(end.position[across]).toBeCloseTo(0, CLOSE);
  });

  it('starts over with a new axis when the direction setting changes', () => {
    const parts = dragFrom(ORIGIN);
    moveTo(parts, DIAGONAL, { lineDirection: 'x' });
    expect(moveTo(parts, DIAGONAL, { lineDirection: 'z' }).axis).toBe('z');
  });

  it('waits for the pen to move a few pixels before the line has an end', () => {
    const parts = dragFrom(ORIGIN);
    const [x, y] = parts.viewport.toScreen(ORIGIN);
    parts.drag.move(toolEvent({ screen: [x + TAP_PIXELS, y], pressed: true, settings: settingsWith() }));
    expect(parts.drag.end).toBeNull();
  });
});

// A curve plane through the origin, square to a slanted view.
const SLANTED_PLANE = Object.freeze({ origin: ORIGIN, normal: Object.freeze([0.6, 0.48, 0.64]) });
const HAND = { handWobble: 1 };
// Screen pixels: a short bow off the line, and a wide one.
const SMALL_BOW = 4;
const WIDE_BOW = 60;

// Moves the pen from the start to the screen spot of `to` through a spot
// that bows `bow` pixels off the straight screen line.
function bowTo(parts, to, bow, settingChanges) {
  const from = parts.viewport.toScreen(ORIGIN);
  const target = parts.viewport.toScreen(to);
  const middle = [(from[0] + target[0]) / 2, (from[1] + target[1]) / 2 - bow];
  const settings = settingsWith({ snapToGrid: false, ...settingChanges });
  for (const screen of [middle, target]) parts.drag.move(toolEvent({ screen, pressed: true, settings }));
  return parts.drag.end;
}

function offPlane(position, plane) {
  return position.reduce((sum, value, axis) => sum + (value - plane.origin[axis]) * plane.normal[axis], 0) / Math.hypot(...plane.normal);
}

describe('line drag: the curve plane', () => {
  it('keeps the axis guess in auto direction while the pen path is about straight', () => {
    const parts = dragFrom(ORIGIN, null, SLANTED_PLANE);
    expect(bowTo(parts, [1, 0, 0], SMALL_BOW, HAND).axis).toBe('x');
  });

  it('lets the end follow the pen on the curve plane once the pen path bends', () => {
    const parts = dragFrom(ORIGIN, null, SLANTED_PLANE);
    const end = bowTo(parts, [1, 0, 0], WIDE_BOW, HAND);
    expect(end.axis).toBeNull();
    expect(offPlane(end.position, SLANTED_PLANE)).toBeCloseTo(0, CLOSE);
  });

  it('stays a curve for the rest of the drag once it has bent', () => {
    const parts = dragFrom(ORIGIN, null, SLANTED_PLANE);
    bowTo(parts, [1, 0, 0], WIDE_BOW, HAND);
    // A long straight run after the bend no longer brings the axis back.
    expect(moveTo(parts, [4, 0, 0], HAND).axis).toBeNull();
  });

  it('keeps a locked axis on a curve', () => {
    const parts = dragFrom(ORIGIN, null, SLANTED_PLANE);
    expect(bowTo(parts, [1, 0, 0], WIDE_BOW, { ...HAND, lineDirection: 'x' }).axis).toBe('x');
  });

  it('uses the old drawing planes while hand wobble is 0', () => {
    const parts = dragFrom(ORIGIN, null, SLANTED_PLANE);
    const end = bowTo(parts, [1, 0, 0], WIDE_BOW, { handWobble: 0 });
    expect(end.axis).toBe('x');
    expect(parts.drag.plane().normal).not.toEqual(SLANTED_PLANE.normal);
  });

  it('shows the curve plane from the press, before the line has an end', () => {
    const parts = dragFrom(ORIGIN, null, SLANTED_PLANE);
    const plane = parts.drag.plane();
    expect(plane.start).toEqual(ORIGIN);
    expect(plane.end).toEqual(ORIGIN);
    const length = Math.hypot(...SLANTED_PLANE.normal);
    plane.normal.forEach((value, axis) => expect(value).toBeCloseTo(SLANTED_PLANE.normal[axis] / length, CLOSE));
  });

  it('shows no plane before the end for a line with no curve plane', () => {
    expect(dragFrom(ORIGIN).drag.plane()).toBeNull();
  });
});
