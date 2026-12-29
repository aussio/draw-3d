// Extrude: each pulled face gives one closed solid that looks outward, with
// the volume that its outline and length say.
import { describe, expect, it } from 'vitest';
import { CLOSED_LINE_SEGMENTS, isClosedPath } from '../../src/core/curves.js';
import { createScene } from '../../src/doc/scene.js';
import { readScene, writeScene } from '../../src/format/sceneFormat.js';
import { drawLine, movePoints } from '../../src/modeling/edits.js';
import { extrudeFace } from '../../src/modeling/extrude.js';
import { faceBend, isLoneFace } from '../../src/modeling/measure.js';
import { pieceSolid } from '../../src/modeling/solid.js';
import { circleArea, circleLine, expectSoundShape, loadManifold, solidVolume } from '../cut/cutHelpers.js';
import { sceneFromFile } from '../doc/shapeChecks.js';

// The points of a drawn line round to 4 decimals, which moves the area of a
// circle a little.
const VOLUME_DIGITS = 3;
const POSITION_DIGITS = 6;
const RADIUS = 0.5;
const LENGTH = 2;
const SQUARE = [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]];
const BOX_OBJECT = 'o2';
const ARM_RADIUS = 0.25;
const ARM_LENGTH = 1;

// Draws a circle as one closed line.
function drawCircle(scene, { objectId = null, middle, radius, across }) {
  const { a, b, curve } = circleLine(middle, radius, across);
  return drawLine(scene, { objectId, start: { position: a }, end: { position: b }, curve, segments: CLOSED_LINE_SEGMENTS });
}

// Draws the outline line by line, and returns the last result.
function drawOutline(scene, positions) {
  return positions.reduce(
    (drawn, position, index) => drawLine(scene, { objectId: drawn.objectId, start: { position }, end: { position: positions[(index + 1) % positions.length] } }),
    { objectId: null },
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

// The box with a circle in its side at x = 1.
function boxWithCircle() {
  const scene = sceneFromFile('box.json');
  drawCircle(scene, { objectId: BOX_OBJECT, middle: [1, 0.5, 0.5], radius: ARM_RADIUS, across: { u: [0, 1, 0], v: [0, 0, 1] } });
  return { scene, objectId: BOX_OBJECT, faceId: lastFaceId(scene, BOX_OBJECT) };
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
