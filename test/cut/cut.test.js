// Cuts on real shapes, from cut lines to the rebuilt shape: the volume that
// stays, the counts, a closed surface, and what the new points, lines and
// faces carry.
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { POINT_DECIMALS, ON_SURFACE_TOLERANCE, roundToDecimals } from '../../src/core/tolerances.js';
import { SOLID_OK, cutEdit, pieceSolid } from '../../src/cut/apply.js';
import { planCut } from '../../src/cut/plan.js';
import { drawLine } from '../../src/doc/edits.js';
import { facePlane } from '../../src/doc/faceFinding.js';
import { loopPath } from '../../src/doc/linePath.js';
import { shapeOpenings } from '../../src/doc/openings.js';
import { enclosedVolume, isClosedSurface, readShapeFile, sharedLineSigns } from '../doc/shapeChecks.js';
import { STROKE_SEGMENTS, boxDocument, cutPlansFor, cutWith, loadManifold, spotOnLine, turned } from './cutHelpers.js';

const VOLUME_DIGITS = 6;
// Wobbly lines make the straight-line volume only roughly right.
const WOBBLY_VOLUME_DIGITS = 1;
const FIRST_TUNNEL = [
  { a: [0.25, 0.25, 1], b: [0.75, 0.25, 1] },
  { a: [0.75, 0.25, 1], b: [0.75, 0.75, 1] },
  { a: [0.75, 0.75, 1], b: [0.25, 0.75, 1] },
  { a: [0.25, 0.75, 1], b: [0.25, 0.25, 1] },
];
// A cut line across the top that runs past both sides, so it splits the top.
const SLICE_OFF_FRONT = [{ a: [-0.5, 0.1, 1], b: [1.5, 0.1, 1] }];
// The old notch check: a box from (-1, 0, -1) to (1, 2, 1), a notch out of
// its lower front right corner, then a square straight through the notch's
// back wall.
const NOTCH_BOX = { min: [-1, 0, -1], max: [1, 2, 1] };
const NOTCH = [
  { a: [0, 0, 1], b: [0, 1, 1] },
  { a: [0, 1, 1], b: [1, 1, 1] },
  { a: [1, 0.5, 1], b: [1, 0.5, 0] },
];
const NOTCH_BACK_SQUARE = [
  { a: [0.25, 0.25, 0], b: [0.25, 0.75, 0] },
  { a: [0.25, 0.75, 0], b: [0.75, 0.75, 0] },
  { a: [0.75, 0.75, 0], b: [0.75, 0.25, 0] },
  { a: [0.75, 0.25, 0], b: [0.25, 0.25, 0] },
];
const WOBBLE = 0.01;
// A slot from the top, open at the front, all the way down: it splits the
// front face in two.
const FRONT_SLOT = [
  { a: [0.4, -0.5, 1], b: [0.4, 0.5, 1] },
  { a: [0.4, 0.5, 1], b: [0.6, 0.5, 1] },
  { a: [0.6, 0.5, 1], b: [0.6, -0.5, 1] },
];
const STROKE_CUT = { a: [0.5, -0.5, 1], b: [0.5, 1.5, 1], curve: { type: 'path', n: [0, 0, 1], points: [[0.4, 0.05], [0.6, -0.05]] } };
// Cut lines too short to close any area, or with no length at all.
const SHORT_OUTLINES = {
  'a triangle smaller than the surface tolerance': [
    { a: [0.5, 0.5, 1], b: [0.5001, 0.5, 1] },
    { a: [0.5001, 0.5, 1], b: [0.5, 0.5001, 1] },
    { a: [0.5, 0.5001, 1], b: [0.5, 0.5, 1] },
  ],
  'a cut line with no length': [{ a: [0.5, 0.5, 1], b: [0.5, 0.5, 1] }],
  'one short cut line': [{ a: [0.5, 0.5, 1], b: [0.5, 0.6, 1] }],
  'a cut line across a corner, shorter than the tolerance from it': [{ a: [0.9995, 0, 1], b: [1, 0.0005, 1] }],
  'two cut lines that close nothing': [
    { a: [0, 0.5, 1], b: [0.3, 0.5, 1] },
    { a: [0.3, 0.5, 1], b: [0.3, 0.2, 1] },
  ],
};
// A turn of 0.5 radians about a slanted axis, so no face lines up with an
// axis and new points land on long decimals.
const TURN_AXIS = new Vector3(1, 2, 3).normalize();
const TURN_ANGLE = 0.5;
const TURN = [...TURN_AXIS.clone().multiplyScalar(Math.sin(TURN_ANGLE / 2)).toArray(), Math.cos(TURN_ANGLE / 2)];
const ODD_CUT = [{ a: [1 / 3, -0.5, 1], b: [0.71, 1.5, 1] }];
const ODD_TUNNEL = [
  { a: [0.2, 1 / 7, 1], b: [0.8, 0.3, 1] },
  { a: [0.8, 0.3, 1], b: [0.6, 0.9, 1] },
  { a: [0.6, 0.9, 1], b: [0.2, 1 / 7, 1] },
];
const KEPT_FIELDS = { detail: 4, extras: { tag: 'kept' } };
// A user's file from a bug report: a box with a tunnel and wobbly lines, and
// four cut lines that draw a U on its front, open at the front's bottom edge.
const CUT_DID_NOT_WORK_FILE = 'bugs/cut-did-not-work.json';
// A user's file from a bug report: a box whose top face bends up, because
// two of its lines are strokes, and four cut lines that draw a rectangle on
// the top face's plane. That plane sits above the box's corners.
const CUT_BENT_FACE_FILE = 'bugs/cut-bent-face.json';
const CUT_BENT_FACE_TOP = 25;
// The rectangle's straight lines close this area, in square meters, and the
// box is this tall, so a clean cut straight down removes their product.
const CUT_BENT_FACE_AREA = 1.536218 * ((1.625312 - 0.5 + (1.627572 - 0.5)) / 2);
const CUT_BENT_FACE_HEIGHT = 1.5;
// The cut lines and the box's lines wobble, so the volumes agree to this many
// decimals, and the removed piece reaches within this many meters of the
// box's bottom and top.
const BENT_VOLUME_DIGITS = 2;
const BENT_REACH_SLACK = 0.01;
// A user's file from a bug report: a block with a square hole from top to
// bottom, and four cut lines that draw a rectangle on its front wall. Lines
// drawn in a notch at the back made four stray faces there, which leave the
// block with no closed surface as a whole. The rectangle sits in front of
// the hole, so a cut straight through goes through the front wall and the
// back wall.
const CUT_CORNER_FILE = 'bugs/cut-corner.json';
const CUT_CORNER_FRONT = 26;
const CUT_CORNER_STRAY_FACES = [169, 171, 173, 174];
const CUT_CORNER_AREA = (1.436999 - 1.176827) * (1.092988 - 0.618307);
// The front wall runs from z = 0 to the hole at z = 0.5, and the back wall
// from the hole at z = 2 to z = 2.5.
const CUT_CORNER_WALLS = [
  [0, 0.5],
  [2, 2.5],
];

