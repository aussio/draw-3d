// What an edit broke in a closed shape: openings, and walls that go through
// each other. As important: nothing is found where nothing broke.
import { readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { findBreaks } from '../../src/modeling/breaks.js';
import { faceCrossings } from '../../src/modeling/crossings.js';
import { drawLine, erase, insertSceneData, joinObjects, movePoints, turnAndScalePoints } from '../../src/modeling/edits.js';
import { extrudeFace } from '../../src/modeling/extrude.js';
import { closedPart } from '../../src/modeling/faceFinding.js';
import { faceBend } from '../../src/modeling/facePlane.js';
import { faceMiddle, pointsWithCurves } from '../../src/modeling/measure.js';
import { shapeOpenings } from '../../src/modeling/openings.js';
import { pointIdsOf } from '../../src/doc/shape.js';
import { sceneFromFile } from '../doc/shapeChecks.js';

// Extrude refuses the round sides of bent-sides.json. With this on, it takes them.
const roundSides = vi.hoisted(() => ({ allowed: false }));
vi.mock('../../src/modeling/facePlane.js', async (importReal) => {
  const real = await importReal();
  const faceBend = (...args) => {
    const bend = real.faceBend(...args);
    return bend && roundSides.allowed ? { ...bend, slight: true } : bend;
  };
  return { ...real, faceBend };
});

const SHAPES = new URL('../shapes/', import.meta.url);
const BOX = 'box.json';
const OBJECT = 'o2';
const LINES_OF_A_SIDE = 4;
const QUARTER_TURN = Math.PI / 2;
const DEGREES = QUARTER_TURN / 90;

const shapeOf = (scene) => scene.shapeOfObject(OBJECT);
const idsOf = (scene, faceId) => pointIdsOf(shapeOf(scene), shapeOf(scene).face(faceId));

// What `edit` broke in the scene: { openingLines, crossings } or null.
function broken(scene, edit) {
  const before = scene.toData().shapes;
  edit(scene);
  const [found = null] = findBreaks({ before, after: scene.toData().shapes });
  return found;
}

function topFace(scene) {
  const shape = shapeOf(scene);
  return shape
    .faces()
    .map(({ id }) => ({ id, height: faceMiddle(shape, id)[1] }))
    .reduce((top, face) => (face.height > top.height ? face : top)).id;
}

function drawLoop(scene, corners) {
  corners.forEach((corner, index) => drawLine(scene, { objectId: OBJECT, start: { position: corner }, end: { position: corners[(index + 1) % corners.length] } }));
}

function squareCorners(from, to, height) {
  return [[from, height, from], [to, height, from], [to, height, to], [from, height, to]];
}

// Turns or resizes a face about its middle, as the handles do.
function changeFace(scene, faceId, change, objectId = OBJECT) {
  const shape = scene.shapeOfObject(objectId);
  turnAndScalePoints(scene, { objectId, start: pointsWithCurves(shape, pointIdsOf(shape, shape.face(faceId))), center: faceMiddle(shape, faceId), ...change });
}

function boxWithFlushSquare() {
  const scene = sceneFromFile(BOX);
  drawLoop(scene, squareCorners(0.3, 0.7, 1));
  const isInTop = ([x, y]) => y === 1 && x > 0 && x < 1;
  const square = shapeOf(scene)
    .faces()
    .find(({ id }) => idsOf(scene, id).every((pointId) => isInTop(shapeOf(scene).pointPosition(pointId))));
  return { scene, square: square.id };
}

describe('openings', () => {
  it('finds the lines around an erased side of a closed box', () => {
    const scene = sceneFromFile(BOX);
    const found = broken(scene, () => erase(scene, { objectId: OBJECT, faceIds: [topFace(scene)] }));
    expect(found.openingLines).toHaveLength(LINES_OF_A_SIDE);
    expect(found.crossings).toEqual([]);
  });

  it('finds nothing when a box that is open already loses another side', () => {
    const scene = sceneFromFile(BOX);
    erase(scene, { objectId: OBJECT, faceIds: [topFace(scene)] });
    expect(broken(scene, () => erase(scene, { objectId: OBJECT, faceIds: [shapeOf(scene).faces()[0].id] }))).toBeNull();
  });

  it('finds nothing in a drawing that is not closed yet, or in a wall drawn on a closed box', () => {
    const scene = sceneFromFile(BOX);
    const flap = [[0, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]];
    expect(broken(scene, () => drawLoop(scene, flap))).toBeNull();
    expect(shapeOpenings(shapeOf(scene)).openingLines.length).toBeGreaterThan(0);
    const apart = squareCorners(3, 4, 0);
    expect(broken(scene, () => drawLoop(scene, apart))).toBeNull();
    const added = shapeOf(scene).points().find(({ position }) => position[0] === 4);
    expect(broken(scene, () => movePoints(scene, { objectId: OBJECT, moves: [{ pointId: added.id, position: [-1, 0, 3] }] }))).toBeNull();
  });
});

describe('walls that go through each other', () => {
  // The turn that a section of this height can take is where the low end of
  // the top, half a box to the side, comes down to its foot.
  it.each([
    [1, 30, false],
    [0.3, 30, false],
    [0.3, 45, true],
    [0.1, 15, true],
  ])('in a section %s high that is tilted by %s degrees: %s', (distance, degrees, crosses) => {
    const scene = sceneFromFile(BOX);
    extrudeFace(scene, { objectId: OBJECT, faceId: topFace(scene), distance });
    const found = broken(scene, () => changeFace(scene, topFace(scene), { axis: [0, 0, 1], angle: degrees * DEGREES }));
    expect(found !== null).toBe(crosses);
  });

  // The square is 0.4 wide on a side of 1.
  it.each([
    [1.2, false],
    [2, false],
    [3.1, true],
  ])('after a flush square grows to %s times its size: %s', (scale, crosses) => {
    const { scene, square } = boxWithFlushSquare();
    const found = broken(scene, () => changeFace(scene, square, { axis: [0, 1, 0], scale }));
    expect(found !== null).toBe(crosses);
  });

  it('after a corner of a box moves out through the far side, and says where', () => {
    const scene = sceneFromFile(BOX);
    const { id } = shapeOf(scene).points().find(({ position }) => position.every((value) => value === 0));
    const found = broken(scene, () => movePoints(scene, { objectId: OBJECT, moves: [{ pointId: id, position: [0.5, 2, 0.5] }] }));
    expect(found.openingLines).toEqual([]);
    expect(found.crossings.length).toBeGreaterThan(0);
    for (const spot of found.crossings.flat()) for (const value of spot) expect(value).toBeGreaterThanOrEqual(0);
  });

  it.each([181, 182, 194, 195])('after round side %i of the bent sides is pulled out', (faceId) => {
    const scene = sceneFromFile('bugs/bent-sides.json');
    const found = broken(scene, () => {
      roundSides.allowed = true;
      extrudeFace(scene, { objectId: OBJECT, faceId, distance: 0.1 });
      roundSides.allowed = false;
    });
    expect(found.openingLines).toEqual([]);
    expect(found.crossings.length).toBeGreaterThan(0);
  });

  it('only once: an edit that leaves an old crossing there finds nothing new', () => {
    const { scene, square } = boxWithFlushSquare();
    changeFace(scene, square, { axis: [0, 1, 0], scale: 3.1 });
    expect(broken(scene, () => changeFace(scene, square, { axis: [0, 1, 0], scale: 1.1 }))).toBeNull();
  });
});

describe('no false alarm', () => {
  const files = readdirSync(SHAPES, { recursive: true }).filter((name) => name.endsWith('.json'));

  it.each(files)('in the closed parts of %s', (name) => {
    const scene = sceneFromFile(name);
    for (const { shape: shapeId } of scene.objects()) {
      if (shapeId === null) continue;
      const shape = scene.shape(shapeId);
      const solids = shape.connectedPieces().map((piece) => closedPart(shape, piece)).filter(Boolean);
      for (const { faceIds } of solids) expect(faceCrossings(shape, faceIds)).toEqual([]);
    }
  });

  // Their new walls lie on bent walls that are already there.
  it.each([
    [106, -0.05],
    [172, 0.1],
    [185, 0.1],
  ])('when slightly bent side %i moves by %s', (faceId, distance) => {
    const scene = sceneFromFile('bugs/bent-sides.json');
    expect(broken(scene, () => extrudeFace(scene, { objectId: OBJECT, faceId, distance }))).toBeNull();
  });

  // The walls next to it then touch each other along a fold.
  it.each([
    ['bugs/bent-sides.json', 74, 0.8],
    ['bugs/bent-sides.json', 74, 1.2],
    ['bugs/empty-cube.json', 383, 1.2],
  ])('in %s when side %i changes to %s times its size', (name, faceId, scale) => {
    const scene = sceneFromFile(name);
    const owner = scene.objects().find(({ shape }) => shape && scene.shape(shape).hasFace(faceId)).id;
    expect(broken(scene, () => changeFace(scene, faceId, { axis: faceBend(scene.shapeOfObject(owner), faceId).plane.normal, scale }, owner))).toBeNull();
  });

  it('when two separate parts in one object overlap', () => {
    const scene = sceneFromFile(BOX);
    expect(broken(scene, () => insertSceneData(scene, { model: scene.toData(), offset: [0.5, 0.5, 0.5] }))).toBeNull();
    const objectIds = scene.objects().map(({ id }) => id);
    expect(broken(scene, () => joinObjects(scene, { objectIds }))).toBeNull();
    expect(shapeOf(scene).connectedPieces()).toHaveLength(2);
  });
});
