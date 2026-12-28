// The Select tool: a tap selects the whole connected shape as tags in the
// session, Escape empties it, and the session drops tags that an erase takes
// away. Shift-tap adds a piece to the selection or takes it out, so Join can
// get two objects.
import { describe, expect, it } from 'vitest';
import { createObjectActions } from '../../src/app/objectActions.js';
import { drawLine, insertSceneData } from '../../src/modeling/edits.js';
import { createEraseTool } from '../../src/tools/eraseTool.js';
import { createSelectTool } from '../../src/tools/selectTool.js';
import { toolEvent } from '../../src/input/pointer.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { tapAt, toolSetup } from './toolSetup.js';
import { errorText } from '../../src/core/statusText.js';

// The middle of the box's front face, z = 1, which faces the camera.
const FRONT_FACE_MIDDLE = Object.freeze([0.5, 0.5, 1]);
// The camera of toolSetup, to put a line right behind the front face.
const CAMERA = Object.freeze([3, 4, 5]);
// How far behind the front face, along the pen's ray, the hidden line sits.
const BEHIND_SHARE = 0.5;
const HIDDEN_LINE_HALF_LENGTH = 0.2;
// Two taps this far apart in time count as a double-tap, and these do not.
const QUICK_MILLISECONDS = 150;
const SLOW_MILLISECONDS = 1000;
// A second box this far along X shows to the left of the first one, and its
// top corner is one point of it that the camera sees.
const SECOND_BOX_OFFSET = Object.freeze([-2, 0, 0]);
const SECOND_BOX_CORNER = Object.freeze([-1, 1, 1]);
const BOX_COUNTS = Object.freeze({ point: 8, edge: 12, face: 6 });
const TWO_BOX_COUNTS = Object.freeze({ point: 16, edge: 24, face: 12 });
// The box's corner at (1, 1, 1), and the line along X on the top front edge,
// from (0, 1, 1) to (1, 1, 1).
const TOP_CORNER_POINT = 7;
const TOP_FRONT_LINE = 11;
const TOP_FRONT_LINE_MIDDLE = Object.freeze([0.5, 1, 1]);

function kindsOf(selection) {
  const kinds = { point: 0, edge: 0, face: 0 };
  for (const tag of selection) kinds[tag.kind] += 1;
  return kinds;
}

// A short line in the box's object, straight behind the front face as the
// camera sees it, and not joined to the box.
function drawHiddenLine(setup) {
  const ray = FRONT_FACE_MIDDLE.map((value, axis) => value - CAMERA[axis]);
  const middle = FRONT_FACE_MIDDLE.map((value, axis) => value + ray[axis] * BEHIND_SHARE);
  const start = [middle[0] - HIDDEN_LINE_HALF_LENGTH, middle[1], middle[2]];
  const end = [middle[0] + HIDDEN_LINE_HALF_LENGTH, middle[1], middle[2]];
  return setup.doc.edit('Draw a hidden line', (scene) => drawLine(scene, { objectId: 'o2', start: { position: start }, end: { position: end } }));
}