function shapeOf(document) {
  return document.scene.shapes()[0];
}

function expectSoundShape(shape) {
  expect(isClosedSurface(shape)).toBe(true);
  for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
}

// Removes the stray faces of cut-corner.json, and the lines that only they
// use.
function removeStrayFaces(document) {
  document.edit('Remove the stray faces', (scene) => {
    const shape = scene.shapes()[0];
    const strayEdges = new Set(CUT_CORNER_STRAY_FACES.flatMap((faceId) => shape.face(faceId).loops.flat().map(Math.abs)));
    for (const faceId of CUT_CORNER_STRAY_FACES) shape.removeFace(faceId);
    for (const edgeId of strayEdges) if (!shape.facesUsingEdge(edgeId).length) shape.removeEdge(edgeId);
  });
}

function counts(shape) {
  return [shape.points().length, shape.edges().length, shape.faces().length];
}

// The farthest any sampled point of a face strays from the face's plane.
function worstFlatness(shape) {
  let worst = 0;
  for (const face of shape.faces()) {
    const plane = facePlane(shape, face.id);
    const normal = new Vector3(...plane.normal);
    for (const point of face.loops.flatMap((loop) => loopPath(shape, loop))) {
      worst = Math.max(worst, Math.abs(new Vector3(...point).sub(new Vector3(...plane.origin)).dot(normal)));
    }
  }
  return worst;
}

