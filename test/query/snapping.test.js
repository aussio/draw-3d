// Snapping: one rule set for both ends of a line, in world space, and
// snapping onto a stroke's drawn curve.
import { describe, expect, it } from 'vitest';
import { insertSceneData } from '../../src/modeling/edits.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { distance, queryParts, settingsWith } from './viewHelpers.js';

const BOX_OBJECT = 'o2';
// Box point 6 sits at (1, 0, 1), on the ground.
const GROUND_POINT = 6;
const GROUND_POINT_POSITION = [1, 0, 1];
const GROUND = { origin: [0, 0, 0], normal: [0, 1, 0] };
const BOX_MIDDLE = [0.5, 0.5, 0.5];
const CAMERA = [3, 4, 5];
// A spot off to the side that a line can start from.
const LINE_START = [3, 0, 0];
const GRID_SPOT = [2.5, 0, 0.5];
const PIXELS_AWAY = 3;
const CLOSE = 6;

// The two ways the draw tool asks: for the start (no `from`) and for the end
// of a line that starts at LINE_START.
function bothEnds(snapping, screen, options) {
  return {
    start: snapping.snap(screen, { guide: GROUND, ...options }),
    end: snapping.snap(screen, { guide: { origin: LINE_START, normal: [0, 1, 0] }, from: LINE_START, ...options }),
  };
}

function nudged([x, y]) {
  return [x + PIXELS_AWAY, y - PIXELS_AWAY];
}

describe('snapping: the same rules for both ends', () => {
  const { snapping, viewport } = queryParts('box.json', CAMERA, BOX_MIDDLE);
  const nearPoint = nudged(viewport.toScreen(GROUND_POINT_POSITION));
  const nearGrid = nudged(viewport.toScreen(GRID_SPOT));

  it('joins a point near the pen at either end', () => {
    const { start, end } = bothEnds(snapping, nearPoint, { settings: settingsWith() });
    for (const found of [start, end]) {
      expect(found.snap).toBe('point');
      expect(found.point).toEqual({ objectId: BOX_OBJECT, kind: 'point', id: GROUND_POINT });
      expect(found.position).toEqual(GROUND_POINT_POSITION);
    }
  });

  it('joins no point at either end with snap to points off', () => {
    const { start, end } = bothEnds(snapping, nearPoint, { settings: settingsWith({ snapToPoints: false, snapToGrid: false }) });
    expect(start.snap).toBeNull();
    expect(end.snap).toBeNull();
    expect(distance(start.position, GROUND_POINT_POSITION)).toBeGreaterThan(0);
  });

  it('snaps at neither end while Shift is held', () => {
    const { start, end } = bothEnds(snapping, nearPoint, { settings: settingsWith(), noSnap: true });
    expect([start.snap, end.snap]).toEqual([null, null]);
    expect(start.position[1]).toBeCloseTo(0, CLOSE);
  });

  it('rounds to the same grid spot at either end', () => {
    const { start, end } = bothEnds(snapping, nearGrid, { settings: settingsWith({ gridSize: 0.5 }) });
    expect(start.snap).toBe('grid');
    expect(end.snap).toBe('grid');
    expect(start.position).toEqual(end.position);
    expect(distance(start.position, GRID_SPOT)).toBeLessThan(1e-9);
  });

  it('never ends a line on the spot it starts from', () => {
    const atStart = viewport.toScreen(GROUND_POINT_POSITION);
    const found = snapping.snap(atStart, { settings: settingsWith(), guide: GROUND, from: GROUND_POINT_POSITION });
    expect(found.point).toBeNull();
  });

  it('shows a dashed ring for a point that is close but not in reach', () => {
    // A point pulls from 1.4 snap distances, so the ring is 14 pixels wide.
    const [x, y] = viewport.toScreen(GROUND_POINT_POSITION);
    const found = snapping.snap([x + 20, y], { settings: settingsWith({ snapToGrid: false }), guide: GROUND });
    expect(found.snap).toBeNull();
    expect(found.near).toEqual({ position: GROUND_POINT_POSITION, kind: 'point', radius: 14 });
  });

  it('lines up with a point on an axis guide, and a locked axis keeps the end on it', () => {
    // The end runs up the Y axis from (2, 0, 1). The box's top points are level at y = 1.
    const axis = { origin: [2, 0, 1], direction: [0, 1, 0] };
    const level = viewport.toScreen([2, 1, 1]);
    const settings = settingsWith({ snapToGrid: false });
    const found = snapping.snap(level, { settings, guide: axis, from: axis.origin, stayOnGuide: true });
    expect(found.snap).toBe('align');
    expect(found.position[0]).toBeCloseTo(2, CLOSE);
    expect(found.position[1]).toBeCloseTo(1, CLOSE);
    expect(found.alignedWith[1]).toBe(1);
  });
});

