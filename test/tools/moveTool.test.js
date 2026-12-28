// The Move tool: it drags one point along a line drag, changes the scene
// live, records one undo step per drag, and puts everything back on cancel.
// A drag on a selected item of the open object moves the whole selection.
import { describe, expect, it } from 'vitest';
import { createMoveTool } from '../../src/tools/moveTool.js';
import { sceneCounts } from '../../src/ui/status.js';
import { addLineObject, dragBetween, penEvent, pointPosition, tapAt, toolSetup } from './toolSetup.js';

// Box point 6 sits at (1, 0, 1) and point 2 at (1, 0, 0). Line 20 joins them.
const MOVED_POINT = 6;
const OTHER_POINT = 2;
// Box point 7 sits at (1, 1, 1). Line 10 joins points 6 and 7.
const SECOND_POINT = 7;
const SIDE_LINE = 10;
const SIDE_LINE_MIDDLE = [1, 0.5, 1];
// The front face, at z = 1, has the corners 5, 6, 7 and 8.
const FRONT_FACE_MIDDLE = [0.5, 0.5, 1];
const FRONT_CORNERS = [5, 6, 7, 8];
const BOX_OBJECT = 'o2';

function pointTag(id) {
  return { objectId: BOX_OBJECT, kind: 'point', id };
}

function positions(doc, pointIds) {
  return pointIds.map((pointId) => pointPosition(doc, pointId));
}

// The box with the box open and `tags` selected, as the Select tool leaves it.
function selectionSetup(tags, settingChanges) {
  const setup = toolSetup('box.json', createMoveTool, settingChanges);
  setup.session.setOpenObject(BOX_OBJECT);
  setup.session.setSelection(tags);
  return setup;
}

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

describe('move tool: the selection', () => {
  it('moves every selected point by the same offset from a drag on one of them, in one undo step', () => {
    const setup = selectionSetup([pointTag(MOVED_POINT), pointTag(SECOND_POINT)], { lineDirection: 'x' });
    dragBetween(setup, [1, 0, 1], [2, 0, 1]);
    expect(positions(setup.doc, [MOVED_POINT, SECOND_POINT])).toEqual([
      [2, 0, 1],
      [2, 1, 1],
    ]);
    expect(setup.doc.status.message).toBe('Move selection');
    setup.doc.undo();
    expect(positions(setup.doc, [MOVED_POINT, SECOND_POINT])).toEqual([
      [1, 0, 1],
      [1, 1, 1],
    ]);
    expect(setup.doc.canUndo).toBe(false);
  });

  it('moves the ends of a selected line from a drag on the line', () => {
    const setup = selectionSetup([{ objectId: BOX_OBJECT, kind: 'edge', id: SIDE_LINE }], { lineDirection: 'x' });
    dragBetween(setup, SIDE_LINE_MIDDLE, [2, 0.5, 1]);
    expect(positions(setup.doc, [MOVED_POINT, SECOND_POINT])).toEqual([
      [2, 0, 1],
      [2, 1, 1],
    ]);
    expect(pointPosition(setup.doc, OTHER_POINT)).toEqual([1, 0, 0]);
  });

  it('moves the corners of a selected face from a drag on the face', () => {
    const setup = toolSetup('box.json', createMoveTool, { lineDirection: 'z' });
    const face = setup.picking.faceAt(setup.viewport.toScreen(FRONT_FACE_MIDDLE)).tag;
    setup.session.setOpenObject(BOX_OBJECT);
    setup.session.setSelection([face]);
    dragBetween(setup, FRONT_FACE_MIDDLE, [0.5, 0.5, 2]);
    expect(positions(setup.doc, FRONT_CORNERS)).toEqual([
      [0, 0, 2],
      [1, 0, 2],
      [1, 1, 2],
      [0, 1, 2],
    ]);
    expect(pointPosition(setup.doc, OTHER_POINT)).toEqual([1, 0, 0]);
  });

  it('moves only the point under the pen when that point is not selected', () => {
    const setup = selectionSetup([pointTag(SECOND_POINT)], { lineDirection: 'x' });
    dragBetween(setup, [1, 0, 1], [2, 0, 1]);
    expect(positions(setup.doc, [MOVED_POINT, SECOND_POINT])).toEqual([
      [2, 0, 1],
      [1, 1, 1],
    ]);
    expect(setup.doc.status.message).toBe('Move point');
  });

  it('moves only the point under the pen when its object is not open', () => {
    const setup = selectionSetup([pointTag(MOVED_POINT), pointTag(SECOND_POINT)], { lineDirection: 'x' });
    setup.session.setOpenObject(null);
    dragBetween(setup, [1, 0, 1], [2, 0, 1]);
    expect(positions(setup.doc, [MOVED_POINT, SECOND_POINT])).toEqual([
      [2, 0, 1],
      [1, 1, 1],
    ]);
  });

  it('opens the object of the point once the drag is done, and not on a tap or a cancel', () => {
    const setup = toolSetup('box.json', createMoveTool, { lineDirection: 'x' });
    tapAt(setup, [1, 0, 1]);
    dragBetween(setup, [1, 0, 1], [2, 0, 1], { lift: false });
    setup.tool.cancel();
    expect(setup.session.openObjectId).toBeNull();
    dragBetween(setup, [1, 0, 1], [2, 0, 1]);
    expect(setup.session.openObjectId).toBe(BOX_OBJECT);
  });

  it('opens the object of the point while another object is open, and takes the open one where two share a spot', () => {
    const setup = toolSetup('box.json', createMoveTool, { lineDirection: 'x' });
    const otherId = addLineObject(setup.doc, [1, 0, 1], [3, 0, 2]);
    setup.session.setOpenObject(otherId);
    dragBetween(setup, [1, 0, 1], [2, 0, 1]);
    expect(setup.session.openObjectId).toBe(otherId);
    expect(pointPosition(setup.doc, MOVED_POINT)).toEqual([1, 0, 1]);
    dragBetween(setup, [1, 0, 1], [1.5, 0, 1]);
    expect(setup.session.openObjectId).toBe(BOX_OBJECT);
    expect(pointPosition(setup.doc, MOVED_POINT)).toEqual([1.5, 0, 1]);
  });

  it('does nothing from a drag on a line that is not selected', () => {
    const setup = selectionSetup([pointTag(SECOND_POINT)], { lineDirection: 'x' });
    const before = setup.doc.toData();
    dragBetween(setup, SIDE_LINE_MIDDLE, [2, 0.5, 1]);
    expect(setup.doc.toData()).toEqual(before);
  });

  it('joins only the grabbed point to the point it lands on', () => {
    const setup = selectionSetup([pointTag(MOVED_POINT), pointTag(SECOND_POINT)], { lineDirection: 'z' });
    dragBetween(setup, [1, 0, 1], [1, 0, 0]);
    const shape = setup.doc.scene.shapeOfObject(BOX_OBJECT);
    expect(shape.hasPoint(MOVED_POINT)).toBe(false);
    expect(shape.hasPoint(SECOND_POINT)).toBe(true);
    expect(pointPosition(setup.doc, SECOND_POINT)).toEqual([1, 1, 0]);
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts()).points).toBe(7);
  });

  it('puts every point back on cancel', () => {
    const setup = selectionSetup([pointTag(MOVED_POINT), pointTag(SECOND_POINT)], { lineDirection: 'x' });
    const before = setup.doc.toData();
    dragBetween(setup, [1, 0, 1], [2, 0, 1], { lift: false });
    setup.tool.cancel();
    expect(setup.doc.toData()).toEqual(before);
    expect(setup.doc.canUndo).toBe(false);
  });
});
