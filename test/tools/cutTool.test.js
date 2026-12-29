// The Cut tool: where a cut line may start, the cut line a drag adds, the
// tap on a cut plan that cuts, and Escape that removes the cut lines.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { createSession } from '../../src/app/session.js';
import { cutLinePoints } from '../../src/cut/plan.js';
import { toolEvent } from '../../src/input/pointer.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { createCutTool } from '../../src/tools/cutTool.js';
import { sceneCounts } from '../../src/ui/status.js';
import { createMeshCache } from '../../src/mesh/meshCache.js';
import { createPicking } from '../../src/query/picking.js';
import { createSnapping } from '../../src/query/snapping.js';
import { memoryStorage } from '../app/fakes.js';
import { cutPlansFor, directEdits } from '../cut/cutHelpers.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { queryParts, viewportLookingAt } from '../query/viewHelpers.js';
import { errorText } from '../../src/core/statusText.js';
import { isClosedPath } from '../../src/core/curves.js';
import { readScene, writeScene } from '../../src/format/sceneFormat.js';
import { dragThrough, levelCircle } from './toolSetup.js';

const CAMERA = [3, 4, 5];
const TARGET = [0.5, 0.5, 0.5];
const DRAG_SPOTS = 10;
// The pen wanders this far to the side, as a share of the line's length on
// screen, so a hand-drawn cut line has wobble to keep.
const WOBBLE_SHARE = 0.1;
// A square on the box's top face, as the corners a user would draw it by.
const SQUARE = Object.freeze([
  [0.25, 1, 0.25],
  [0.75, 1, 0.25],
  [0.75, 1, 0.75],
  [0.25, 1, 0.75],
]);
const SQUARE_MIDDLE = Object.freeze([0.5, 1, 0.5]);
// A spot on the ground far from the box, where no cut line may start.
const OFF_THE_SHAPE = Object.freeze([4, 0, -3]);
const START_HINT = 'Start a cut line on the shape: on a face, on a line, or on the end of another cut line.';
// The box with a square tunnel through it.
const TUNNEL_COUNTS = Object.freeze({ points: 16, lines: 24, faces: 10, cutLines: 0 });
// The same tunnel cut in two halves, left then right. The right half's
// left side is the edge of the left half's hole. With Clean up after cut
// off, the line between the halves' walls stays, with a point at each end.
const LEFT_HALF = Object.freeze({
  lines: [
    [SQUARE[0], [0.5, 1, 0.25]],
    [[0.5, 1, 0.25], [0.5, 1, 0.75]],
    [[0.5, 1, 0.75], SQUARE[3]],
    [SQUARE[3], SQUARE[0]],
  ],
  middle: [0.375, 1, 0.5],
});
const RIGHT_HALF = Object.freeze({
  lines: [
    [[0.5, 1, 0.25], SQUARE[1]],
    [SQUARE[1], SQUARE[2]],
    [SQUARE[2], [0.5, 1, 0.75]],
  ],
  middle: [0.625, 1, 0.5],
});
const HALVES_KEPT_COUNTS = Object.freeze({ points: 20, lines: 30, faces: 12, cutLines: 0 });
const BOX_COUNTS = Object.freeze({ points: 8, lines: 12, faces: 6 });

function cutSetup(settingChanges = {}) {
  const parts = queryParts('box.json', CAMERA, TARGET);
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document: parts.doc });
  for (const [name, value] of Object.entries({ handWobble: 0, gridSize: 0.25, ...settingChanges })) session.setSetting(name, value);
  const cutPlans = cutPlansFor(parts.doc, () => session.settings.strokeSegments);
  const backgroundEdits = directEdits(parts.doc);
  const tool = createCutTool({ document: parts.doc, session, viewport: parts.viewport, picking: parts.picking, snapping: parts.snapping, cutPlans, backgroundEdits });
  return { ...parts, session, cutPlans, backgroundEdits, tool };
}