describe('cuts straight through', () => {
  it('cuts a square tunnel through a box, then a second cut through the tunnelled box', async () => {
    const document = boxDocument();
    const cutPlans = cutPlansFor(document);
    const first = await cutWith(document, cutPlans, FIRST_TUNNEL);
    expect(first.plans[0].removedVolume).toBeCloseTo(0.25, VOLUME_DIGITS);
    expect(counts(shapeOf(document))).toEqual([16, 24, 10]);
    expect(enclosedVolume(shapeOf(document))).toBeCloseTo(0.75, VOLUME_DIGITS);
    expectSoundShape(shapeOf(document));
    expect(document.cuts()).toEqual([]);

    const second = await cutWith(document, cutPlans, SLICE_OFF_FRONT);
    expect(second.plans).toHaveLength(1);
    expect(enclosedVolume(shapeOf(document))).toBeCloseTo(0.65, VOLUME_DIGITS);
    expectSoundShape(shapeOf(document));
  });

  it('cuts the test donut in half across its tunnel', async () => {
    const document = createDocument(readShapeFile('donut.json'));
    await cutWith(document, cutPlansFor(document), [{ a: [1, -0.5, 1], b: [1, 2.5, 1] }]);
    expect(counts(shapeOf(document))).toEqual([16, 24, 10]);
    expect(enclosedVolume(shapeOf(document))).toBeCloseTo(1.5, VOLUME_DIGITS);
    expectSoundShape(shapeOf(document));
  });

  it('undo puts the cut and its cut lines back', async () => {
    const document = boxDocument();
    await cutWith(document, cutPlansFor(document), FIRST_TUNNEL);
    document.undo();
    expect(counts(shapeOf(document))).toEqual([8, 12, 6]);
    expect(document.cuts()).toHaveLength(FIRST_TUNNEL.length);
  });
});

describe('cuts with a depth line', () => {
  it('cuts a corner notch, then a square through the notch wall', async () => {
    const document = boxDocument(NOTCH_BOX);
    const cutPlans = cutPlansFor(document);
    const notch = await cutWith(document, cutPlans, NOTCH);
    expect(notch.plans[0].removedVolume).toBeCloseTo(1, VOLUME_DIGITS);
    expect(counts(shapeOf(document))).toEqual([14, 21, 9]);
    expect(enclosedVolume(shapeOf(document))).toBeCloseTo(7, VOLUME_DIGITS);
    expectSoundShape(shapeOf(document));

    const square = await cutWith(document, cutPlans, NOTCH_BACK_SQUARE);
    expect(square.plans[0].removedVolume).toBeCloseTo(0.25, VOLUME_DIGITS);
    expect(enclosedVolume(shapeOf(document))).toBeCloseTo(6.75, VOLUME_DIGITS);
    expectSoundShape(shapeOf(document));
  });

  it('cuts a notch out of a box drawn with wobbly strokes and keeps their wobble', async () => {
    const document = boxDocument({ ...NOTCH_BOX, wobble: WOBBLE });
    const shape = shapeOf(document);
    // The ends sit on the wobbly lines, where the Cut tool snaps them.
    const onBottom = spotOnLine(shape, [-1, 0, 1], [1, 0, 1], 1 / 2);
    const onRight = spotOnLine(shape, [1, 0, 1], [1, 2, 1], 1 / 2);
    const onRightLow = spotOnLine(shape, [1, 0, 1], [1, 2, 1], 1 / 4);
    const found = await cutWith(document, cutPlansFor(document), [
      { a: onBottom, b: [0, 1, 1] },
      { a: [0, 1, 1], b: onRight },
      { a: onRightLow, b: [1, 0.5, 0] },
    ]);
    expect(found.plans[0].removedVolume).toBeCloseTo(1, WOBBLY_VOLUME_DIGITS);
    expect(counts(shapeOf(document))).toEqual([14, 21, 9]);
    expectSoundShape(shapeOf(document));
    // Nine lines stay whole and three are cut short; all twelve keep a wobble.
    expect(shapeOf(document).edges().filter((edge) => edge.curve.type === 'path')).toHaveLength(12);
  });
});

