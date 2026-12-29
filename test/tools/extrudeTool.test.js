// The Extrude tool: a drag on a flat face pulls it straight out and changes
// the scene live. The whole drag is one undo step, and cancel or a drag back
// to the start leaves no trace of it.
import { describe, expect, it, vi } from 'vitest';
import { errorText } from '../../src/core/statusText.js';
import { drawLine, erase, movePoints } from '../../src/modeling/edits.js';
import { extrudeFace } from '../../src/modeling/extrude.js';
import { faceBend } from '../../src/modeling/facePlane.js';
import { roomBehindFace, worldFacePlane } from '../../src/modeling/measure.js';
import { createExtrudeTool } from '../../src/tools/extrudeTool.js';
import { CLOSED_LINE_SEGMENTS } from '../../src/core/curves.js';
import { circleLine } from '../cut/cutHelpers.js';
import { addLineObject, dragBetween, dragThrough, penEvent, tapAt, toolSetup } from './toolSetup.js';

// The measures work as they are, and the tests can count their calls.
vi.mock('../../src/modeling/measure.js', { spy: true });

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

const WALLS_HINT = errorText('This face already has walls on that side. Use Move instead');
const EDGE_HINT = errorText('This face reaches the edge of its side, so it cannot go in. Use Move for a whole side');
const LOOSE_HINT = errorText('This shape is not part of the side it lies on, so it cannot go in. Erase it, then draw it inside a flat side');
// The user's cube with bent sides. The top of the block in it is a square that
// lies on the top of the cube.
const BENT_CUBE = 'bugs/dent-bent-cube.json';
const BLOCK_LID = 52;
const BLOCK_END = [36, 38, 40, 42];
const ON_BENT_TOP = [0.5, 0.996182, 0.5];
// The middle of the right face, the spots straight behind it, and one far
// past the other side of the box.
const DENT_START = [1, 0.5, 0.5];
const DENT_HALF = [0.5, 0.5, 0.5];
const DENT_PAST_BOX = [-1, 0.5, 0.5];
const DENT_RADIUS = 0.25;
// This view sees the bottom of a dent through the circle.
// The handles of the selected bottom cover its middle in this view, so a second
// drag starts beside it.
const INTO_DENT = { position: [6, 1.5, 1.5], target: DENT_START };
const BEHIND_BOX = { position: [3, 4, -6], target: [1, 1, -1] };
const LIMIT_STATUS = 'Extruded · 0.99 long · stopped before another face';
// Views of the top and of the left side of the box.
const ABOVE_BOX = { position: [3, 5, 4], target: [0.5, 1, 0.5] };
const LEFT_OF_BOX = { position: [-5, 2, 3], target: [0, 0.5, 0.5] };
const TOP_PIT = [[0.2, 1, 0.2], [0.5, 1, 0.2], [0.5, 1, 0.5], [0.2, 1, 0.5]];
// It touches TOP_PIT at one corner.
const TOP_NEIGHBOR = [[0.5, 1, 0.5], [0.8, 1, 0.5], [0.8, 1, 0.8], [0.5, 1, 0.8]];
const TOP_DIAMOND = [[1, 1, 0.5], [0.8, 1, 0.3], [0.6, 1, 0.5], [0.8, 1, 0.7]];
// A circle leaves the box side with a hole and adds its own face. A dent adds
// a wall behind each half of the circle.
const CIRCLED_FACES = BOX_FACES + 1;
const DENTED_FACES = CIRCLED_FACES + 2;

const boxSetup = (settingChanges, camera) => toolSetup('box.json', createExtrudeTool, settingChanges, camera);
const discSetup = () => toolSetup('disc.json', createExtrudeTool);