function event(setup, screen, pressed, keys = {}) {
  return toolEvent({ screen, pressed, keys, settings: setup.session.settings });
}

// Presses at `from`, moves to `to` in a few steps with an optional sideways
// wobble, and lifts. It returns the feedback before the pen lifts.
function drag(setup, from, to, { wobble = 0 } = {}) {
  const a = setup.viewport.toScreen(from);
  const b = setup.viewport.toScreen(to);
  const side = [-(b[1] - a[1]), b[0] - a[0]];
  setup.tool.down(event(setup, a, true));
  for (let step = 1; step <= DRAG_SPOTS; step++) {
    const share = step / DRAG_SPOTS;
    const bow = Math.sin(share * Math.PI) * wobble;
    setup.tool.move(event(setup, [a[0] + (b[0] - a[0]) * share + side[0] * bow, a[1] + (b[1] - a[1]) * share + side[1] * bow], true));
  }
  setup.tool.move(event(setup, b, true));
  const feedback = setup.tool.feedback();
  setup.tool.up(event(setup, b, false));
  return feedback;
}

function tap(setup, at) {
  const screen = setup.viewport.toScreen(at);
  setup.tool.down(event(setup, screen, true));
  setup.tool.up(event(setup, screen, false));
}

function hover(setup, at) {
  setup.tool.move(event(setup, setup.viewport.toScreen(at), false));
  return setup.tool.feedback();
}

function drawSquare(setup) {
  SQUARE.forEach((corner, index) => drag(setup, corner, SQUARE[(index + 1) % SQUARE.length]));
}

function counts(setup) {
  return sceneCounts(setup.doc.scene, setup.doc.cuts());
}

describe('cut tool: cut lines', () => {
  it('starts on a face and adds a pink cut line in world space', () => {
    const setup = cutSetup();
    const feedback = drag(setup, SQUARE[0], SQUARE[1]);
    expect(feedback.lines.map((line) => line.style)).toEqual(['cut', 'ink']);
    expect(feedback.status).toBe('Cut line · 0.50 long · on the grid');
    expect(setup.doc.cuts()).toEqual([{ a: SQUARE[0], b: SQUARE[1] }]);
    expect(counts(setup)).toEqual({ ...BOX_COUNTS, cutLines: 1 });
  });

  it('does not start off the shape, and says where to start', () => {
    const setup = cutSetup();
    drag(setup, OFF_THE_SHAPE, [OFF_THE_SHAPE[0] + 1, 0, OFF_THE_SHAPE[2]]);
    expect(setup.doc.cuts()).toEqual([]);
    expect(setup.tool.feedback().status).toEqual(errorText(START_HINT));
  });

  it('starts on the end of another cut line, which snaps like a point', () => {
    const setup = cutSetup();
    drag(setup, SQUARE[0], SQUARE[1]);
    expect(hover(setup, SQUARE[1]).markers).toEqual([{ position: SQUARE[1], kind: 'snapped', label: 'point' }]);
  });

  it('keeps a hand-drawn wobble on the face the cut line lies on', () => {
    const setup = cutSetup({ handWobble: 1, lineDirection: 'x' });
    drag(setup, SQUARE[0], SQUARE[1], { wobble: WOBBLE_SHARE });
    const [cutLine] = setup.doc.cuts();
    expect(cutLine.curve.type).toBe('path');
    expect(Math.abs(cutLine.curve.n[1])).toBe(1);
  });

  it('removes every cut line with Escape, as one undo step', () => {
    const setup = cutSetup();
    drawSquare(setup);
    setup.tool.clear();
    expect(setup.doc.cuts()).toEqual([]);
    expect(setup.doc.status.message).toBe('Removed the cut lines.');
    setup.doc.undo();
    expect(setup.doc.cuts()).toHaveLength(SQUARE.length);
  });
});

