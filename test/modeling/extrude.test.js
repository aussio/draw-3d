// Extrude: each pulled face gives one closed solid that looks outward, with
// the volume that its outline and length say.
import { describe, expect, it } from 'vitest';
import { CLOSED_LINE_SEGMENTS, STRAIGHT_CURVE, isClosedPath } from '../../src/core/curves.js';
import { createScene } from '../../src/doc/scene.js';
import { readScene, writeScene } from '../../src/format/sceneFormat.js';
import { drawLine, erase, movePoints } from '../../src/modeling/edits.js';
import { extrudeFace } from '../../src/modeling/extrude.js';
import { isOnClosedSolid } from '../../src/modeling/faceFinding.js';
import { faceBend } from '../../src/modeling/facePlane.js';
import { goesIntoSolidBelow, isLoneFace, linesWithWall, roomBehindFace } from '../../src/modeling/measure.js';
import { pieceSolid } from '../../src/modeling/solid.js';
import { createDocument } from '../../src/app/document.js';
import { SLIGHT_BEND_SHARE } from '../../src/core/tolerances.js';
import { boxDocument, circleArea, circleLine, cutPlansFor, cutWith, expectSoundShape, loadManifold, shapeOf, solidVolume } from '../cut/cutHelpers.js';
import { enclosedVolume, sceneFromFile, sharedLineSigns } from '../doc/shapeChecks.js';

// The points of a drawn line round to 4 decimals, which moves the area of a
// circle a little.
const VOLUME_DIGITS = 3;
const POSITION_DIGITS = 6;
const RADIUS = 0.5;
const LENGTH = 2;
const SQUARE = [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]];
// The lines that stand a wall on the side of the square at x = 1.
const WALL_LINES = [[[1, 0, 0], [1, 1, 0]], [[1, 1, 0], [1, 1, 1]], [[1, 1, 1], [1, 0, 1]]];
// The lines that turn the rest of the floor into a box, once the wall is gone
// from x = 1.
const CLOSING_LINES = [[[0, 0, 0], [0, 1, 0]], [[0, 1, 0], [0, 1, 1]], [[0, 1, 1], [0, 0, 1]], [[0, 1, 0], [1, 1, 0]], [[0, 1, 1], [1, 1, 1]]];
// A cut line right across the front that takes the shorter end off.
const SLICED_LENGTH = 2;
const SLICE_LINE = { a: [SLICED_LENGTH, -0.5, 1], b: [SLICED_LENGTH, 1.5, 1], curve: STRAIGHT_CURVE };
const BOX_OBJECT = 'o2';
const ARM_RADIUS = 0.25;
const ARM_LENGTH = 1;
const DENT_DEPTH = 0.5;
// How far a dent stays from the next face, as in measure.js.
const CLEARANCE = 0.01;
// The middle of the box side at x = 1.
const SIDE_MIDDLE = [1, 0.5, 0.5];
const DENT_SQUARE = [[1, 0.25, 0.25], [1, 0.75, 0.25], [1, 0.75, 0.75], [1, 0.25, 0.75]];
const DENT_SQUARE_AREA = 0.25;
// The user's cube, about 1 m wide, with sides bent by up to 6 mm. In the saved
// file, a block that was pushed through it is still there, as a piece of its own.
const BENT_CUBE = 'bugs/dent-bent-cube.json';
const BENT_TOP = 22;
const BLOCK_POINTS = [27, 28, 30, 32, 36, 38, 40, 42];
const TOP_HEIGHT = 0.996182;
const TOP_SQUARE = [[0.246604, TOP_HEIGHT, 0.23117], [0.246604, TOP_HEIGHT, 0.771055], [0.76407, TOP_HEIGHT, 0.771055], [0.76407, TOP_HEIGHT, 0.23117]];
const TOP_SQUARE_AREA = 0.517466 * 0.539885;

// Draws a circle as one closed line.
function drawCircle(scene, { objectId = null, middle, radius, across }) {
  const { a, b, curve } = circleLine(middle, radius, across);
  return drawLine(scene, { objectId, start: { position: a }, end: { position: b }, curve, segments: CLOSED_LINE_SEGMENTS });
}

