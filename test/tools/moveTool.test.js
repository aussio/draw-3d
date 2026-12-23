// The Move tool: it drags one point along a line drag, changes the scene
// live, records one undo step per drag, and puts everything back on cancel.
import { describe, expect, it } from 'vitest';
import { createMoveTool } from '../../src/tools/moveTool.js';
import { sceneCounts } from '../../src/ui/status.js';
import { dragBetween, penEvent, pointPosition, toolSetup } from './toolSetup.js';

// Box point 6 sits at (1, 0, 1) and point 2 at (1, 0, 0). Line 20 joins them.
const MOVED_POINT = 6;
const OTHER_POINT = 2;

describe('move tool', () => {
  it('moves the point live and records one undo step when the pen lifts', () => {
    const setup = toolSetup('box.json', createMoveTool, { lineDirection: 'x' });
    const feedback = dragBetween(setup, [1, 0, 1], [2, 0, 1], { lift: false });
    expect(pointPosition(setup.doc, MOVED_POINT)).toEqual([2, 0, 1]);
    expect(feedback.status).toBe('Moved along X · 1.00 long · on the grid');
    expect(feedback.plane.rail).toBe('x');
    expect(setup.doc.canUndo).toBe(false);
    setup.tool.up(penEvent(setup, setup.viewport.toScreen([2, 0, 1]), false));
    expect(setup.doc.status.message).toBe('Move point');
    setup.doc.undo();
    expect(pointPosition(setup.doc, MOVED_POINT)).toEqual([1, 0, 1]);
    expect(setup.doc.canUndo).toBe(false);
  });

  it('sets the exact position from the start, however many moves the drag had', () => {
    const setup = toolSetup('box.json', createMoveTool, { lineDirection: 'x', snapToGrid: false });
    dragBetween(setup, [1, 0, 1], [1.37, 0, 1]);
    const [x, y, z] = pointPosition(setup.doc, MOVED_POINT);
    expect(x).toBeCloseTo(1.37, 2);
    expect([y, z]).toEqual([0, 1]);
  });

  it('puts the point back and records no step on cancel', () => {
    const setup = toolSetup('box.json', createMoveTool, { lineDirection: 'x' });
    const before = setup.doc.toData();
    dragBetween(setup, [1, 0, 1], [2, 0, 1], { lift: false });
    setup.tool.cancel();
    setup.tool.up(penEvent(setup, setup.viewport.toScreen([2, 0, 1]), false));
    expect(setup.doc.toData()).toEqual(before);
    expect(setup.doc.canUndo).toBe(false);
    expect(setup.tool.feedback().markers).toEqual([]);
  });

  it('joins the point to another point of the same object when it lands on it, in the same step', () => {
    const setup = toolSetup('box.json', createMoveTool, { lineDirection: 'z' });
    dragBetween(setup, [1, 0, 1], [1, 0, 0]);
    const shape = setup.doc.scene.shapeOfObject('o2');
    expect(shape.hasPoint(MOVED_POINT)).toBe(false);
    expect(shape.hasPoint(OTHER_POINT)).toBe(true);
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts()).points).toBe(7);
    setup.doc.undo();
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts()).points).toBe(8);
    expect(setup.doc.canUndo).toBe(false);
  });

  it('does nothing when the pen goes down away from every point', () => {
    const setup = toolSetup('box.json', createMoveTool, { lineDirection: 'x' });
    const before = setup.doc.toData();
    dragBetween(setup, [3, 0, 3], [4, 0, 3]);
    expect(setup.doc.toData()).toEqual(before);
    expect(setup.doc.canUndo).toBe(false);
  });

  it('marks the point under the pen while it hovers', () => {
    const setup = toolSetup('box.json', createMoveTool);
    setup.tool.move(penEvent(setup, setup.viewport.toScreen([1, 0, 1]), false));
    expect(setup.tool.feedback().markers).toEqual([{ position: [1, 0, 1], kind: 'snapped' }]);
  });
});