describe('cut tool: cutting', () => {
  it('lights up the cut plan under the pen and says the pointer can tap it', async () => {
    const setup = cutSetup();
    drawSquare(setup);
    const { plans } = await setup.cutPlans.find();
    expect(plans).toHaveLength(1);
    const feedback = hover(setup, SQUARE_MIDDLE);
    expect(feedback.highlight).toEqual([plans[0]]);
    expect(feedback.cursor).toBe('pointer');
  });

  it('cuts with a tap on the cut plan, and undo puts the piece back', async () => {
    const setup = cutSetup();
    drawSquare(setup);
    await setup.cutPlans.find();
    tap(setup, SQUARE_MIDDLE);
    await setup.backgroundEdits.settled();
    expect(counts(setup)).toEqual(TUNNEL_COUNTS);
    expect(setup.doc.status.message).toBe('Cut it out. Undo puts it back.');
    setup.doc.undo();
    expect(counts(setup)).toEqual({ ...BOX_COUNTS, cutLines: SQUARE.length });
  });

  it('cleans up after the cut when Clean up after cut is on', async () => {
    for (const [cleanUpAfterCut, expected] of [
      [true, TUNNEL_COUNTS],
      [false, HALVES_KEPT_COUNTS],
    ]) {
      const setup = cutSetup({ cleanUpAfterCut });
      for (const half of [LEFT_HALF, RIGHT_HALF]) {
        half.lines.forEach(([from, to]) => drag(setup, from, to));
        await setup.cutPlans.find();
        tap(setup, half.middle);
        await setup.backgroundEdits.settled();
      }
      expect(counts(setup), `cleanUpAfterCut ${cleanUpAfterCut}`).toEqual(expected);
    }
  });

  it('draws a cut line instead of cutting when the pen drags over the cut plan', async () => {
    const setup = cutSetup();
    drawSquare(setup);
    await setup.cutPlans.find();
    drag(setup, SQUARE_MIDDLE, SQUARE[1]);
    expect(counts(setup)).toEqual({ ...BOX_COUNTS, cutLines: SQUARE.length + 1 });
  });

  it('shows why the cut lines give no cut', async () => {
    const setup = cutSetup();
    setup.doc.edit('Open shape', (scene) => {
      const shape = scene.shapeOfObject('o2');
      shape.removeFace(shape.faces()[0].id);
    });
    drag(setup, SQUARE[0], SQUARE[1]);
    await setup.cutPlans.find();
    expect(hover(setup, SQUARE_MIDDLE).status).toEqual(errorText('The cut lines do not close off a part of this open wall.'));
  });
});

// The box's back face, z = 0, faces away from the camera. The front face
// z = 1 is nearer the pen everywhere the back face shows through.
// Spots on the front face, away from the box's hidden lines on screen.
const FRONT_FACE_START = Object.freeze([0.6, 0.25, 1]);
const FRONT_FACE_END = Object.freeze([0.85, 0.25, 1]);
const BACK_FACE_DEPTH = 0;

// The box open, with its back face chosen.
function backFaceSetup(settingChanges = {}) {
  const setup = cutSetup({ lineDirection: 'free', ...settingChanges });
  const shape = setup.doc.scene.shapeOfObject('o2');
  const backFace = shape.faces().find((face) => shape.face(face.id).loops[0].every((entry) => {
    const edge = shape.edge(Math.abs(entry));
    return shape.pointPosition(edge.a)[2] === BACK_FACE_DEPTH && shape.pointPosition(edge.b)[2] === BACK_FACE_DEPTH;
  }));
  setup.session.setOpenObject('o2');
  setup.session.setSelection([{ objectId: 'o2', kind: 'face', id: backFace.id }]);
  return setup;
}

const TOP_FACE_HEIGHT = 1;
const CIRCLE_RADIUS = 0.3;
// Out to one spot and back, so the loop has too few points to close.
const THIN_LOOP = Object.freeze([
  [0.2, 1, 0.5],
  [0.6, 1, 0.5],
  [0.2, 1, 0.5],
]);