// Draws the outline line by line, and returns the last result.
function drawOutline(scene, positions, objectId = null) {
  return positions.reduce(
    (drawn, position, index) => drawLine(scene, { objectId: drawn.objectId, start: { position }, end: { position: positions[(index + 1) % positions.length] } }),
    { objectId },
  );
}

function lastFaceId(scene, objectId) {
  return Math.max(...scene.shapeOfObject(objectId).faces().map((face) => face.id));
}

// A scene with one drawn face: { scene, objectId, faceId }.
function drawnFace(draw) {
  const scene = createScene();
  const { objectId } = draw(scene);
  return { scene, objectId, faceId: lastFaceId(scene, objectId) };
}

const loneCircle = () => drawnFace((scene) => drawCircle(scene, { middle: [0, 0, 0], radius: RADIUS, across: { u: [0, 0, 1], v: [1, 0, 0] } }));
const loneSquare = () => drawnFace((scene) => drawOutline(scene, SQUARE));

// The box with a circle in its side at x = 1. `change(scene)` runs first.
function boxWithCircle({ radius = ARM_RADIUS, change = () => {} } = {}) {
  const scene = sceneFromFile('box.json');
  change(scene);
  drawCircle(scene, { objectId: BOX_OBJECT, middle: SIDE_MIDDLE, radius, across: { u: [0, 1, 0], v: [0, 0, 1] } });
  return { scene, objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT) };
}

function bentCube() {
  const scene = sceneFromFile(BENT_CUBE);
  erase(scene, { objectId: BOX_OBJECT, pointIds: BLOCK_POINTS });
  return scene;
}

// The user's cube with the user's square drawn on its top.
function bentCubeWithSquare() {
  const scene = bentCube();
  drawOutline(scene, TOP_SQUARE, BOX_OBJECT);
  return { scene, objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT) };
}

function roomBehind({ scene, objectId, faceId }) {
  return roomBehindFace(scene.shapeOfObject(objectId), faceId);
}

// Pushes the face in and checks that the box is one solid with a dent of this
// area. A dent that goes through the box can still count as a solid, so this
// also checks that no point is outside the unit box and where the end is.
async function expectDent(made, depth, area, volumeBefore = 1) {
  const { origin } = faceBend(made.scene.shapeOfObject(made.objectId), made.faceId).plane;
  extrudeFace(made.scene, { ...made, distance: -depth });
  await expectSolid(made, volumeBefore - area * depth);
  const shape = made.scene.shapeOfObject(made.objectId);
  for (const { position } of shape.points()) for (const value of position) expect(value >= 0 && value <= 1).toBe(true);
  expect(faceBend(shape, made.faceId).plane.origin[0]).toBeCloseTo(origin[0] - depth, POSITION_DIGITS);
}

function drawStraight(scene, objectId, [from, to]) {
  drawLine(scene, { objectId, start: { position: from }, end: { position: to } });
}

// A floor with one wall on its side at x = 1. The face is the wall.
function drawFloorAndWall(scene) {
  const { objectId } = drawOutline(scene, SQUARE);
  for (const line of WALL_LINES) drawStraight(scene, objectId, line);
  return { objectId, faceId: lastFaceId(scene, objectId) };
}

async function expectSolid({ scene, objectId }, volume) {
  const shape = scene.shapeOfObject(objectId);
  expect(shape.connectedPieces()).toHaveLength(1);
  expectSoundShape(shape);
  expect(await solidVolume(shape)).toBeCloseTo(volume, VOLUME_DIGITS);
}

function normalOf({ scene, objectId, faceId }) {
  return faceBend(scene.shapeOfObject(objectId), faceId).plane.normal;
}

function expectNear(position, expected) {
  position.forEach((value, axis) => expect(value).toBeCloseTo(expected[axis], POSITION_DIGITS));
}