describe('what new lines and faces carry', () => {
  it('gives a stroke cut line its wobble on both new lines along it', async () => {
    const document = boxDocument();
    await cutWith(document, cutPlansFor(document), [STROKE_CUT]);
    const strokes = shapeOf(document).edges().filter((edge) => edge.curve.type === 'path');
    expect(strokes).toHaveLength(2);
    expect(strokes[0].curve.points).toEqual(strokes[1].curve.points);
    expect(enclosedVolume(shapeOf(document))).toBeCloseTo(0.5, VOLUME_DIGITS);
    expectSoundShape(shapeOf(document));
  });

  it('keeps face fields on faces it does not split and copies them to split faces', async () => {
    const document = boxDocument({ faceFields: KEPT_FIELDS });
    const before = shapeOf(document).faces().map((face) => face.id);
    await cutWith(document, cutPlansFor(document), FRONT_SLOT);
    const faces = shapeOf(document).faces();
    const oldFaces = faces.filter((face) => before.includes(face.id));
    const newFaces = faces.filter((face) => !before.includes(face.id));
    // The front splits in two; the other five faces stay, with their ids.
    expect(oldFaces).toHaveLength(5);
    for (const face of oldFaces) expect(face).toMatchObject(KEPT_FIELDS);
    const copies = newFaces.filter((face) => face.extras.tag === 'kept');
    expect(copies).toHaveLength(2);
    for (const face of copies) expect(face).toMatchObject(KEPT_FIELDS);
    // The three slot walls are new faces with the default fields.
    expect(newFaces.filter((face) => face.extras.tag === undefined)).toHaveLength(3);
    expectSoundShape(shapeOf(document));
  });

  it('rounds new points to 6 decimals and keeps faces flat', async () => {
    const document = boxDocument({ turn: TURN });
    const cutPlans = cutPlansFor(document);
    const onTurnedBox = (cutLines) => cutLines.map(({ a, b }) => ({ a: turned(a, TURN), b: turned(b, TURN) }));
    await cutWith(document, cutPlans, onTurnedBox(ODD_CUT));
    await cutWith(document, cutPlans, onTurnedBox(ODD_TUNNEL));
    const shape = shapeOf(document);
    expect(shape.faces().length).toBeGreaterThan(6);
    for (const point of shape.points()) {
      for (const value of point.position) expect(value).toBe(roundToDecimals(value, POINT_DECIMALS));
    }
    expect(worstFlatness(shape)).toBeLessThan(ON_SURFACE_TOLERANCE);
    expectSoundShape(shape);
  });
});

describe('cuts on a face with a loop in it', () => {
  // The loops are a square, drawn in two ways, and a circle, on the top of the unit box.
  const CLOSED_SQUARE = { type: 'path', n: [0, 0, 1], u: [1, 0, 0], points: [[0.5, 0], [0.5, 0.5], [0, 0.5]] };
  const CLOSED_SEGMENTS = 4;
  const CIRCLE_RADIUS = 0.25;
  const CIRCLE_SEGMENTS = 32;
  const CIRCLE_START = [0.75, 0.5, 1];
  // The rest of the circle, in meters from its start.
  const CIRCLE = {
    type: 'path',
    n: [0, 0, 1],
    u: [1, 0, 0],
    points: Array.from({ length: CIRCLE_SEGMENTS - 1 }, (_, index) => {
      const angle = (2 * Math.PI * (index + 1)) / CIRCLE_SEGMENTS;
      return [CIRCLE_RADIUS * (Math.cos(angle) - 1), CIRCLE_RADIUS * Math.sin(angle)];
    }),
  };
  const HALF = 0.5;
  // Cut keeps the larger area of each face on its own. At x = 0.5 the two
  // areas of the circle are equal, and so are the two around it, so Cut can
  // keep the left one of the circle and the right one around it.
  const LEFT_OF_HALF = 0.4;
  const LOOPS = {
    'one closed line': { cutAt: HALF, lines: [{ start: { position: [0.25, 0.25, 1] }, end: { position: [0.25, 0.25, 1] }, curve: CLOSED_SQUARE, segments: CLOSED_SEGMENTS }] },
    'one round circle': { cutAt: LEFT_OF_HALF, lines: [{ start: { position: CIRCLE_START }, end: { position: CIRCLE_START }, curve: CIRCLE, segments: CIRCLE_SEGMENTS }] },
    'four lines': { cutAt: HALF, lines: FIRST_TUNNEL.map(({ a, b }) => ({ start: { position: a }, end: { position: b } })) },
  };
  for (const [name, { cutAt, lines }] of Object.entries(LOOPS)) {
    it(`cuts a box in two at x = ${cutAt} through a loop of ${name}`, async () => {
      const document = boxDocument();
      const objectId = document.scene.objects()[0].id;
      document.edit('Loop', (scene) => lines.forEach((line) => drawLine(scene, { objectId, ...line })));
      const drawn = shapeOf(document);
      expect(drawn.faces().filter((face) => face.loops.length === 2)).toHaveLength(1);
      expect(drawn.faces()).toHaveLength(7);
      expect(shapeOpenings(drawn).openings).toBe(0);
      expect(isClosedSurface(drawn)).toBe(true);
      const solid = pieceSolid(await loadManifold(), drawn, drawn.faces().map((face) => face.id));
      expect(solid.status()).toBe(SOLID_OK);
      expect(solid.volume()).toBeCloseTo(1, VOLUME_DIGITS);
      solid.delete();
      const found = await cutWith(document, cutPlansFor(document), [{ a: [cutAt, -0.5, 1], b: [cutAt, 1.5, 1] }]);
      expect(found.plans).toHaveLength(1);
      expect(document.status.error).toBeNull();
      expect(found.plans[0].removedVolume).toBeCloseTo(cutAt, VOLUME_DIGITS);
      expectSoundShape(shapeOf(document));
    });
  }
});

