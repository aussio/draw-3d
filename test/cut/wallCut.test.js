// Cuts in a wall that is not a side of a closed solid: a lone face, a wall of
// a box with no lid, and a loose face next to a solid.
import { Triangle, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { linePoints } from '../../src/doc/linePath.js';
import { meshFace } from '../../src/mesh/meshing.js';
import { drawLine, erase } from '../../src/modeling/edits.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { boxDocument, circleArea, circleLine, counts, cutPlansFor, cutWith, shapeOf } from './cutHelpers.js';

const AREA_DIGITS = 5;
// A mesh follows a drawn line in even steps, so a line that splits changes its
// area a little. Lines that wobble are only roughly the straight ones.
const CURVE_AREA_DIGITS = 3;
const ROUGH_AREA_DIGITS = 1;
const WOBBLE = 0.01;
const WALL_KEEPS = 'Cut cannot take that part out of this open wall.';
const WALL_WHOLE = 'The cut lines do not close off a part of this open wall.';
const WALL_BENDS = 'This open wall bends a little. Cut works on an open wall only when it is perfectly flat.';
const RADIUS = 0.2;
// The front of the box is the plane z = 1, and the lid is y = 1.
const FRONT_CIRCLE = circleLine([0.5, 0.5, 1], RADIUS);
// A notch in the top edge of the front, 0.2 m wide and 0.3 m deep.
const FRONT_NOTCH = [
  { a: [0.4, 1, 1], b: [0.4, 0.7, 1] },
  { a: [0.4, 0.7, 1], b: [0.6, 0.7, 1] },
  { a: [0.6, 0.7, 1], b: [0.6, 1, 1] },
];
const NOTCH_AREA = 0.06;

// A square metre on the plane z = 1, as one face.
function squareDocument() {
  const document = createDocument();
  document.edit('Square', (scene) => {
    const { objectId } = drawLine(scene, { start: { position: [0, 0, 1] }, end: { position: [1, 0, 1] } });
    for (const [a, b] of [[[1, 0, 1], [1, 1, 1]], [[1, 1, 1], [0, 1, 1]], [[0, 1, 1], [0, 0, 1]]]) draw(scene, objectId, a, b);
  });
  return document;
}

function draw(scene, objectId, a, b) {
  return drawLine(scene, { objectId, start: { position: a }, end: { position: b } });
}

const isOnPlane = (shape, axis, value) => (face) => face.loops.every((loop) => loop.every((entry) => linePoints(shape, shape.edge(Math.abs(entry))).every((point) => Math.abs(point[axis] - value) < 0.05)));
const frontFaces = (shape) => shape.faces().filter(isOnPlane(shape, 2, 1));

// A box with no lid.
function openBox(options) {
  const document = boxDocument(options);
  document.edit('Take the lid off', (scene) => {
    const shape = shapeOf(document);
    erase(scene, { objectId: scene.objects()[0].id, faceIds: shape.faces().filter(isOnPlane(shape, 1, 1)).map((face) => face.id) });
  });
  return document;
}

function triangleArea(positions) {
  const points = Array.from({ length: positions.length / 3 }, (_, index) => new Vector3().fromArray(positions, index * 3));
  let area = 0;
  for (let at = 0; at < points.length; at += 3) area += new Triangle(points[at], points[at + 1], points[at + 2]).getArea();
  return area;
}

function areaOf(shape, faces) {
  return faces.reduce((sum, face) => {
    const { positions, indices } = meshFace(shape, face);
    return sum + triangleArea(indices.flatMap((index) => positions.slice(index * 3, index * 3 + 3)));
  }, 0);
}

const frontArea = (document) => areaOf(shapeOf(document), frontFaces(shapeOf(document)));

// The faces off the front with their sizes. A cut can add a point to a line
// they share with the front, but they stay where they are.
function otherFaces(document) {
  const shape = shapeOf(document);
  const front = new Set(frontFaces(shape));
  return shape
    .faces()
    .filter((face) => !front.has(face))
    .map((face) => `${face.id}: ${areaOf(shape, [face]).toFixed(AREA_DIGITS)}`);
}

function expectNoLeftovers(shape) {
  for (const edge of shape.edges()) expect(shape.facesUsingEdge(edge.id).length).toBeGreaterThan(0);
  for (const point of shape.points()) expect(shape.edgesAt(point.id).length).toBeGreaterThan(0);
}

// Cuts the front and checks what goes against the preview, the used cut lines
// and undo.
async function expectWallCut(document, cutLines, area, { cleanUp = true, digits = AREA_DIGITS } = {}) {
  const before = frontArea(document);
  const others = otherFaces(document);
  const plans = cutPlansFor(document);
  document.edit('Cut lines', (scene, cuts) => cuts.push(...structuredClone(cutLines)));
  const start = document.toData();
  const found = await cutWith(document, plans, [], { cleanUp });
  expect(found.problem).toBeNull();
  expect(found.plans).toHaveLength(1);
  expect(document.status.error).toBeNull();
  expect(triangleArea(found.plans[0].removedTriangles)).toBeCloseTo(area, digits);
  expect(before - frontArea(document)).toBeCloseTo(triangleArea(found.plans[0].removedTriangles), CURVE_AREA_DIGITS);
  expect(otherFaces(document)).toEqual(others);
  const end = document.toData();
  document.undo();
  expect(document.toData()).toEqual(start);
  document.redo();
  expect(document.toData()).toEqual(end);
  return found.plans[0];
}

describe('a cut in a lone face', () => {
  it('leaves a hole with no face in it inside a circle', async () => {
    const document = squareDocument();
    await expectWallCut(document, [FRONT_CIRCLE], circleArea(RADIUS));
    const shape = shapeOf(document);
    expect(counts(shape)).toEqual([5, 5, 1]);
    expect(shape.faces()[0].loops).toHaveLength(2);
    expect(document.cuts()).toEqual([]);
    expectNoLeftovers(shape);
  });

  it('takes the smaller side of a line from edge to edge', async () => {
    const document = squareDocument();
    await expectWallCut(document, [{ a: [0.3, 0, 1], b: [0.3, 1, 1] }], 0.3);
    expect(counts(shapeOf(document))).toEqual([4, 4, 1]);
    expectNoLeftovers(shapeOf(document));
  });

  it('takes a notch at the edge and keeps its sides straight', async () => {
    const document = squareDocument();
    await expectWallCut(document, FRONT_NOTCH, NOTCH_AREA);
    expect(counts(shapeOf(document))).toEqual([8, 8, 1]);
    expect(shapeOf(document).edges().every((edge) => edge.curve.type === 'line')).toBe(true);
  });

  it('takes a notch between lines that run past each other and past the edge', async () => {
    const document = squareDocument();
    const lines = [
      { a: [0.3, 1.5, 1], b: [0.3, 0.5, 1] },
      { a: [-0.5, 0.6, 1], b: [0.5, 0.6, 1] },
    ];
    await expectWallCut(document, lines, 0.12);
    expect(counts(shapeOf(document))).toEqual([6, 6, 1]);
    expect(document.cuts()).toEqual([]);
    expectNoLeftovers(shapeOf(document));
  });

  it('keeps the biggest part between two lines that cross', async () => {
    const document = squareDocument();
    const lines = [
      { a: [0.3, -0.5, 1], b: [0.3, 1.5, 1] },
      { a: [-0.5, 0.4, 1], b: [1.5, 0.4, 1] },
    ];
    await expectWallCut(document, lines, 1 - 0.7 * 0.6);
    expect(counts(shapeOf(document))).toEqual([4, 4, 1]);
  });

  it('takes the part of a circle inside the edge as one curved line', async () => {
    const document = squareDocument();
    await expectWallCut(document, [circleLine([1, 0.5, 1], RADIUS)], circleArea(RADIUS) / 2);
    expect(counts(shapeOf(document))).toEqual([6, 6, 1]);
  });

  it('takes a circle and both parts of it when a line runs through it', async () => {
    const document = squareDocument();
    await expectWallCut(document, [FRONT_CIRCLE, { a: [0.2, 0.55, 1], b: [0.8, 0.55, 1] }], circleArea(RADIUS), { digits: CURVE_AREA_DIGITS });
    expect(shapeOf(document).faces()).toHaveLength(1);
    expectNoLeftovers(shapeOf(document));
  });

  it('takes a circle and the smaller side of a line that runs through it', async () => {
    const document = squareDocument();
    const lines = [circleLine([0.4, 0.5, 1], RADIUS), { a: [0.4, -0.5, 1], b: [0.4, 1.5, 1] }];
    await expectWallCut(document, lines, 0.4 + circleArea(RADIUS) / 2, { digits: CURVE_AREA_DIGITS });
    expect(shapeOf(document).faces()).toHaveLength(1);
    expectNoLeftovers(shapeOf(document));
  });

  it('takes a square of four lines that sits free inside the face', async () => {
    const document = squareDocument();
    const corners = [[0.3, 0.3, 1], [0.6, 0.3, 1], [0.6, 0.6, 1], [0.3, 0.6, 1]];
    await expectWallCut(document, corners.map((a, index) => ({ a, b: corners[(index + 1) % corners.length] })), 0.09);
    expect(counts(shapeOf(document))).toEqual([8, 8, 1]);
  });

  it('counts a line that wobbles along the edge as the edge', async () => {
    const document = squareDocument();
    const wobbly = { a: [0.2, 1, 1], b: [0.8, 1, 1], curve: { type: 'path', n: [0, 0, 1], points: [[0.3, 0.008], [0.6, -0.008]] } };
    const lines = [{ a: [0.2, 1, 1], b: [0.2, 0.7, 1] }, { a: [0.2, 0.7, 1], b: [0.8, 0.7, 1] }, { a: [0.8, 0.7, 1], b: [0.8, 1, 1] }, wobbly];
    await expectWallCut(document, lines, 0.18);
    expect(document.cuts()).toEqual([]);
    expect(counts(shapeOf(document))).toEqual([8, 8, 1]);
  });

  it('cuts across two faces on one plane', async () => {
    const document = squareDocument();
    document.edit('Split', (scene) => draw(scene, scene.objects()[0].id, [0.5, 0, 1], [0.5, 1, 1]));
    expect(shapeOf(document).faces()).toHaveLength(2);
    await expectWallCut(document, [FRONT_CIRCLE], circleArea(RADIUS), { digits: CURVE_AREA_DIGITS });
    expect(shapeOf(document).faces()).toHaveLength(2);
    expectNoLeftovers(shapeOf(document));
  });

  it('takes a whole face that the outline goes round', async () => {
    const document = squareDocument();
    document.edit('Split', (scene) => {
      const objectId = scene.objects()[0].id;
      const corners = [[0.45, 0.45, 1], [0.55, 0.45, 1], [0.55, 0.55, 1], [0.45, 0.55, 1]];
      corners.forEach((a, index) => draw(scene, objectId, a, corners[(index + 1) % corners.length]));
    });
    expect(shapeOf(document).faces()).toHaveLength(2);
    await expectWallCut(document, [FRONT_CIRCLE], circleArea(RADIUS));
    expect(counts(shapeOf(document))).toEqual([5, 5, 1]);
  });

  it('cuts the same face again and again', async () => {
    const document = squareDocument();
    await expectWallCut(document, [FRONT_CIRCLE], circleArea(RADIUS));
    await expectWallCut(document, [circleLine([0.15, 0.15, 1], 0.1)], circleArea(0.1));
    await expectWallCut(document, [{ a: [-0.5, 0.9, 1], b: [1.5, 0.9, 1] }], 0.1);
    expect(shapeOf(document).faces()).toHaveLength(1);
    expect(shapeOf(document).faces()[0].loops).toHaveLength(3);
  });

  it('takes a new circle that goes round an old hole', async () => {
    const document = squareDocument();
    await expectWallCut(document, [FRONT_CIRCLE], circleArea(RADIUS));
    await expectWallCut(document, [circleLine([0.5, 0.5, 1], 0.4)], circleArea(0.4) - circleArea(RADIUS));
    expect(counts(shapeOf(document))).toEqual([5, 5, 1]);
  });

  it('makes an old hole bigger where a new circle crosses it', async () => {
    const document = squareDocument();
    const corners = [[0.3, 0.3, 1], [0.6, 0.3, 1], [0.6, 0.6, 1], [0.3, 0.6, 1]];
    await expectWallCut(document, corners.map((a, index) => ({ a, b: corners[(index + 1) % corners.length] })), 0.09);
    await expectWallCut(document, [circleLine([0.6, 0.45, 1], 0.1)], circleArea(0.1) / 2);
    expect(shapeOf(document).faces()[0].loops).toHaveLength(2);
    expectNoLeftovers(shapeOf(document));
  });

  it('says why when the whole face would go', async () => {
    const document = squareDocument();
    const found = await cutWith(document, cutPlansFor(document), [circleLine([0.5, 0.5, 1], 2)]);
    expect(found).toMatchObject({ plans: [], problem: WALL_KEEPS });
  });

  it('keeps the old line when a curved line joins its two ends', async () => {
    const document = squareDocument();
    const dip = { a: [0, 1, 1], b: [1, 1, 1], curve: { type: 'path', n: [0, 0, 1], points: [[0.25, -0.2], [0.75, -0.2]] } };
    await expectWallCut(document, [dip], 0.15, { digits: ROUGH_AREA_DIGITS });
    expect(counts(shapeOf(document))).toEqual([4, 4, 1]);
  });

  it('works on an object that is moved, turned and scaled', async () => {
    const document = squareDocument();
    document.edit('Move', (scene) => {
      // A half turn about y and twice the size: x runs from 3 to 1, and z = 1
      // goes to z = -2.
      scene.updateObject(scene.objects()[0].id, { transform: { translation: [3, 0, 0], rotation: [0, 1, 0, 0], scale: [2, 2, 2] } });
    });
    const plans = cutPlansFor(document);
    const found = await cutWith(document, plans, [circleLine([2, 1, -2], 2 * RADIUS)], { cleanUp: true });
    expect(triangleArea(found.plans[0].removedTriangles)).toBeCloseTo(circleArea(2 * RADIUS), AREA_DIGITS);
    expect(frontArea(document)).toBeCloseTo(1 - circleArea(RADIUS), AREA_DIGITS);
  });
});

describe('a cut in one wall of a box with no lid', () => {
  it('makes a hole in that wall only', async () => {
    const document = openBox();
    const before = shapeOf(document).toData();
    await expectWallCut(document, [FRONT_CIRCLE], circleArea(RADIUS));
    const after = shapeOf(document).toData();
    const [front] = frontFaces(shapeOf(document));
    expect(front.loops).toHaveLength(2);
    expect(after.faces.filter((face) => face.id !== front.id)).toEqual(before.faces.filter((face) => face.id !== front.id));
    expect(after.points.slice(0, before.points.length)).toEqual(before.points);
  });

  it.each([true, false])('takes a whole wall inside the outline, with clean up %s', async (cleanUp) => {
    const document = openBox();
    await expectWallCut(document, [circleLine([0.5, 0.5, 1], 2)], 1, { cleanUp });
    expect(counts(shapeOf(document))).toEqual([8, 11, 4]);
  });

  it.each([true, false])('takes a notch in the open rim and in the floor edge, with clean up %s', async (cleanUp) => {
    const document = openBox();
    await expectWallCut(document, FRONT_NOTCH, NOTCH_AREA, { cleanUp });
    const atFloor = FRONT_NOTCH.map(({ a, b }) => ({ a: [a[0], 1 - a[1], 1], b: [b[0], 1 - b[1], 1] }));
    await expectWallCut(document, atFloor, NOTCH_AREA, { cleanUp });
    expect(shapeOf(document).faces()).toHaveLength(5);
    expectNoLeftovers(shapeOf(document));
  });

  it('cuts a wall whose lines wobble in its plane', async () => {
    const document = createDocument();
    const wavy = (n) => ({ type: 'path', n, points: [[0.31, WOBBLE], [0.52, -WOBBLE], [0.71, WOBBLE]] });
    document.edit('Wavy square', (scene) => {
      const { objectId } = drawLine(scene, { start: { position: [0, 0, 1] }, end: { position: [1, 0, 1] }, curve: wavy([0, 0, 1]), segments: 16 });
      for (const [a, b] of [[[1, 0, 1], [1, 1, 1]], [[1, 1, 1], [0, 1, 1]], [[0, 1, 1], [0, 0, 1]]]) drawLine(scene, { objectId, start: { position: a }, end: { position: b }, curve: wavy([0, 0, 1]), segments: 16 });
    });
    await expectWallCut(document, [{ a: [0.3, -0.5, 1], b: [0.3, 1.5, 1] }], 0.3, { digits: ROUGH_AREA_DIGITS });
    await expectWallCut(document, [circleLine([1, 0.5, 1], RADIUS)], circleArea(RADIUS) / 2, { digits: ROUGH_AREA_DIGITS });
  });

  it('adds no face where Draw would fill a loop beside the wall', async () => {
    const document = openBox();
    const cutLines = [{ a: [0, 1, 1], b: [0.5, 0.5, 1] }, { a: [0.5, 0.5, 1], b: [1, 1, 1] }];
    // This loose line and the first cut line close a triangle with the rim.
    document.edit('Loose line', (scene) => draw(scene, scene.objects()[0].id, [0.5, 0.5, 1], [0, 1, 0]));
    const drawn = createDocument(document.toData());
    drawn.edit('Draw', (scene) => cutLines.forEach(({ a, b }) => draw(scene, scene.objects()[0].id, a, b)));
    expect(shapeOf(drawn).faces().length).toBeGreaterThan(6);
    await expectWallCut(document, cutLines, 0.25);
    expect(shapeOf(document).faces()).toHaveLength(5);
  });

  it('gives each wall with an outline its own cut', async () => {
    const document = openBox();
    const back = circleLine([0.5, 0.5, 0], RADIUS);
    const plans = cutPlansFor(document);
    const found = await cutWith(document, plans, [FRONT_CIRCLE, back], { cleanUp: true });
    expect(found.plans.map((plan) => plan.cutLineIndexes)).toEqual([[0], [1]]);
    expect(document.cuts()).toHaveLength(1);
    expect(frontArea(document)).toBeCloseTo(1 - circleArea(RADIUS), AREA_DIGITS);
    await cutWith(document, plans, [], { cleanUp: true });
    expect(document.cuts()).toEqual([]);
    expect(shapeOf(document).faces().filter((face) => face.loops.length === 2)).toHaveLength(2);
  });
});

describe('a piece with a closed part and a loose face', () => {
  function boxWithFlag() {
    const document = boxDocument();
    document.edit('Flag', (scene) => {
      const objectId = scene.objects()[0].id;
      draw(scene, objectId, [1, 0, 1], [2, 0, 1]);
      draw(scene, objectId, [2, 0, 1], [2, 1, 1]);
      draw(scene, objectId, [2, 1, 1], [1, 1, 1]);
    });
    expect(shapeOf(document).faces()).toHaveLength(7);
    return document;
  }

  it('cuts only the loose face when the lines are on it', async () => {
    const document = boxWithFlag();
    const plan = await expectWallCut(document, [circleLine([1.5, 0.5, 1], RADIUS)], circleArea(RADIUS));
    expect(plan.wall).toBeDefined();
    expect(shapeOf(document).faces()).toHaveLength(7);
  });

  it('cuts straight through the solid when the lines are on it', async () => {
    const document = boxWithFlag();
    const found = await cutWith(document, cutPlansFor(document), [FRONT_CIRCLE], { cleanUp: true });
    expect(found.plans[0].removedVolume).toBeCloseTo(circleArea(RADIUS), AREA_DIGITS);
    expect(found.plans[0].wall).toBeUndefined();
  });

  it('gives the solid and the loose face a cut each', async () => {
    const document = boxWithFlag();
    // The flag shares the front's plane, so the solid is cut from its right side.
    const right = circleLine([1, 0.5, 0.5], RADIUS, { u: [0, 1, 0], v: [0, 0, 1] });
    const found = await cutWith(document, cutPlansFor(document), [circleLine([1.5, 0.5, 1], RADIUS), right]);
    expect(found.problem).toBeNull();
    expect(found.plans.map((plan) => [plan.wall !== undefined, plan.cutLineIndexes])).toEqual([[false, [1]], [true, [0]]]);
    expect(document.cuts()).toHaveLength(1);
  });
});

describe('a line from the edge into a hole', () => {
  it('has no plan, because Draw does not split a face there', async () => {
    const document = createDocument(readShapeFile('faceWithHole.json'));
    const found = await cutWith(document, cutPlansFor(document), [{ a: [0, -0.5, 0], b: [0, 1.5, 0] }]);
    expect(found).toMatchObject({ plans: [], problem: WALL_WHOLE });
  });
});

describe('open walls that bend', () => {
  // The user's scene: a solid with two loose walls that bend a little, and a
  // circle on each wall and on the solid.
  const sceneWithCuts = (pick) => {
    const { model, view } = readShapeFile('bugs/cut-circle.json');
    return createDocument({ model, cuts: view.cuts.filter((_, index) => pick.includes(index)) });
  };

  it('cuts the solid and says why the walls keep their circles', async () => {
    const found = await cutPlansFor(sceneWithCuts([0, 1, 2])).find();
    expect(found.plans.map((plan) => plan.cutLineIndexes)).toEqual([[2]]);
    expect(found.problem).toBe(WALL_BENDS);
  });

  it.each([0, 1])('says why when only circle %i is there', async (index) => {
    expect(await cutPlansFor(sceneWithCuts([index])).find()).toMatchObject({ plans: [], problem: WALL_BENDS });
  });
});