describe('extrudeFace', () => {
  it('pulls a circle into a cylinder with no more pieces round than the circle had', async () => {
    const made = loneCircle();
    const { pointIds } = extrudeFace(made.scene, { ...made, distance: LENGTH });
    await expectSolid(made, circleArea(RADIUS) * LENGTH);
    const shape = made.scene.shapeOfObject(made.objectId);
    expect(pointIds.map((pointId) => shape.pointPosition(pointId)[1])).toEqual([LENGTH, LENGTH]);
    expect(shape.edges().some((edge) => isClosedPath(edge.curve))).toBe(false);
    const endLines = shape.face(made.faceId).loops[0].map((entry) => shape.edge(Math.abs(entry)));
    expect(endLines.reduce((sum, edge) => sum + edge.segments, 0)).toBe(CLOSED_LINE_SEGMENTS);
  });

  it('pulls a square into a box', async () => {
    const made = loneSquare();
    extrudeFace(made.scene, { ...made, distance: LENGTH });
    await expectSolid(made, LENGTH);
    expect(made.scene.shapeOfObject(made.objectId).faces()).toHaveLength(6);
  });

  it('pulls a face with a hole into a solid with a tunnel', async () => {
    const scene = sceneFromFile('faceWithHole.json');
    const { id: objectId } = scene.objects().find((object) => object.shape !== null);
    const shape = scene.shapeOfObject(objectId);
    const { id: faceId } = shape.faces().find((face) => face.loops.length > 1);
    for (const face of shape.faces()) if (face.id !== faceId) shape.removeFace(face.id);
    const { origin, normal } = faceBend(shape, faceId).plane;
    expect(isLoneFace(shape, faceId)).toBe(true);
    const lines = shape.face(faceId).loops.flat().length;
    extrudeFace(scene, { objectId, faceId, distance: LENGTH });
    expect(shape.faces()).toHaveLength(lines + 2);
    expect(shape.face(faceId).loops).toHaveLength(2);
    expectSoundShape(shape);
    const solid = pieceSolid(await loadManifold(), shape, shape.faces().map((face) => face.id));
    expect(solid.volume()).toBeGreaterThan(0);
    expect(solid.genus()).toBe(1);
    solid.delete();
    expectNear(faceBend(shape, faceId).plane.origin, origin.map((value, axis) => value + normal[axis] * LENGTH));
  });

  it('pulls a circle on a box side into an arm, as one solid with the box', async () => {
    const made = boxWithCircle();
    extrudeFace(made.scene, { ...made, distance: ARM_LENGTH });
    await expectSolid(made, 1 + circleArea(ARM_RADIUS) * ARM_LENGTH);
    expect(made.scene.shapeOfObject(BOX_OBJECT).faces()).toHaveLength(9);
  });

  it('turns a lone face around when it goes backward, so the solid looks outward', async () => {
    for (const make of [loneCircle, loneSquare]) {
      const made = make();
      const before = normalOf(made);
      extrudeFace(made.scene, { ...made, distance: -LENGTH });
      await expectSolid(made, (make === loneCircle ? circleArea(RADIUS) : 1) * LENGTH);
      expectNear(normalOf(made), before.map((value) => -value));
    }
  });

  it('keeps every field of the face on both ends', () => {
    const made = loneSquare();
    const shape = made.scene.shapeOfObject(made.objectId);
    const fields = { detail: 4, material: 'm7', backMaterial: 'm8' };
    shape.updateFace(made.faceId, fields);
    extrudeFace(made.scene, { ...made, distance: LENGTH });
    expect(shape.faces().filter((face) => face.material === fields.material)).toEqual([expect.objectContaining(fields), expect.objectContaining(fields)]);
  });

  it('pulls a wall of an open shape either way, with directions that fit its neighbors', () => {
    for (const distance of [LENGTH, -LENGTH]) {
      const made = drawnFace(drawFloorAndWall);
      const before = normalOf(made);
      const shape = made.scene.shapeOfObject(made.objectId);
      expect(isLoneFace(shape, made.faceId)).toBe(false);
      expect(isOnClosedSolid(shape, made.faceId)).toBe(false);
      extrudeFace(made.scene, { ...made, distance });
      // The floor, the wall at its new end and 4 new faces. There is no copy
      // of the wall at the start.
      expect(shape.faces()).toHaveLength(6);
      expectNear(normalOf(made), before);
      for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
    }
  });

  it('pulls a wall against its own direction, and the shape can then be closed and cut', async () => {
    const document = createDocument();
    document.edit('Build', (scene) => {
      const { objectId, faceId } = drawFloorAndWall(scene);
      expect(normalOf({ scene, objectId, faceId })[0]).toBeCloseTo(-1, POSITION_DIGITS);
      extrudeFace(scene, { objectId, faceId, distance: -LENGTH });
      for (const line of CLOSING_LINES) drawStraight(scene, objectId, line);
    });
    const shape = shapeOf(document);
    expect(shape.faces()).toHaveLength(10);
    expectSoundShape(shape);
    expect(enclosedVolume(shape)).toBeCloseTo(1 + LENGTH, VOLUME_DIGITS);
    const { plans } = await cutWith(document, cutPlansFor(document), [SLICE_LINE]);
    expect(plans).toHaveLength(1);
    expectSoundShape(shapeOf(document));
    expect(await solidVolume(shapeOf(document))).toBeCloseTo(SLICED_LENGTH, VOLUME_DIGITS);
  });

  it('adds a second section to an end that moved', async () => {
    const made = loneCircle();
    const { pointIds } = extrudeFace(made.scene, { ...made, distance: LENGTH });
    const shape = made.scene.shapeOfObject(made.objectId);
    const moves = pointIds.map((pointId) => {
      const [x, y, z] = shape.pointPosition(pointId);
      return { pointId, position: [x + RADIUS, y, z] };
    });
    movePoints(made.scene, { objectId: made.objectId, moves });
    extrudeFace(made.scene, { ...made, distance: LENGTH });
    // A leaning section has the same volume as a straight one of its height.
    await expectSolid(made, circleArea(RADIUS) * LENGTH * 2);
  });

  it('opens again from a file', () => {
    const made = loneCircle();
    extrudeFace(made.scene, { ...made, distance: LENGTH });
    const model = made.scene.toData();
    expect(readScene(writeScene({ model })).model.shapes).toEqual(model.shapes);
  });

  it('refuses a bent face and changes nothing', () => {
    const made = loneSquare();
    const shape = made.scene.shapeOfObject(made.objectId);
    const [corner] = shape.points();
    movePoints(made.scene, { objectId: made.objectId, moves: [{ pointId: corner.id, position: [0, 1, 0] }] });
    const before = shape.toData();
    expect(() => extrudeFace(made.scene, { ...made, distance: LENGTH })).toThrow('This face is bent. Only a flat face can be pulled out.');
    expect(shape.toData()).toBe(before);
  });
});