describe('cuts that do not happen', () => {
  for (const [name, cutLines] of Object.entries(SHORT_OUTLINES)) {
    it(`makes no cut, and does not fail, for ${name}`, async () => {
      const manifold = await loadManifold();
      const document = boxDocument();
      const [object] = document.scene.objects();
      const [piece] = shapeOf(document).connectedPieces();
      const indexed = cutLines.map((cutLine, index) => ({ ...cutLine, index }));
      expect(planCut({ manifold, scene: document.scene, objectId: object.id, piece, cutLines: indexed })).toBeNull();
    });
  }

  it('says the shape needs closing when a face has an open side', async () => {
    const document = createDocument(readShapeFile('faceWithHole.json'));
    const found = await cutWith(document, cutPlansFor(document), [{ a: [0.5, -0.5, 0], b: [0.5, 1.5, 0] }]);
    expect(found.plans).toEqual([]);
    expect(found.problem).toBe('Cut needs a closed shape: every side needs a face.');
  });
});

describe('cuts from bug reports', () => {
  it('cuts the U in cut-did-not-work.json straight through the box', async () => {
    const { model, view } = readShapeFile(CUT_DID_NOT_WORK_FILE);
    const document = createDocument({ model, cuts: view.cuts });
    const volumeBefore = enclosedVolume(shapeOf(document));
    const found = await cutPlansFor(document).find();
    expect(found.problem).toBeNull();
    expect(found.plans).toHaveLength(1);
    // The same edit the Cut tool runs on a tap.
    document.edit('Cut it out. Undo puts it back.', cutEdit(found.plans[0], { strokeSegments: STROKE_SEGMENTS }));
    expect(document.status.error).toBeNull();
    expect(document.cuts()).toEqual([]);
    expect(enclosedVolume(shapeOf(document))).toBeCloseTo(volumeBefore - found.plans[0].removedVolume, WOBBLY_VOLUME_DIGITS);
    expectSoundShape(shapeOf(document));
  });

  it('cuts the rectangle in cut-bent-face.json straight down through the whole box', async () => {
    const { model, view } = readShapeFile(CUT_BENT_FACE_FILE);
    const document = createDocument({ model, cuts: view.cuts });
    const volumeBefore = enclosedVolume(shapeOf(document));
    const found = await cutPlansFor(document).find();
    expect(found.problem).toBeNull();
    expect(found.plans).toHaveLength(1);
    const [plan] = found.plans;
    expect(plan.outlineFaceIds).toEqual([CUT_BENT_FACE_TOP]);
    expect(plan.cutLineIndexes).toEqual([0, 1, 2, 3]);
    expect(plan.removedVolume).toBeCloseTo(CUT_BENT_FACE_AREA * CUT_BENT_FACE_HEIGHT, BENT_VOLUME_DIGITS);
    const heights = plan.removed.positions.filter((value, index) => index % 3 === 1);
    expect(Math.min(...heights)).toBeLessThan(BENT_REACH_SLACK);
    expect(Math.max(...heights)).toBeGreaterThan(CUT_BENT_FACE_HEIGHT - BENT_REACH_SLACK);
    document.edit('Cut it out. Undo puts it back.', cutEdit(plan, { strokeSegments: STROKE_SEGMENTS }));
    expect(document.status.error).toBeNull();
    expect(document.cuts()).toEqual([]);
    expect(enclosedVolume(shapeOf(document))).toBeCloseTo(volumeBefore - plan.removedVolume, WOBBLY_VOLUME_DIGITS);
    expectSoundShape(shapeOf(document));
  });

  for (const cleanUp of [false, true]) {
    it(`cuts the rectangle in cut-corner.json through both walls, past the stray faces${cleanUp ? ', with clean up' : ''}`, async () => {
      const { model, view } = readShapeFile(CUT_CORNER_FILE);
      const document = createDocument({ model, cuts: view.cuts });
      const strayBefore = CUT_CORNER_STRAY_FACES.map((faceId) => shapeOf(document).face(faceId));
      const blockOnly = createDocument({ model });
      removeStrayFaces(blockOnly);
      const volumeBefore = enclosedVolume(shapeOf(blockOnly));
      const found = await cutPlansFor(document).find();
      expect(found.problem).toBeNull();
      expect(found.plans).toHaveLength(1);
      const [plan] = found.plans;
      expect(plan.objectId).toBe('o2');
      expect(plan.outlineFaceIds).toEqual([CUT_CORNER_FRONT]);
      expect(plan.cutLineIndexes).toEqual([0, 1, 2, 3]);
      const depth = CUT_CORNER_WALLS.reduce((sum, [near, far]) => sum + far - near, 0);
      expect(plan.removedVolume).toBeCloseTo(CUT_CORNER_AREA * depth, BENT_VOLUME_DIGITS);
      // Every removed point lies in one of the two walls, none in the hole.
      for (const z of plan.removed.positions.filter((value, index) => index % 3 === 2)) {
        expect(CUT_CORNER_WALLS.some(([near, far]) => z > near - BENT_REACH_SLACK && z < far + BENT_REACH_SLACK)).toBe(true);
      }
      document.edit('Cut it out. Undo puts it back.', cutEdit(plan, { strokeSegments: STROKE_SEGMENTS, cleanUp }));
      expect(document.status.error).toBeNull();
      expect(document.cuts()).toEqual([]);
      // The cut leaves the stray faces as they were.
      const shape = shapeOf(document);
      expect(CUT_CORNER_STRAY_FACES.map((faceId) => shape.face(faceId))).toEqual(strayBefore);
      // Without the stray faces and their own lines, the block is sound and
      // has lost the removed piece.
      removeStrayFaces(document);
      expectSoundShape(shapeOf(document));
      expect(enclosedVolume(shapeOf(document))).toBeCloseTo(volumeBefore - plan.removedVolume, WOBBLY_VOLUME_DIGITS);
    });
  }
});