// The box with a circle on its right face: also { circleId }.
function circleSetup(settingChanges, camera) {
  const setup = boxSetup(settingChanges, camera);
  const { a, b, curve } = circleLine(DENT_START, DENT_RADIUS, { u: [0, 1, 0], v: [0, 0, 1] });
  setup.doc.edit('Draw', (scene) => drawLine(scene, { objectId: OBJECT, start: { position: a }, end: { position: b }, curve, segments: CLOSED_LINE_SEGMENTS }));
  return { ...setup, circleId: lastFaceId(setup.doc.scene) };
}

const lastFaceId = (scene) => Math.max(...scene.shapeOfObject(OBJECT).faces().map((face) => face.id));

const drawTopCircle = (middleX) => (scene) => {
  const { a, b, curve } = circleLine([middleX, 1, 0.5], DENT_RADIUS, { u: [1, 0, 0], v: [0, 0, 1] });
  drawLine(scene, { objectId: OBJECT, start: { position: a }, end: { position: b }, curve, segments: CLOSED_LINE_SEGMENTS });
};
const drawOutline = (positions) => (scene) =>
  positions.forEach((position, index) => drawLine(scene, { objectId: OBJECT, start: { position }, end: { position: positions[(index + 1) % positions.length] } }));

// The box after some edits: also { faceId }, its newest face. The picking
// always gives that face, also where another face lies at the same depth.
function newestFaceSetup(edits, camera) {
  const faceAt = (picking) => (screen) => {
    const picked = picking.faceAt(screen);
    return picked && { ...picked, tag: { ...picked.tag, id: setup.faceId } };
  };
  const setup = toolSetup('box.json', (context) => createExtrudeTool({ ...context, picking: { ...context.picking, faceAt: faceAt(context.picking) } }), {}, camera);
  for (const edit of edits) setup.doc.edit('Draw', edit);
  setup.faceId = lastFaceId(setup.doc.scene);
  return setup;
}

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

  it('does not push a whole side of a solid in, and says so', () => {
    const setup = boxSetup();
    const before = setup.doc.toData();
    const feedback = dragBetween(setup, ON_RIGHT, PUSHED_IN);
    expect(feedback.status).toEqual(EDGE_HINT);
    expect(setup.session.selection).toEqual([]);
    expectUntouched(setup, before);
    dragThrough(setup, [ON_RIGHT, PULLED_ONE, PUSHED_IN]);
    expectUntouched(setup, before);
  });

  it('pushes a circle on a box side in, as one undo step, and cancels', () => {
    const setup = circleSetup();
    const before = setup.doc.toData();
    dragBetween(setup, DENT_START, DENT_HALF, { lift: false });
    expect(faceCount(setup)).toBe(DENTED_FACES);
    setup.tool.cancel();
    expect(setup.doc.toData()).toEqual(before);
    const feedback = dragBetween(setup, DENT_START, DENT_HALF);
    expect(feedback.status).toBe('Extruded · 0.50 long · on the grid');
    expect(worldPlane(setup, setup.circleId).origin[0]).toBeCloseTo(0.5, POSITION_DIGITS);
    setup.doc.undo();
    expect(setup.doc.toData()).toEqual(before);
  });

  it.each([
    ['a circle that touches the edge', [drawTopCircle(0.75)], [0.75, 1, 0.5]],
    ['a circle that stops just short of the edge', [drawTopCircle(0.7491)], [0.75, 1, 0.5]],
    ['a square that touches the edge', [drawOutline(TOP_DIAMOND)], [0.8, 1, 0.5]],
    ['a square that touches another square', [drawOutline(TOP_PIT), drawOutline(TOP_NEIGHBOR)], [0.65, 1, 0.65]],
    [
      'a square that touches a pit',
      [drawOutline(TOP_PIT), (scene) => extrudeFace(scene, { objectId: OBJECT, faceId: lastFaceId(scene), distance: -0.5 }), drawOutline(TOP_NEIGHBOR)],
      [0.65, 1, 0.65],
    ],
  ])('does not push %s into the solid, but pulls it out', (_, edits, start) => {
    const setup = newestFaceSetup(edits, ABOVE_BOX);
    const before = setup.doc.toData();
    const feedback = dragBetween(setup, start, [start[0], -1, start[2]]);
    expect(feedback.status).toEqual(LOOSE_HINT);
    expect(setup.doc.toData()).toEqual(before);
    dragBetween(setup, start, [start[0], 1.5, start[2]]);
    expect(worldPlane(setup, setup.faceId).origin[1]).toBeCloseTo(1.5, POSITION_DIGITS);
  });

  it('does not push a loose square from an old file through a bent side, but pulls it out', () => {
    const setup = toolSetup(BENT_CUBE, createExtrudeTool, {}, ABOVE_BOX);
    setup.doc.edit('Leave the square', (scene) => erase(scene, { objectId: OBJECT, pointIds: BLOCK_END }));
    const before = setup.doc.toData();
    expect(dragBetween(setup, ON_BENT_TOP, [0.5, -1, 0.5]).status).toEqual(LOOSE_HINT);
    expect(setup.doc.toData()).toEqual(before);
    dragBetween(setup, ON_BENT_TOP, [0.5, 1.5, 0.5]);
    expect(worldPlane(setup, BLOCK_LID).origin[1]).toBeCloseTo(1.5, POSITION_DIGITS);
  });

  it('knows where the solid is when a touching face looks into it', () => {
    // A face on its own looks toward +X, and the left side looks toward -X.
    const setup = newestFaceSetup([drawOutline([[0, 0.5, 1], [0, 0.3, 0.8], [0, 0.5, 0.6], [0, 0.7, 0.8]])], LEFT_OF_BOX);
    expect(worldPlane(setup, setup.faceId).normal[0]).toBeCloseTo(1, POSITION_DIGITS);
    const start = [0, 0.5, 0.8];
    expect(dragBetween(setup, start, [2, 0.5, 0.8]).status).toEqual(LOOSE_HINT);
    dragBetween(setup, start, [-0.5, 0.5, 0.8]);
    expect(worldPlane(setup, setup.faceId).origin[0]).toBeCloseTo(-0.5, POSITION_DIGITS);
  });

  it('measures the room once in a drag, and only when the face goes in', () => {
    const setup = circleSetup();
    roomBehindFace.mockClear();
    tapAt(setup, DENT_START);
    dragBetween(setup, DENT_START, [2, 0.5, 0.5], { lift: false });
    setup.tool.cancel();
    expect(roomBehindFace).not.toHaveBeenCalled();
    dragThrough(setup, [DENT_START, [0.75, 0.5, 0.5], [2, 0.5, 0.5], DENT_HALF, DENT_PAST_BOX]);
    expect(roomBehindFace).toHaveBeenCalledTimes(1);
    expect(worldPlane(setup, setup.circleId).origin[0]).toBeCloseTo(0.01, POSITION_DIGITS);
  });

  it('measures the room of the shape before the drag, also when the drag went out first', () => {
    const setup = circleSetup();
    dragThrough(setup, [DENT_START, [2, 0.5, 0.5], DENT_PAST_BOX]);
    expect(worldPlane(setup, setup.circleId).origin[0]).toBeCloseTo(0.01, POSITION_DIGITS);
  });

  it('stops a dent before the far side, and follows the pen back', () => {
    const setup = circleSetup();
    const feedback = dragThrough(setup, [DENT_START, DENT_HALF, DENT_PAST_BOX], { lift: false });
    expect(feedback.status).toBe(LIMIT_STATUS);
    expect(worldPlane(setup, setup.circleId).origin[0]).toBeCloseTo(0.01, POSITION_DIGITS);
    setup.tool.move(penEvent(setup, setup.viewport.toScreen(DENT_HALF), true));
    expect(worldPlane(setup, setup.circleId).origin[0]).toBeCloseTo(0.5, POSITION_DIGITS);
  });

  it('stops at the limit also when the first move is past it, and then has no room left', () => {
    const setup = circleSetup({}, INTO_DENT);
    dragThrough(setup, [DENT_START, DENT_PAST_BOX]);
    expect(worldPlane(setup, setup.circleId).origin[0]).toBeCloseTo(0.01, POSITION_DIGITS);
    const before = setup.doc.toData();
    const feedback = dragBetween(setup, [0.01, 0.3, 0.5], [-1, 0.3, 0.5]);
    expect(feedback.status).toEqual(errorText('There is no room behind this face'));
    expect(setup.doc.toData()).toEqual(before);
  });

  it('makes a dent deeper, but does not pull its bottom back out', () => {
    const setup = circleSetup({ gridSize: 0.25 }, INTO_DENT);
    dragBetween(setup, DENT_START, [0.75, 0.5, 0.5]);
    dragBetween(setup, [0.75, 0.35, 0.65], [0.5, 0.35, 0.65]);
    expect(worldPlane(setup, setup.circleId).origin[0]).toBeCloseTo(0.5, POSITION_DIGITS);
    const before = setup.doc.toData();
    const feedback = dragBetween(setup, [0.5, 0.35, 0.65], [2, 0.35, 0.65]);
    expect(feedback.status).toEqual(WALLS_HINT);
    expect(setup.doc.toData()).toEqual(before);
  });

  it('stops a dent before the far side of a turned and scaled object', () => {
    const setup = circleSetup({}, BEHIND_BOX);
    setup.doc.edit('Place', (scene) => scene.updateObject(OBJECT, { transform: { translation: [0, 0, 1], rotation: QUARTER_TURN_Y, scale: [2, 2, 2] } }));
    const { origin, normal } = worldPlane(setup, setup.circleId);
    const feedback = dragBetween(setup, origin, origin.map((value, axis) => value - 4 * normal[axis]));
    expect(feedback.status).toBe('Extruded · 1.98 long · stopped before another face');
    const end = worldPlane(setup, setup.circleId).origin;
    end.forEach((value, axis) => expect(value).toBeCloseTo(origin[axis] - 1.98 * normal[axis], POSITION_DIGITS));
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

  it('leaves a face that bends a lot as it is and lets the document say why', () => {
    const setup = boxSetup();
    setup.doc.edit('Bend', (scene) => movePoints(scene, { objectId: OBJECT, moves: [{ pointId: 7, position: [0.8, 1, 1] }] }));
    const before = setup.doc.toData();
    const feedback = dragBetween(setup, ON_RIGHT, PULLED_ONE);
    expect(setup.doc.toData()).toEqual(before);
    expect(setup.doc.status.message).toBe('This side is too round to pull out. Pick a side that is flat or bends only a little.');
    expect(feedback.status).toBe('');
  });

  it('pulls a slightly bent side out, and does not push the whole side in', () => {
    const setup = toolSetup(BENT_CUBE, createExtrudeTool, {}, ABOVE_BOX);
    const topId = 22;
    setup.doc.edit('Leave the cube', (scene) => erase(scene, { objectId: OBJECT, pointIds: [27, 28, 30, 32, ...BLOCK_END] }));
    const before = setup.doc.toData();
    const height = worldPlane(setup, topId).origin[1];
    expect(dragBetween(setup, ON_BENT_TOP, [0.5, 0.5, 0.5]).status).toEqual(EDGE_HINT);
    expect(setup.doc.toData()).toEqual(before);
    dragBetween(setup, ON_BENT_TOP, [0.5, 1.5, 0.5]);
    expect(worldPlane(setup, topId).origin[1]).toBeGreaterThan(height + 0.4);
    expect(setup.session.chosenFace).toEqual({ objectId: OBJECT, faceId: topId });
    setup.doc.undo();
    expect(setup.doc.toData()).toEqual(before);
  });
});