describe('dents', () => {
  it('pushes a circle and a square on a box side in', async () => {
    await expectDent(boxWithCircle(), DENT_DEPTH, circleArea(ARM_RADIUS));
    const scene = sceneFromFile('box.json');
    drawOutline(scene, DENT_SQUARE, BOX_OBJECT);
    await expectDent({ scene, objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT) }, DENT_DEPTH, DENT_SQUARE_AREA);
  });

  it('pushes a ring in and leaves its middle standing', async () => {
    const outer = 0.4;
    const { scene, objectId } = boxWithCircle({ radius: outer });
    drawCircle(scene, { objectId, middle: SIDE_MIDDLE, radius: ARM_RADIUS, across: { u: [0, 1, 0], v: [0, 0, 1] } });
    // The ring is the one face whose outline is a closed line and that has a hole.
    const ring = scene.shapeOfObject(objectId).faces().find((face) => face.loops.length === 2 && face.loops[0].length === 1);
    const made = { scene, objectId, faceId: ring.id };
    expect(roomBehind(made)).toBeCloseTo(1 - CLEARANCE, POSITION_DIGITS);
    await expectDent(made, DENT_DEPTH, circleArea(outer) - circleArea(ARM_RADIUS));
  });

  it('has room up to the far side, and a dent that deep stays inside', async () => {
    const made = boxWithCircle();
    const room = roomBehind(made);
    expect(room).toBeCloseTo(1 - CLEARANCE, POSITION_DIGITS);
    await expectDent(made, room, circleArea(ARM_RADIUS));
    expect(roomBehind(made)).toBeCloseTo(0, POSITION_DIGITS);
  });

  it('has room up to the wall of an older dent that crosses its way', async () => {
    const pit = [[0.3, 1, 0.3], [0.3, 1, 0.7], [0.6, 1, 0.7], [0.6, 1, 0.3]];
    const pitDepth = 0.8;
    const made = boxWithCircle({
      change: (scene) => {
        drawOutline(scene, pit, BOX_OBJECT);
        extrudeFace(scene, { objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT), distance: -pitDepth });
      },
    });
    const room = roomBehind(made);
    expect(room).toBeCloseTo(0.4 - CLEARANCE, POSITION_DIGITS);
    await expectDent(made, room, circleArea(ARM_RADIUS), 1 - 0.3 * 0.4 * pitDepth);
  });

  it('has room up to a narrow part that crosses behind one side of a square', () => {
    const pit = [[0.3, 1, 0.45], [0.3, 1, 0.55], [0.6, 1, 0.55], [0.6, 1, 0.45]];
    const scene = sceneFromFile('box.json');
    drawOutline(scene, pit, BOX_OBJECT);
    extrudeFace(scene, { objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT), distance: -0.8 });
    drawOutline(scene, DENT_SQUARE, BOX_OBJECT);
    expect(roomBehind({ scene, objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT) })).toBeCloseTo(0.4 - CLEARANCE, POSITION_DIGITS);
  });

  it('has room up to a ridge that crosses behind the face between its corners', () => {
    const scene = sceneFromFile('box.json');
    const ridge = [[0.42, 0.1, 1], [0.58, 0.1, 1], [0.5, 0.4, 1]];
    drawOutline(scene, ridge, BOX_OBJECT);
    extrudeFace(scene, { objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT), distance: -0.9 });
    drawOutline(scene, [[0.25, 1, 0.3], [0.8, 1, 0.3], [0.8, 1, 0.7], [0.25, 1, 0.7]], BOX_OBJECT);
    expect(roomBehind({ scene, objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT) })).toBeCloseTo(0.6 - CLEARANCE, POSITION_DIGITS);
  });

  it('has no room where the side next to the face slopes under it', () => {
    // The side at x = 1 now leans out so far that it passes 1 mm below the
    // square, which stops 3 mm short of the edge.
    const lean = { 0: 0.05, 1: 4 };
    const scene = sceneFromFile('box.json');
    const side = scene.shapeOfObject(BOX_OBJECT).points().filter(({ position: [x] }) => x === 1);
    movePoints(scene, { objectId: BOX_OBJECT, moves: side.map(({ id, position: [, y, z] }) => ({ pointId: id, position: [lean[y], y, z] })) });
    drawOutline(scene, [[3.5, 1, 0.3], [3.997, 1, 0.3], [3.997, 1, 0.7], [3.5, 1, 0.7]], BOX_OBJECT);
    expect(roomBehind({ scene, objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT) })).toBe(0);
  });

  it('lets a face that touches the edge of an open floor go either way', () => {
    const scene = createScene();
    const { objectId } = drawOutline(scene, SQUARE);
    drawOutline(scene, [[0, 0, 0.5], [0.2, 0, 0.3], [0.4, 0, 0.5], [0.2, 0, 0.7]], objectId);
    const shape = scene.shapeOfObject(objectId);
    const faceId = lastFaceId(scene, objectId);
    expect(isLoneFace(shape, faceId)).toBe(true);
    expect([1, -1].map((side) => goesIntoSolidBelow(shape, faceId, side))).toEqual([false, false]);
  });

  it('does not count a face of another piece as in the way', () => {
    const scene = sceneFromFile('box.json');
    drawOutline(scene, DENT_SQUARE.map(([, y, z]) => [0.5, y, z]), BOX_OBJECT);
    expect(scene.shapeOfObject(BOX_OBJECT).connectedPieces().filter(({ faceIds }) => faceIds.length)).toHaveLength(2);
    drawCircle(scene, { objectId: BOX_OBJECT, middle: SIDE_MIDDLE, radius: ARM_RADIUS, across: { u: [0, 1, 0], v: [0, 0, 1] } });
    expect(roomBehind({ scene, objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT) })).toBeCloseTo(1 - CLEARANCE, POSITION_DIGITS);
  });

  it('has room up to a small part behind the middle of a large face', async () => {
    const small = 0.05;
    const smallDepth = 0.6;
    const made = boxWithCircle({
      radius: 0.4,
      change: (scene) => {
        drawCircle(scene, { objectId: BOX_OBJECT, middle: [0, 0.5, 0.5], radius: small, across: { u: [0, 1, 0], v: [0, 0, 1] } });
        extrudeFace(scene, { objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT), distance: -smallDepth });
      },
    });
    const room = roomBehind(made);
    expect(room).toBeCloseTo(1 - smallDepth - CLEARANCE, POSITION_DIGITS);
    await expectDent(made, room, circleArea(0.4), 1 - circleArea(small) * smallDepth);
  });

  it('has room up to the nearest spot of a sloped far side', async () => {
    const made = boxWithCircle({
      change: (scene) => {
        const top = scene.shapeOfObject(BOX_OBJECT).points().filter(({ position: [x, y] }) => x === 0 && y === 1);
        movePoints(scene, { objectId: BOX_OBJECT, moves: top.map(({ id, position }) => ({ pointId: id, position: [0.5, 1, position[2]] })) });
      },
    });
    // The far side is at x = 0.375 behind the top of the circle.
    const room = roomBehind(made);
    expect(room).toBeCloseTo(0.625 - CLEARANCE, POSITION_DIGITS);
    await expectDent(made, room, circleArea(ARM_RADIUS), 0.75);
  });

  it('finds walls behind a box side, and in front of the bottom of a dent', async () => {
    const box = sceneFromFile('box.json').shapeOfObject(BOX_OBJECT);
    for (const { id } of box.faces()) expect([1, -1].map((side) => linesWithWall(box, id, side).length)).toEqual([0, 4]);
    const made = boxWithCircle();
    const shape = made.scene.shapeOfObject(BOX_OBJECT);
    const wallCounts = () => [1, -1].map((side) => linesWithWall(shape, made.faceId, side).length);
    expect(wallCounts()).toEqual([0, 0]);
    await expectDent(made, DENT_DEPTH, circleArea(ARM_RADIUS));
    expect(wallCounts()).toEqual([2, 0]);
    // The bottom can go deeper.
    await expectDent(made, ARM_RADIUS, circleArea(ARM_RADIUS), 1 - circleArea(ARM_RADIUS) * DENT_DEPTH);
  });

  it('finds the round walls of a dent that is much less deep than it is wide', () => {
    const made = boxWithCircle();
    extrudeFace(made.scene, { ...made, distance: -0.05 });
    expect(linesWithWall(made.scene.shapeOfObject(BOX_OBJECT), made.faceId, 1)).toHaveLength(2);
  });

  it('leaves a solid that Cut can cut through the dent', async () => {
    const document = boxDocument();
    const objectId = document.scene.objects()[0].id;
    document.edit('Dent', (scene) => {
      drawCircle(scene, { objectId, middle: SIDE_MIDDLE, radius: ARM_RADIUS, across: { u: [0, 1, 0], v: [0, 0, 1] } });
      extrudeFace(scene, { objectId, faceId: lastFaceId(scene, objectId), distance: -DENT_DEPTH });
    });
    const kept = 0.75;
    const { plans } = await cutWith(document, cutPlansFor(document), [{ a: [kept, 0, 1], b: [kept, 1, 1], curve: STRAIGHT_CURVE }]);
    expect(plans).toHaveLength(1);
    expectSoundShape(shapeOf(document));
    expect(await solidVolume(shapeOf(document))).toBeCloseTo(kept - circleArea(ARM_RADIUS) * (DENT_DEPTH - (1 - kept)), VOLUME_DIGITS);
  });
});