// Cut with hand wobble on and the box's top face chosen.
function topFaceSetup() {
  const setup = cutSetup({ handWobble: 1 });
  const shape = setup.doc.scene.shapeOfObject('o2');
  const topFace = shape.faces().find((face) => face.loops[0].flatMap((id) => [shape.edge(Math.abs(id)).a, shape.edge(Math.abs(id)).b]).every((id) => shape.pointPosition(id)[1] === TOP_FACE_HEIGHT));
  setup.session.setOpenObject('o2');
  setup.session.setSelection([{ objectId: 'o2', kind: 'face', id: topFace.id }]);
  return setup;
}

describe('cut tool: on the chosen face', () => {
  it('says so in the status while no cut line is drawn', () => {
    expect(backFaceSetup().tool.feedback().status).toBe('On the chosen face');
  });

  it('starts and ends on the chosen face when another face is nearer the pen', () => {
    const plain = cutSetup({ lineDirection: 'free' });
    drag(plain, FRONT_FACE_START, FRONT_FACE_END);
    expect(plain.doc.cuts()[0].a[2]).toBe(1);

    const setup = backFaceSetup();
    drag(setup, FRONT_FACE_START, FRONT_FACE_END);
    const [cutLine] = setup.doc.cuts();
    expect(cutLine.a[2]).toBe(BACK_FACE_DEPTH);
    expect(cutLine.b[2]).toBe(BACK_FACE_DEPTH);
  });

  it('keeps a hand-drawn wobble on the chosen face', () => {
    const setup = backFaceSetup({ handWobble: 1 });
    drag(setup, FRONT_FACE_START, FRONT_FACE_END, { wobble: WOBBLE_SHARE });
    const [cutLine] = setup.doc.cuts();
    expect(cutLine.curve.type).toBe('path');
    expect(Math.abs(cutLine.curve.n[2])).toBe(1);
  });

  it('closes a circle on its start into one closed cut line, which a saved file keeps', () => {
    const setup = topFaceSetup();
    const feedback = dragThrough(setup, levelCircle(SQUARE_MIDDLE, CIRCLE_RADIUS));
    expect(feedback.lines[0].style).toBe('cut');
    expect(feedback.lines[0].points[0]).toEqual(feedback.lines[0].points.at(-1));
    const cuts = setup.doc.cuts();
    expect(cuts).toHaveLength(1);
    expect(cuts[0].b).toEqual(cuts[0].a);
    expect(isClosedPath(cuts[0].curve)).toBe(true);
    expect(cuts[0].curve.n).toEqual([0, 1, 0]);
    const { model } = setup.doc.toData();
    const { camera, settings } = setup.session;
    const saved = readScene(writeScene({ model, view: { camera, cuts, settings } }));
    expect(saved.view.cuts).toEqual(cuts);
  });

  it('refuses a loop that is too thin to close, and says so until the next press', () => {
    const setup = topFaceSetup();
    dragThrough(setup, THIN_LOOP);
    expect(setup.doc.cuts()).toEqual([]);
    expect(setup.doc.canUndo).toBe(false);
    expect(setup.tool.feedback().status).toEqual(errorText('That loop is too small or too thin to close. Draw it bigger.'));
    setup.tool.down(event(setup, setup.viewport.toScreen(SQUARE_MIDDLE), true));
    expect(setup.tool.feedback().status).toBe('On the chosen face');
  });

  it('leaves the open object alone', () => {
    const setup = cutSetup();
    drag(setup, SQUARE[0], SQUARE[1]);
    expect(setup.session.openObjectId).toBeNull();
  });
});

// A user's file from a bug report: four cut lines draw a U on the front of
// a box with wobbly lines. The front face bends, and the removed piece is
// flat, so it sits a few millimeters behind the drawn face.
const CUT_DID_NOT_WORK_FILE = 'bugs/cut-did-not-work.json';
const CUT_DID_NOT_WORK_OBJECT = 'o2';
const CUT_DID_NOT_WORK_FRONT_FACE = 22;
// Spots inside the U, on the cut lines' plane, where a tap found no plan
// before the fix.
const INSIDE_THE_U = Object.freeze([
  [0.4, 0.2, 1.490264],
  [0.6, 0.4, 1.490264],
  [0.5, 0.7, 1.490264],
  [0.45, 1, 1.490264],
]);