// Two notches side by side along the bottom front edge of the 1 m box. The
// second one's walls lie in the planes of the first one's walls.
const NOTCHED_BOX_FILE = 'box.json';
const RIGHT_NOTCH = [
  { a: [0.5, 0, 1], b: [0.5, 0.5, 1] },
  { a: [0.5, 0.5, 1], b: [1, 0.5, 1] },
  { a: [1, 0.25, 1], b: [1, 0.25, 0.5] },
];
const LEFT_NOTCH = [
  { a: [0, 0.5, 1], b: [0.5, 0.5, 1] },
  { a: [0, 0.25, 1], b: [0, 0.25, 0.5] },
];
const TWO_NOTCH_VOLUME = 0.75;
// Without clean up the first notch's corner stays behind as extra points,
// lines and faces. With it, the box is a clean step shape: 12 corners, 18
// lines and 8 faces.
const TWO_NOTCHES_KEPT = [15, 23, 10];
const TWO_NOTCHES_CLEAN = [12, 18, 8];
// The user's empty cube from a bug report, and two notches side by side on
// its top front edge.
const EMPTY_CUBE_FILE = 'bugs/empty-cube.json';
const EMPTY_CUBE_COUNTS = [60, 94, 32];
const EMPTY_CUBE_FIRST_NOTCH = [
  { a: [1.3, 1.5, 0], b: [1.3, 1.3, 0] },
  { a: [1.3, 1.3, 0], b: [1.5, 1.3, 0] },
  { a: [1.4, 1.5, 0], b: [1.4, 1.5, -0.2] },
];
const EMPTY_CUBE_SECOND_NOTCH = [
  { a: [1.1, 1.5, 0], b: [1.1, 1.3, 0] },
  { a: [1.1, 1.3, 0], b: [1.3, 1.3, 0] },
  { a: [1.2, 1.5, 0], b: [1.2, 1.5, -0.2] },
];
const EMPTY_CUBE_NOTCHES_KEPT = [75, 115, 39];
// The cut also cleans up the leftovers that were already in the piece.
const EMPTY_CUBE_NOTCHES_CLEAN = [60, 94, 32];