describe('sides that bend a little', () => {
  it('makes a square on the side a part of it, and a lost line makes the side whole again', () => {
    const { scene, faceId } = bentCubeWithSquare();
    const shape = scene.shapeOfObject(BOX_OBJECT);
    expect(shape.face(BENT_TOP).loops).toHaveLength(2);
    expect(shape.connectedPieces()).toHaveLength(1);
    expect(faceBend(shape, faceId).bend).toBe(0);
    expect([1, -1].map((side) => linesWithWall(shape, faceId, side))).toEqual([[], []]);
    erase(scene, { objectId: BOX_OBJECT, edgeIds: [Math.abs(shape.face(faceId).loops[0][0])] });
    expect(shape.face(BENT_TOP).loops).toHaveLength(1);
    expect(shape.faces()).toHaveLength(6);
  });

  it('pushes the square in up to the far side, and the file opens again', async () => {
    const made = bentCubeWithSquare();
    const shape = made.scene.shapeOfObject(BOX_OBJECT);
    const before = await solidVolume(shape);
    const room = roomBehind(made);
    // The bottom is bent too, so its nearest spot is not at y = 0.
    expect(Math.abs(room - (TOP_HEIGHT - CLEARANCE))).toBeLessThan(CLEARANCE);
    extrudeFace(made.scene, { ...made, distance: -room });
    await expectSolid(made, before - TOP_SQUARE_AREA * room);
    const saved = createScene(readScene(writeScene({ model: made.scene.toData() })).model);
    await expectSolid({ scene: saved, objectId: BOX_OBJECT }, before - TOP_SQUARE_AREA * room);
  });

  it('pulls the square out as one solid with the side', async () => {
    const made = bentCubeWithSquare();
    const before = await solidVolume(made.scene.shapeOfObject(BOX_OBJECT));
    extrudeFace(made.scene, { ...made, distance: ARM_LENGTH });
    await expectSolid(made, before + TOP_SQUARE_AREA * ARM_LENGTH);
  });

  it('leaves a solid that Cut can cut through the dent', async () => {
    const document = createDocument();
    document.replace('Open', { model: bentCube().toData() });
    document.edit('Dent', (scene) => {
      drawOutline(scene, TOP_SQUARE, BOX_OBJECT);
      extrudeFace(scene, { objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT), distance: -DENT_DEPTH });
    });
    const before = await solidVolume(shapeOf(document));
    const { plans } = await cutWith(document, cutPlansFor(document), [{ a: [0.5, -0.1, 1], b: [0.5, 1.1, 1], curve: STRAIGHT_CURVE }]);
    expect(plans).toHaveLength(1);
    expectSoundShape(shapeOf(document));
    // The cut takes about half of the cube with its dent.
    expect(await solidVolume(shapeOf(document))).toBeCloseTo(before / 2, 1);
  });

  it('knows that the solid is below a loose square that is as far off the side as the side bends', () => {
    const sidesInto = (height) => {
      const scene = bentCube();
      drawOutline(scene, TOP_SQUARE.map(([x, , z]) => [x, height, z]), BOX_OBJECT);
      const faceId = lastFaceId(scene, BOX_OBJECT);
      expect(scene.shapeOfObject(BOX_OBJECT).face(BENT_TOP).loops).toHaveLength(1);
      return [1, -1].filter((side) => goesIntoSolidBelow(scene.shapeOfObject(BOX_OBJECT), faceId, side));
    };
    expect(sidesInto(TOP_HEIGHT + 0.004)).toHaveLength(1);
    expect(sidesInto(TOP_HEIGHT - 0.004)).toHaveLength(1);
    expect(sidesInto(TOP_HEIGHT + 0.02)).toEqual([]);
  });

  it('keeps an outline on a really curved side apart, and knows that the solid is below it', () => {
    const scene = bentCube();
    const shape = scene.shapeOfObject(BOX_OBJECT);
    for (const entry of shape.face(BENT_TOP).loops[0]) {
      const { id, curve } = shape.edge(Math.abs(entry));
      shape.updateEdge(id, { curve: { ...curve, points: curve.points.map(([along, side]) => [along, side * 10]) } });
    }
    const { plane, share } = faceBend(shape, BENT_TOP);
    expect(share).toBeGreaterThan(SLIGHT_BEND_SHARE);
    drawOutline(scene, TOP_SQUARE.map(([x, , z]) => [x, plane.origin[1], z]), BOX_OBJECT);
    const faceId = lastFaceId(scene, BOX_OBJECT);
    expect(shape.face(BENT_TOP).loops).toHaveLength(1);
    const down = Math.sign(-faceBend(shape, faceId).plane.normal[1]);
    expect([down, -down].map((side) => goesIntoSolidBelow(shape, faceId, side))).toEqual([true, false]);
  });
});