describe('snapping onto a line', () => {
  // In strokes.json, line 7 runs from (1, 1, 0) to (0, 1, 0) and bows out
  // to z = 0.1 at its middle. Its straight chord stays at z = 0.
  const STROKE_LINE = 7;
  const CURVE_MIDDLE = [0.5, 1, 0.1];
  const CHORD_MIDDLE = [0.5, 1, 0];
  const LEVEL_ONE = { origin: [0, 1, 0], normal: [0, 1, 0] };
  const { snapping, viewport } = queryParts('strokes.json', [0.5, 4, 3], [0.5, 1, 0]);
  const settings = settingsWith({ snapToGrid: false });

  it('snaps to the drawn curve, not to the straight line between its points', () => {
    const found = snapping.snap(viewport.toScreen(CURVE_MIDDLE), { settings, guide: LEVEL_ONE, lines: true });
    expect(found.snap).toBe('line');
    expect(found.edge.tag.id).toBe(STROKE_LINE);
    expect(found.edge.t).toBeCloseTo(0.5, 2);
    expect(distance(found.position, CURVE_MIDDLE)).toBeLessThan(0.01);
    expect(distance(found.position, CHORD_MIDDLE)).toBeGreaterThan(0.05);
  });

  it('leaves lines alone unless asked', () => {
    const found = snapping.snap(viewport.toScreen(CURVE_MIDDLE), { settings, guide: LEVEL_ONE });
    expect(found.snap).toBeNull();
  });
});

describe('snapping: two objects with a point at one spot', () => {
  const parts = queryParts('box.json', CAMERA, BOX_MIDDLE);
  const { objectIds } = parts.doc.edit('Add a second box', (scene) => insertSceneData(scene, { model: readShapeFile('box.json').model }));
  const secondBox = objectIds[0];
  const nearPoint = nudged(parts.viewport.toScreen(GROUND_POINT_POSITION));

  it('gives the point of the preferred object, such as the open one', () => {
    const found = parts.snapping.snap(nearPoint, { guide: GROUND, settings: settingsWith(), preferObjectId: secondBox });
    expect(found.point).toEqual({ objectId: secondBox, kind: 'point', id: GROUND_POINT });
  });

  it('gives the point of either object without a preference', () => {
    const found = parts.snapping.snap(nearPoint, { guide: GROUND, settings: settingsWith() });
    expect([BOX_OBJECT, secondBox]).toContain(found.point.objectId);
  });
});

describe('snapping: on a plane', () => {
  const { snapping, viewport } = queryParts('box.json', CAMERA, BOX_MIDDLE);
  // A roof that slopes up toward -Z, through the ground's grid spot.
  const slope = { origin: GRID_SPOT, normal: [0, Math.SQRT1_2, Math.SQRT1_2] };

  it('keeps a grid spot on a slanted plane', () => {
    const found = snapping.snap(nudged(viewport.toScreen(GRID_SPOT)), { settings: settingsWith({ gridSize: 0.5 }), guide: slope });
    expect(found.snap).toBe('grid');
    const height = found.position.reduce((sum, value, axis) => sum + (value - GRID_SPOT[axis]) * slope.normal[axis], 0);
    expect(height).toBeCloseTo(0, CLOSE);
  });

  it('lets only points on `onPlane` pull', () => {
    const top = { origin: [0, 1, 0], normal: [0, 1, 0], reach: 0.001 };
    const settings = settingsWith({ snapToGrid: false });
    const offPlane = snapping.snap(nudged(viewport.toScreen(GROUND_POINT_POSITION)), { settings, guide: top, onPlane: top });
    expect(offPlane.snap).toBeNull();
    expect(offPlane.position[1]).toBeCloseTo(1, CLOSE);
    const onPlane = snapping.snap(nudged(viewport.toScreen([1, 1, 1])), { settings, guide: top, onPlane: top });
    expect(onPlane.snap).toBe('point');
  });
});

describe('snapping: on a slanted axis', () => {
  const { snapping, viewport } = queryParts('box.json', CAMERA, BOX_MIDDLE);
  const axis = { origin: LINE_START, direction: [Math.SQRT1_2, 0, Math.SQRT1_2] };

  it('keeps a grid spot on the axis', () => {
    const found = snapping.snap(viewport.toScreen([3.48, 0, 0.48]), { guide: axis, settings: settingsWith({ gridSize: 0.5 }) });
    expect(found.snap).toBe('grid');
    expect(distance(found.position, [3.5, 0, 0.5])).toBeLessThan(1e-9);
  });

  it('takes the spot square to where the pen points on a plane', () => {
    const found = snapping.snap(viewport.toScreen([4, 0, 0]), { guide: { ...axis, normal: GROUND.normal }, settings: settingsWith(), noSnap: true });
    expect(distance(found.position, [3.5, 0, 0.5])).toBeLessThan(1e-9);
  });
});