// The bug file as the user saw it: its model, its cut lines and its camera.
async function bugFileSetup(fileName) {
  const { model, view } = readShapeFile(fileName);
  const doc = createDocument({ model, cuts: view.cuts });
  const meshCache = createMeshCache({ shapeVersion: doc.shapeVersion });
  const viewport = viewportLookingAt(view.camera.position, view.camera.target);
  const picking = createPicking({ document: doc, meshCache, viewport });
  const snapping = createSnapping({ picking, viewport });
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document: doc });
  for (const [name, value] of Object.entries(view.settings)) session.setSetting(name, value);
  const cutPlans = cutPlansFor(doc, () => session.settings.strokeSegments);
  const backgroundEdits = directEdits(doc);
  const tool = createCutTool({ document: doc, session, viewport, picking, snapping, cutPlans, backgroundEdits });
  await cutPlans.find();
  return { doc, viewport, picking, session, cutPlans, backgroundEdits, tool };
}

describe('cut tool: the tap on a bent face', () => {
  it('finds the plan everywhere inside the U of cut-did-not-work.json', async () => {
    const setup = await bugFileSetup(CUT_DID_NOT_WORK_FILE);
    const [plan] = setup.cutPlans.current().plans;
    expect(plan.outlineFaceIds).toEqual([CUT_DID_NOT_WORK_FRONT_FACE]);
    for (const spot of INSIDE_THE_U) {
      // The drawn front face is nearer the pen than the removed piece.
      const screen = setup.viewport.toScreen(spot);
      expect(setup.picking.faceAt(screen).tag.id).toBe(CUT_DID_NOT_WORK_FRONT_FACE);
      expect(hover(setup, spot).highlight).toEqual([plan]);
    }
  });

  it('finds it with the front face chosen too, and cuts on a tap', async () => {
    const setup = await bugFileSetup(CUT_DID_NOT_WORK_FILE);
    setup.session.setOpenObject(CUT_DID_NOT_WORK_OBJECT);
    setup.session.setSelection([{ objectId: CUT_DID_NOT_WORK_OBJECT, kind: 'face', id: CUT_DID_NOT_WORK_FRONT_FACE }]);
    for (const spot of INSIDE_THE_U) expect(hover(setup, spot).highlight).toHaveLength(1);
    tap(setup, INSIDE_THE_U[0]);
    await setup.backgroundEdits.settled();
    expect(setup.doc.status.message).toBe('Cut it out. Undo puts it back.');
    expect(setup.doc.cuts()).toEqual([]);
  });
});

// The user started this line a few pixels off the edge that runs along x = 1.
const CORNER_ARCH_FILE = 'bugs/corner-arch.json';
const CORNER_ARCH_EDGE_X = 1;

// Where the pen went for a cut line. The line keeps only the hand wobble's
// share of how far the pen strayed to the side.
function penPath(cutLine, { handWobble, strokeSegments }) {
  const points = cutLine.curve.points.map(([along, side]) => [along, side / handWobble]);
  return cutLinePoints({ ...cutLine, curve: { ...cutLine.curve, points } }, strokeSegments);
}

describe('cut tool: an edge in a view with depth', () => {
  it('starts the arc of corner-arch.json on the edge next to the pen, so it cuts the corner off', async () => {
    const setup = await bugFileSetup(CORNER_ARCH_FILE);
    const [drawn] = setup.doc.cuts();
    setup.tool.clear();
    dragThrough(setup, penPath(drawn, setup.session.settings));
    const [redrawn] = setup.doc.cuts();
    expect(redrawn.a[0]).toBe(CORNER_ARCH_EDGE_X);
    expect((await setup.cutPlans.find()).plans).toHaveLength(1);
  });
});
