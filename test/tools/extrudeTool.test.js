// The Extrude tool: a drag on a flat face pulls it straight out and changes
// the scene live. The whole drag is one undo step, and cancel or a drag back
// to the start leaves no trace of it.
import { describe, expect, it } from 'vitest';
import { errorText } from '../../src/core/statusText.js';
import { drawLine, movePoints } from '../../src/modeling/edits.js';
import { faceBend, worldFacePlane } from '../../src/modeling/measure.js';
import { createExtrudeTool } from '../../src/tools/extrudeTool.js';
import { addLineObject, dragBetween, dragThrough, penEvent, tapAt, toolSetup } from './toolSetup.js';

const OBJECT = 'o2';
// The right face of the box, at x = 1, and a spot on it that is off its middle.
const RIGHT_FACE = 21;
const ON_RIGHT = [1, 0.5, 0.25];
const PULLED_ONE = [2, 0.5, 0.25];
const PULLED_TWO = [3, 0.5, 0.25];
const PUSHED_IN = [0.5, 0.5, 0.25];
const BOX_FACES = 6;
// One section adds a wall behind each of the 4 lines of a box side.
const SECTION_FACES = 4;
// The circle of the disc file lies at z = 0 and looks toward +Z.
const DISC_FACE = 3;
const ON_DISC = [0.1, 0.5, 0];
const DISC_FRONT = [0.1, 0.5, 1];
const DISC_BACK = [0.1, 0.5, -1];
const CYLINDER_FACES = 4;
const POSITION_DIGITS = 6;
// A floor with one wall on its side at x = 1, which looks toward -X.
const FLOOR_AND_WALL = [[[0, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 1]], [[1, 0, 1], [1, 0, 0]], [[1, 0, 0], [0, 0, 0]], [[1, 0, 0], [1, 1, 0]], [[1, 1, 0], [1, 1, 1]], [[1, 1, 1], [1, 0, 1]]];
const ON_WALL = [1, 0.4, 0.4];
// A spot that is off the grid, but near enough to the grid spot at x = 2.
const NEAR_GRID = [1.97, 0.5, 0.25];
const FAR_TO_THE_RIGHT = { position: [9, 0.6, 0.3], target: ON_RIGHT };
// A quarter turn round Y takes +X to -Z.
const QUARTER_TURN_Y = [0, Math.SQRT1_2, 0, Math.SQRT1_2];

const boxSetup = (settingChanges, camera) => toolSetup('box.json', createExtrudeTool, settingChanges, camera);
const discSetup = () => toolSetup('disc.json', createExtrudeTool);

// An empty scene with the floor and the wall: also { objectId, wallId }.
function wallSetup() {
  const setup = toolSetup(null, createExtrudeTool);
  let objectId = null;
  for (const [from, to] of FLOOR_AND_WALL) {
    objectId = setup.doc.edit('Draw', (scene) => drawLine(scene, { objectId, start: { position: from }, end: { position: to } })).objectId;
  }
  const wallId = Math.max(...setup.doc.scene.shapeOfObject(objectId).faces().map((face) => face.id));
  return { ...setup, objectId, wallId };
}

function faceCount({ doc }) {
  return doc.scene.shapeOfObject(OBJECT).faces().length;
}

function worldPlane({ doc }, faceId) {
  return worldFacePlane(doc.scene, OBJECT, faceId);
}

function lift(setup, position) {
  setup.tool.up(penEvent(setup, setup.viewport.toScreen(position), false));
}

function expectUntouched(setup, before) {
  expect(setup.doc.toData()).toEqual(before);
  expect(setup.doc.canUndo).toBe(false);
}