describe('cleaning up after a cut', () => {
  for (const [cleanUp, expected] of [
    [false, TWO_NOTCHES_KEPT],
    [true, TWO_NOTCHES_CLEAN],
  ]) {
    it(`cuts two notches side by side ${cleanUp ? 'and joins their walls' : 'and keeps every wall when clean up is off'}`, async () => {
      const document = createDocument({ model: readShapeFile(NOTCHED_BOX_FILE).model });
      const cutPlans = cutPlansFor(document);
      await cutWith(document, cutPlans, RIGHT_NOTCH, { cleanUp });
      await cutWith(document, cutPlans, LEFT_NOTCH, { cleanUp });
      expect(document.status.error).toBeNull();
      expect(counts(shapeOf(document))).toEqual(expected);
      expect(enclosedVolume(shapeOf(document))).toBeCloseTo(TWO_NOTCH_VOLUME, VOLUME_DIGITS);
      expectSoundShape(shapeOf(document));
    });
  }

  it('takes back the cut and its clean up in one undo step', async () => {
    const document = createDocument({ model: readShapeFile(NOTCHED_BOX_FILE).model });
    const cutPlans = cutPlansFor(document);
    await cutWith(document, cutPlans, RIGHT_NOTCH, { cleanUp: true });
    document.edit('Cut line', (scene, cuts) => cuts.push(...structuredClone(LEFT_NOTCH)));
    const before = document.toData();
    const found = await cutPlans.find();
    document.edit('Cut it out. Undo puts it back.', cutEdit(found.plans[0], { strokeSegments: STROKE_SEGMENTS, cleanUp: true }));
    expect(counts(shapeOf(document))).toEqual(TWO_NOTCHES_CLEAN);
    document.undo();
    expect(document.toData()).toEqual(before);
  });

  for (const [cleanUp, expected] of [
    [false, EMPTY_CUBE_NOTCHES_KEPT],
    [true, EMPTY_CUBE_NOTCHES_CLEAN],
  ]) {
    it(`cuts two notches into the empty cube with clean up ${cleanUp ? 'on' : 'off'}`, async () => {
      const document = createDocument({ model: readShapeFile(EMPTY_CUBE_FILE).model });
      expect(counts(shapeOf(document))).toEqual(EMPTY_CUBE_COUNTS);
      const cutPlans = cutPlansFor(document);
      for (const notch of [EMPTY_CUBE_FIRST_NOTCH, EMPTY_CUBE_SECOND_NOTCH]) {
        const found = await cutWith(document, cutPlans, notch, { cleanUp });
        expect(found.plans).toHaveLength(1);
        expect(document.status.error).toBeNull();
      }
      expect(counts(shapeOf(document))).toEqual(expected);
      expectSoundShape(shapeOf(document));
    });
  }

  for (const file of [CUT_DID_NOT_WORK_FILE, CUT_BENT_FACE_FILE]) {
    it(`still cuts ${file} with clean up on`, async () => {
      const { model, view } = readShapeFile(file);
      const document = createDocument({ model, cuts: view.cuts });
      const volumeBefore = enclosedVolume(shapeOf(document));
      const found = await cutPlansFor(document).find();
      document.edit('Cut it out. Undo puts it back.', cutEdit(found.plans[0], { strokeSegments: STROKE_SEGMENTS, cleanUp: true }));
      expect(document.status.error).toBeNull();
      expect(document.cuts()).toEqual([]);
      expect(enclosedVolume(shapeOf(document))).toBeCloseTo(volumeBefore - found.plans[0].removedVolume, WOBBLY_VOLUME_DIGITS);
      expectSoundShape(shapeOf(document));
    });
  }
});
