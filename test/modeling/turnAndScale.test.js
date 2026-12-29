// Turning and scaling points with the lines between them, and the two shapes
// that it is for: an arm with a bend, and a branch that gets thinner.
import { describe, expect, it } from 'vitest';
import { CLOSED_LINE_SEGMENTS } from '../../src/core/curves.js';
import { pointIdsOf } from '../../src/doc/shape.js';
import { createScene } from '../../src/doc/scene.js';
import { readScene, writeScene } from '../../src/format/sceneFormat.js';
import { drawLine, offsetPoints, turnAndScalePoints } from '../../src/modeling/edits.js';
import { extrudeFace } from '../../src/modeling/extrude.js';
import { faceBend, isFlatFace } from '../../src/modeling/facePlane.js';
import { faceMiddle, pointsInWorld, pointsWithCurves } from '../../src/modeling/measure.js';
import { circleArea, circleLine, expectSoundShape, solidVolume } from '../cut/cutHelpers.js';
import { sceneFromFile } from '../doc/shapeChecks.js';

const DIGITS = 4;
const X = [1, 0, 0];
const RADIUS = 0.25;
const JOINT_TURNS = 6;
const JOINT_LENGTH = 0.2;
const STEP = Math.PI / 12;

function drawCircle(scene, objectId, middle, across) {
  const { a, b, curve } = circleLine(middle, RADIUS, across);
  return drawLine(scene, { objectId, start: { position: a }, end: { position: b }, curve, segments: CLOSED_LINE_SEGMENTS }).objectId;
}

// One circle at height 0 on its own: { scene, objectId, faceId }.
function circleScene() {
  const scene = createScene();
  const objectId = drawCircle(scene, null, [0, 0, 0], { u: [0, 0, 1], v: X });
  return { scene, objectId, faceId: scene.shapeOfObject(objectId).faces()[0].id };
}

const shapeIn = ({ scene, objectId }) => scene.shapeOfObject(objectId);
const startOf = (made) => pointsWithCurves(shapeIn(made), pointIdsOf(shapeIn(made), shapeIn(made).face(made.faceId)));
const normalOf = (made) => faceBend(shapeIn(made), made.faceId).plane.normal;

function change(made, edit) {
  turnAndScalePoints(made.scene, { objectId: made.objectId, start: startOf(made), center: faceMiddle(shapeIn(made), made.faceId), ...edit });
}

async function expectOneSolid(made) {
  const shape = shapeIn(made);
  expect(shape.connectedPieces()).toHaveLength(1);
  expectSoundShape(shape);
  expect(isFlatFace(shape, made.faceId)).toBe(true);
  const volume = await solidVolume(shape);
  expect(volume).toBeGreaterThan(0);
  const reopened = createScene(readScene(writeScene({ model: made.scene.toData() })).model);
  expect(await solidVolume(reopened.shapeOfObject(made.objectId))).toBeCloseTo(volume, DIGITS);
  return volume;
}