describe('extrude tool', () => {
  it('pulls the face live, and records one undo step when the pen lifts', () => {
    const setup = boxSetup();
    const before = setup.doc.toData();
    const feedback = dragBetween(setup, ON_RIGHT, PULLED_ONE, { lift: false });
    expect(faceCount(setup)).toBe(BOX_FACES + SECTION_FACES);
    expect(worldPlane(setup, RIGHT_FACE).origin[0]).toBeCloseTo(2, POSITION_DIGITS);
    expect(feedback.status).toBe('Extruded · 1.00 long · on the grid');
    expect(setup.doc.canUndo).toBe(false);
    lift(setup, PULLED_ONE);
    setup.doc.undo();
    expectUntouched(setup, before);
    setup.doc.redo();
    expect(faceCount(setup)).toBe(BOX_FACES + SECTION_FACES);
  });

  it('opens the object with the end face selected, and pulls it again', () => {
    const setup = boxSetup();
    dragBetween(setup, ON_RIGHT, PULLED_ONE);
    expect(setup.session.openObjectId).toBe(OBJECT);
    expect(setup.session.selection).toEqual([{ objectId: OBJECT, kind: 'face', id: RIGHT_FACE }]);
    dragBetween(setup, PULLED_ONE, PULLED_TWO);
    expect(faceCount(setup)).toBe(BOX_FACES + 2 * SECTION_FACES);
    expect(worldPlane(setup, RIGHT_FACE).origin[0]).toBeCloseTo(3, POSITION_DIGITS);
  });

  it('puts the shape back on cancel', () => {
    const setup = boxSetup();
    const before = setup.doc.toData();
    dragBetween(setup, ON_RIGHT, PULLED_ONE, { lift: false });
    setup.tool.cancel();
    lift(setup, PULLED_ONE);
    expectUntouched(setup, before);
    expect(setup.session.selection).toEqual([]);
  });

  it('leaves nothing after a tap, or after a drag that comes back', () => {
    const setup = boxSetup();
    const before = setup.doc.toData();
    tapAt(setup, ON_RIGHT);
    expectUntouched(setup, before);
    dragThrough(setup, [ON_RIGHT, PULLED_ONE, ON_RIGHT]);
    expectUntouched(setup, before);
  });

  it('pulls a face of a solid only outward', () => {
    const setup = boxSetup();
    const before = setup.doc.toData();
    const feedback = dragBetween(setup, ON_RIGHT, PUSHED_IN);
    expect(feedback.status).toEqual(errorText('A face of a solid can only be pulled outward'));
    expectUntouched(setup, before);
    dragThrough(setup, [ON_RIGHT, PULLED_ONE, PUSHED_IN]);
    expectUntouched(setup, before);
  });

  it('pulls a face on its own either way, also when the drag changes side', () => {
    const setup = discSetup();
    dragThrough(setup, [ON_DISC, DISC_FRONT, DISC_BACK], { lift: false });
    expect(faceCount(setup)).toBe(CYLINDER_FACES);
    const { origin, normal } = worldPlane(setup, DISC_FACE);
    expect(origin[2]).toBeCloseTo(-1, POSITION_DIGITS);
    expect(normal[2]).toBeCloseTo(-1, POSITION_DIGITS);
    lift(setup, DISC_BACK);
    setup.doc.undo();
    expect(faceCount(setup)).toBe(1);
    expect(setup.doc.canUndo).toBe(false);
  });

  it('pulls a wall of an open shape either way', () => {
    for (const x of [2, 0.5]) {
      const setup = wallSetup();
      dragBetween(setup, ON_WALL, [x, 0.4, 0.4]);
      const { origin } = worldFacePlane(setup.doc.scene, setup.objectId, setup.wallId);
      expect(origin[0]).toBeCloseTo(x, POSITION_DIGITS);
    }
  });

  it('does not snap to the end that it moves', () => {
    const setup = boxSetup({ snapToGrid: false });
    const feedback = dragThrough(setup, [ON_RIGHT, PULLED_ONE, [2.02, 0.5, 0.25]]);
    expect(worldPlane(setup, RIGHT_FACE).origin[0]).toBeCloseTo(2.02, 3);
    expect(feedback.status).toBe('Extruded · 1.02 long · no snapping');
  });

  it('does not snap while Shift is down', () => {
    const setup = boxSetup();
    dragBetween(setup, ON_RIGHT, NEAR_GRID, { lift: false });
    expect(worldPlane(setup, RIGHT_FACE).origin[0]).toBeCloseTo(2, POSITION_DIGITS);
    setup.tool.move(penEvent(setup, setup.viewport.toScreen(NEAR_GRID), true, { shift: true }));
    expect(worldPlane(setup, RIGHT_FACE).origin[0]).toBeCloseTo(NEAR_GRID[0], 3);
  });

  it('ignores a second press in the middle of a drag', () => {
    const setup = boxSetup();
    const before = setup.doc.toData();
    dragBetween(setup, ON_RIGHT, PULLED_ONE, { lift: false });
    setup.tool.down(penEvent(setup, setup.viewport.toScreen([0.5, 1, 0.5]), true));
    setup.tool.move(penEvent(setup, setup.viewport.toScreen(PULLED_TWO), true));
    lift(setup, PULLED_TWO);
    expect(faceCount(setup)).toBe(BOX_FACES + SECTION_FACES);
    expect(worldPlane(setup, RIGHT_FACE).origin[0]).toBeCloseTo(3, POSITION_DIGITS);
    setup.doc.undo();
    expectUntouched(setup, before);
  });

  it('shows the line to a point that the end is level with', () => {
    const setup = boxSetup({ snapToGrid: false });
    const levelPoint = [1.8, 0, 2];
    addLineObject(setup.doc, levelPoint, [1.8, 0, 3]);
    const { lines } = dragBetween(setup, ON_RIGHT, [1.8, 0.5, 0.25]);
    expect(lines).toEqual([{ points: [levelPoint, [1.8, 0.5, 0.25]].map((point) => point.map((value) => expect.closeTo(value, POSITION_DIGITS))), style: 'guide' }]);
  });

  it('follows the pen in world space on a turned and scaled object', () => {
    const setup = boxSetup({ snapToGrid: false, snapToPoints: false }, { position: [6, 6, 8], target: [2, 1, 0] });
    setup.doc.edit('Place', (scene) => scene.updateObject(OBJECT, { transform: { translation: [1, 0, 0], rotation: QUARTER_TURN_Y, scale: [2, 2, 2] } }));
    // The front face of the box now looks toward +X, at x = 3.
    const front = setup.doc.scene.shapeOfObject(OBJECT).faces().find(({ id }) => worldPlane(setup, id).normal[0] > 0.9).id;
    dragBetween(setup, [3, 1, -1], [4.5, 1, -1]);
    const { origin, normal } = worldPlane(setup, front);
    expect(origin[0]).toBeCloseTo(4.5, 2);
    expect(normal[0]).toBeCloseTo(1, POSITION_DIGITS);
    // 1.5 m in the world is 0.75 m in an object at twice the size.
    expect(faceBend(setup.doc.scene.shapeOfObject(OBJECT), front).plane.origin[2]).toBeCloseTo(1.75, 2);
  });

  it('waits when the view looks along the pull', () => {
    const setup = boxSetup({}, FAR_TO_THE_RIGHT);
    const before = setup.doc.toData();
    const feedback = dragBetween(setup, ON_RIGHT, [1, 0.9, 0.6]);
    expect(feedback.status.text).toContain('Turn the view');
    expectUntouched(setup, before);
  });

  it('leaves a bent face as it is and lets the document say why', () => {
    const setup = boxSetup();
    setup.doc.edit('Bend', (scene) => movePoints(scene, { objectId: OBJECT, moves: [{ pointId: 7, position: [0.8, 1, 1] }] }));
    const before = setup.doc.toData();
    const feedback = dragBetween(setup, ON_RIGHT, PULLED_ONE);
    expect(setup.doc.toData()).toEqual(before);
    expect(setup.doc.status.message).toBe('This face is bent. Only a flat face can be pulled out.');
    expect(feedback.status).toBe('');
  });
});