describe('select tool', () => {
  it('selects the whole box from a tap on one of its points', () => {
    const setup = toolSetup('box.json', createSelectTool);
    tapAt(setup, [1, 1, 1]);
    expect(kindsOf(setup.session.selection)).toEqual({ point: 8, edge: 12, face: 6 });
    expect(setup.session.selection.every((tag) => tag.objectId === 'o2')).toBe(true);
  });

  it('selects the tunnel lines with the block, since faces join a hole to its outline', () => {
    const setup = toolSetup('donut.json', createSelectTool);
    tapAt(setup, [2, 1, 1]);
    expect(kindsOf(setup.session.selection)).toEqual({ point: 16, edge: 24, face: 10 });
  });

  it('picks a line behind a hidden face when the faces are hidden', () => {
    const setup = toolSetup('box.json', createSelectTool, { showFaces: false });
    const { edgeId } = drawHiddenLine(setup);
    const behind = setup.viewport.toScreen(FRONT_FACE_MIDDLE);
    expect(setup.picking.faceAt(behind).tag.kind).toBe('face');
    tapAt(setup, FRONT_FACE_MIDDLE);
    expect(kindsOf(setup.session.selection)).toEqual({ point: 2, edge: 1, face: 0 });
    expect(setup.session.selection).toContainEqual({ objectId: 'o2', kind: 'edge', id: edgeId });
  });

  it('empties the selection on a tap on nothing and on Escape', () => {
    const setup = toolSetup('box.json', createSelectTool);
    tapAt(setup, [1, 1, 1]);
    tapAt(setup, [3, 0, 3]);
    expect(setup.session.selection).toEqual([]);
    tapAt(setup, [1, 1, 1]);
    setup.tool.clear();
    expect(setup.session.selection).toEqual([]);
  });

  it('leaves the document and its undo alone', () => {
    const setup = toolSetup('box.json', createSelectTool);
    const before = setup.doc.toData();
    tapAt(setup, [1, 1, 1]);
    expect(setup.doc.toData()).toEqual(before);
    expect(setup.doc.canUndo).toBe(false);
  });

  it('drops the tags of erased items from the selection', () => {
    const setup = toolSetup('box.json', createSelectTool);
    tapAt(setup, [1, 1, 1]);
    const eraser = createEraseTool({ document: setup.doc, picking: setup.picking });
    eraser.down({ screen: setup.viewport.toScreen([1, 1, 1]), samples: [setup.viewport.toScreen([1, 1, 1])], pressed: true });
    eraser.up();
    const shape = setup.doc.scene.shapeOfObject('o2');
    expect(kindsOf(setup.session.selection)).toEqual({ point: 7, edge: 9, face: 3 });
    expect(setup.session.selection.every((tag) => (tag.kind === 'point' ? shape.hasPoint(tag.id) : tag.kind === 'edge' ? shape.hasEdge(tag.id) : shape.hasFace(tag.id)))).toBe(true);
  });
});

// A tap at a world position at `time` milliseconds.
function tapAtTime(setup, position, time) {
  const screen = setup.viewport.toScreen(position);
  setup.tool.down(toolEvent({ screen, pressed: true, settings: setup.session.settings, time }));
  setup.tool.up(toolEvent({ screen, pressed: false, settings: setup.session.settings, time }));
}

describe('select tool: the open object', () => {
  it('opens an object on a double-tap and keeps the selection', () => {
    const setup = toolSetup('box.json', createSelectTool);
    tapAtTime(setup, [1, 1, 1], 0);
    expect(setup.session.openObjectId).toBeNull();
    tapAtTime(setup, [1, 1, 1], QUICK_MILLISECONDS);
    expect(setup.session.openObjectId).toBe('o2');
    expect(kindsOf(setup.session.selection)).toEqual({ point: 8, edge: 12, face: 6 });
  });

  it('does not open on two slow taps', () => {
    const setup = toolSetup('box.json', createSelectTool);
    tapAtTime(setup, [1, 1, 1], 0);
    tapAtTime(setup, [1, 1, 1], SLOW_MILLISECONDS);
    expect(setup.session.openObjectId).toBeNull();
  });

  it('closes the open object on a tap on empty space', () => {
    const setup = toolSetup('box.json', createSelectTool);
    setup.session.setOpenObject('o2');
    tapAtTime(setup, [3, 0, 3], 0);
    expect(setup.session.openObjectId).toBeNull();
  });

  it('keeps the object open on a single tap on it', () => {
    const setup = toolSetup('box.json', createSelectTool);
    setup.session.setOpenObject('o2');
    tapAtTime(setup, [1, 1, 1], 0);
    expect(setup.session.openObjectId).toBe('o2');
  });
});

