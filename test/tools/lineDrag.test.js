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

function dragFrom(startPosition, fileName = null) {
  const parts = queryParts(fileName, CAMERA, ORIGIN);
  const downAt = parts.viewport.toScreen(startPosition);
  const start = { position: startPosition, snap: null, point: null };
  return { ...parts, drag: createLineDrag({ viewport: parts.viewport, snapping: parts.snapping, start, downAt }) };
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