describe('turnAndScalePoints', () => {
  it('turns and halves a closed circle about its middle', () => {
    const made = circleScene();
    change(made, { axis: X, angle: Math.PI / 2, scale: 0.5 });
    const { plane, points } = faceBend(shapeIn(made), made.faceId);
    expect(isFlatFace(shapeIn(made), made.faceId)).toBe(true);
    expect(Math.abs(plane.normal[2])).toBeCloseTo(1, DIGITS);
    for (const point of points) expect(Math.hypot(...point)).toBeCloseTo(RADIUS / 2, DIGITS);
  });

  it('turns open curves with their face, and keeps the walls straight', async () => {
    const made = circleScene();
    extrudeFace(made.scene, { ...made, distance: 1 });
    const before = made.scene.toData();
    const start = startOf(made);
    const center = faceMiddle(shapeIn(made), made.faceId);
    const normal = normalOf(made);
    const turnTo = (angle) => turnAndScalePoints(made.scene, { objectId: made.objectId, start, center, axis: X, angle });
    for (let degrees = 1; degrees <= 45; degrees++) turnTo((degrees * Math.PI) / 180);
    expect(Math.abs(normalOf(made)[1] * normal[1] + normalOf(made)[2] * normal[2])).toBeCloseTo(Math.SQRT1_2, 3);
    // The level sections narrow evenly from a full circle to a tilted one.
    expect(await expectOneSolid(made)).toBeCloseTo((circleArea(RADIUS) * (1 + Math.SQRT1_2)) / 2, 3);
    turnTo(0);
    expect(made.scene.toData()).toEqual(before);
  });

  it('takes a hole along with the outline', () => {
    const scene = sceneFromFile('faceWithHole.json');
    const [{ id: objectId }] = scene.objects();
    const shape = scene.shapeOfObject(objectId);
    const faceId = shape.faces().find(({ loops }) => loops.length > 1).id;
    const pointIds = pointIdsOf(shape, shape.face(faceId));
    const made = { scene, objectId, faceId };
    const center = faceMiddle(shape, faceId);
    const away = () => pointIds.map((id) => Math.hypot(...shape.pointPosition(id).map((value, axis) => value - center[axis])));
    const before = away();
    change(made, { scale: 0.5 });
    away().forEach((value, index) => expect(value).toBeCloseTo(before[index] / 2, DIGITS));
  });

  it('refuses a scale of 0', () => {
    const made = circleScene();
    expect(() => change(made, { scale: 0 })).toThrow('above 0');
  });

  it('finds the balance point of a half circle', () => {
    const scene = createScene();
    const spots = Array.from({ length: 63 }, (_, index) => [0.5 - 0.5 * Math.cos(((index + 1) * Math.PI) / 64), 0.5 * Math.sin(((index + 1) * Math.PI) / 64)]);
    const ends = { start: { position: [0, 0, 0] }, end: { position: X } };
    const { objectId } = drawLine(scene, { objectId: null, ...ends, curve: { type: 'path', n: [0, 0, 1], points: spots }, segments: 64 });
    const middle = { position: [0.5, 0, 0] };
    drawLine(scene, { objectId, start: ends.start, end: middle });
    drawLine(scene, { objectId, start: middle, end: ends.end });
    const shape = scene.shapeOfObject(objectId);
    const [x, y] = faceMiddle(shape, shape.faces()[0].id);
    expect(x).toBeCloseTo(0.5, 3);
    expect(y).toBeCloseTo((4 * 0.5) / (3 * Math.PI), 3);
  });
});

describe('the shapes it is for', () => {
  it('makes an arm that turns by 90 degrees in a joint of short sections', async () => {
    const scene = sceneFromFile('box.json');
    const objectId = 'o2';
    drawCircle(scene, objectId, [1, 0.5, 0.5], { u: [0, 1, 0], v: [0, 0, 1] });
    const made = { scene, objectId, faceId: Math.max(...scene.shapeOfObject(objectId).faces().map(({ id }) => id)) };
    extrudeFace(scene, { ...made, distance: JOINT_LENGTH });
    for (let turn = 0; turn < JOINT_TURNS; turn++) {
      extrudeFace(scene, { ...made, distance: JOINT_LENGTH });
      change(made, { axis: [0, 0, 1], angle: STEP });
    }
    expect(normalOf(made)[1]).toBeCloseTo(1, DIGITS);
    const before = await expectOneSolid(made);
    extrudeFace(scene, { ...made, distance: 1 });
    expect((await expectOneSolid(made)) - before).toBeCloseTo(circleArea(RADIUS), 3);
  });

  it('makes a branch from sections that move aside and get thinner', async () => {
    const made = circleScene();
    extrudeFace(made.scene, { ...made, distance: 1 });
    change(made, { scale: 0.8 });
    for (let round = 0; round < 5; round++) {
      const { pointIds } = extrudeFace(made.scene, { ...made, distance: 0.5 });
      offsetPoints(made.scene, { objectId: made.objectId, points: pointsInWorld(made.scene, made.objectId, pointIds), offset: [0.1, 0, round % 2 ? 0.1 : -0.1] });
      change(made, { scale: 0.8 });
    }
    await expectOneSolid(made);
    const width = Math.max(...faceBend(shapeIn(made), made.faceId).points.map((point) => Math.hypot(...point.map((value, axis) => value - faceMiddle(shapeIn(made), made.faceId)[axis]))));
    expect(width).toBeCloseTo(RADIUS * 0.8 ** 6, 3);
  });
});