describe('select tool: a face of the open object', () => {
  it('selects only the tapped face, which becomes the chosen face', () => {
    const setup = toolSetup('box.json', createSelectTool);
    setup.session.setOpenObject('o2');
    tapAt(setup, FRONT_FACE_MIDDLE);
    const frontFace = setup.picking.faceAt(setup.viewport.toScreen(FRONT_FACE_MIDDLE)).tag;
    expect(setup.session.selection).toEqual([frontFace]);
    expect(setup.session.chosenFace).toEqual({ objectId: 'o2', faceId: frontFace.id });
  });

  it('selects only the tapped point or line of the open object, with no chosen face', () => {
    const setup = toolSetup('box.json', createSelectTool);
    setup.session.setOpenObject('o2');
    tapAt(setup, [1, 1, 1]);
    expect(setup.session.selection).toEqual([{ objectId: 'o2', kind: 'point', id: TOP_CORNER_POINT }]);
    expect(setup.session.chosenFace).toBeNull();
    tapAt(setup, TOP_FRONT_LINE_MIDDLE);
    expect(setup.session.selection).toEqual([{ objectId: 'o2', kind: 'edge', id: TOP_FRONT_LINE }]);
    expect(setup.session.chosenFace).toBeNull();
  });

  it('still selects the whole piece from a face of an object that is not open', () => {
    const setup = toolSetup('box.json', createSelectTool);
    const other = setup.doc.edit('Draw a line', (scene) => drawLine(scene, { objectId: null, start: { position: [3, 0, 0] }, end: { position: [4, 0, 0] } }));
    setup.session.setOpenObject(other.objectId);
    tapAt(setup, FRONT_FACE_MIDDLE);
    expect(kindsOf(setup.session.selection)).toEqual({ point: 8, edge: 12, face: 6 });
    expect(setup.session.chosenFace).toBeNull();
  });

  it('still opens an object on a double-tap on a face', () => {
    const setup = toolSetup('box.json', createSelectTool);
    tapAtTime(setup, FRONT_FACE_MIDDLE, 0);
    tapAtTime(setup, FRONT_FACE_MIDDLE, QUICK_MILLISECONDS);
    expect(setup.session.openObjectId).toBe('o2');
  });
});

// A tap with Shift held at a world position at `time` milliseconds.
function shiftTapAt(setup, position, time = 0) {
  const screen = setup.viewport.toScreen(position);
  const keys = { shift: true };
  setup.tool.down(toolEvent({ screen, pressed: true, keys, settings: setup.session.settings, time }));
  setup.tool.up(toolEvent({ screen, pressed: false, keys, settings: setup.session.settings, time }));
}

// The box, and a second box beside it as its own object.
function twoBoxSetup() {
  const setup = toolSetup('box.json', createSelectTool);
  const { objectIds } = setup.doc.edit('Add box', (scene) => insertSceneData(scene, { model: readShapeFile('box.json').model, offset: SECOND_BOX_OFFSET }));
  return { ...setup, secondBox: objectIds[0] };
}

function objectIdsOf(selection) {
  return [...new Set(selection.map((tag) => tag.objectId))].sort();
}

