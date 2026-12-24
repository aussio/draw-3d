// The Select tool: a tap selects the whole connected shape as tags in the
// session, Escape empties it, and the session drops tags that an erase takes
// away.
import { describe, expect, it } from 'vitest';
import { drawLine } from '../../src/doc/edits.js';
import { createEraseTool } from '../../src/tools/eraseTool.js';
import { createSelectTool } from '../../src/tools/selectTool.js';
import { toolEvent } from '../../src/input/pointer.js';
import { tapAt, toolSetup } from './toolSetup.js';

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

  it('still selects the whole piece from a point or a line of the open object', () => {
    const setup = toolSetup('box.json', createSelectTool);
    setup.session.setOpenObject('o2');
    tapAt(setup, [1, 1, 1]);
    expect(kindsOf(setup.session.selection)).toEqual({ point: 8, edge: 12, face: 6 });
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