describe('select tool: Shift-tap', () => {
  it('adds the piece of a second object to the selection', () => {
    const setup = twoBoxSetup();
    tapAt(setup, [1, 1, 1]);
    shiftTapAt(setup, SECOND_BOX_CORNER);
    expect(kindsOf(setup.session.selection)).toEqual(TWO_BOX_COUNTS);
    expect(objectIdsOf(setup.session.selection)).toEqual(['o2', setup.secondBox].sort());
  });

  it('selects a piece from an empty selection', () => {
    const setup = twoBoxSetup();
    shiftTapAt(setup, SECOND_BOX_CORNER);
    expect(kindsOf(setup.session.selection)).toEqual(BOX_COUNTS);
    expect(objectIdsOf(setup.session.selection)).toEqual([setup.secondBox]);
  });

  it('takes a selected piece out and keeps the rest', () => {
    const setup = twoBoxSetup();
    tapAt(setup, [1, 1, 1]);
    shiftTapAt(setup, SECOND_BOX_CORNER);
    shiftTapAt(setup, [1, 1, 1], SLOW_MILLISECONDS);
    expect(kindsOf(setup.session.selection)).toEqual(BOX_COUNTS);
    expect(objectIdsOf(setup.session.selection)).toEqual([setup.secondBox]);
  });

  it('does nothing on empty space: the selection and the open object stay', () => {
    const setup = twoBoxSetup();
    setup.session.setOpenObject('o2');
    tapAt(setup, [1, 1, 1]);
    const before = setup.session.selection;
    shiftTapAt(setup, [3, 0, 3]);
    expect(setup.session.selection).toBe(before);
    expect(setup.session.openObjectId).toBe('o2');
  });

  it('never counts as part of a double-tap', () => {
    const setup = twoBoxSetup();
    shiftTapAt(setup, [1, 1, 1], 0);
    shiftTapAt(setup, [1, 1, 1], QUICK_MILLISECONDS);
    expect(setup.session.openObjectId).toBeNull();
    tapAtTime(setup, SECOND_BOX_CORNER, 0);
    shiftTapAt(setup, SECOND_BOX_CORNER, QUICK_MILLISECONDS);
    expect(setup.session.openObjectId).toBeNull();
    tapAtTime(setup, SECOND_BOX_CORNER, 2 * QUICK_MILLISECONDS);
    expect(setup.session.openObjectId).toBeNull();
  });

  it('adds and takes out single items of the open object', () => {
    const setup = twoBoxSetup();
    setup.session.setOpenObject('o2');
    tapAt(setup, [1, 1, 1]);
    shiftTapAt(setup, TOP_FRONT_LINE_MIDDLE);
    shiftTapAt(setup, FRONT_FACE_MIDDLE, SLOW_MILLISECONDS);
    expect(kindsOf(setup.session.selection)).toEqual({ point: 1, edge: 1, face: 1 });
    shiftTapAt(setup, TOP_FRONT_LINE_MIDDLE, 2 * SLOW_MILLISECONDS);
    expect(kindsOf(setup.session.selection)).toEqual({ point: 1, edge: 0, face: 1 });
    expect(setup.session.openObjectId).toBe('o2');
  });

  it('adds the whole piece of another object while one is open, so no face is chosen', () => {
    const setup = twoBoxSetup();
    setup.session.setOpenObject('o2');
    tapAt(setup, FRONT_FACE_MIDDLE);
    expect(setup.session.chosenFace).not.toBeNull();
    shiftTapAt(setup, SECOND_BOX_CORNER);
    expect(setup.session.chosenFace).toBeNull();
    expect(kindsOf(setup.session.selection)).toEqual({ point: 8, edge: 12, face: 7 });
    shiftTapAt(setup, SECOND_BOX_CORNER, SLOW_MILLISECONDS);
    expect(setup.session.chosenFace).not.toBeNull();
  });

  it('lets Join join two objects picked with Shift-tap', () => {
    const setup = twoBoxSetup();
    const actions = createObjectActions({ document: setup.doc, session: setup.session });
    tapAt(setup, [1, 1, 1]);
    expect(actions.join()).toEqual(errorText('Select parts of two or more objects to join them.'));
    shiftTapAt(setup, SECOND_BOX_CORNER);
    expect(actions.join()).toBe('Joined 2 objects into Box.');
    expect(setup.doc.scene.hasObject(setup.secondBox)).toBe(false);
    expect(objectIdsOf(setup.session.selection)).toEqual(['o2']);
    expect(kindsOf(setup.session.selection)).toEqual(TWO_BOX_COUNTS);
    expect(setup.doc.scene.shapeOfObject('o2').connectedPieces()).toHaveLength(2);
  });
});
