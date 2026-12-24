// The Draw tool: its feedback during a drag, and the one edit it makes when
// the pen lifts.
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/app/session.js';
import { toolEvent } from '../../src/input/pointer.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { createDrawTool } from '../../src/tools/drawTool.js';
import { sceneCounts } from '../../src/ui/status.js';
import { memoryStorage } from '../app/fakes.js';
import { queryParts } from '../query/viewHelpers.js';

const CAMERA = [3, 4, 5];
const TARGET = [0.5, 0.5, 0.5];
const BOX_OBJECT = 'o2';
// Box point 6 sits at (1, 0, 1), on the ground.
const GROUND_POINT = 6;
const DRAG_SPOTS = 10;
// The pen wanders this far to the side, as a share of the line's length on
// screen, so a hand-drawn line has wobble to keep.
const WOBBLE_SHARE = 0.1;

// `openObject` is the object that is open before the tool starts, or null.
function drawSetup(fileName, settingChanges = {}, openObject = null) {
  const parts = queryParts(fileName, CAMERA, TARGET);
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document: parts.doc });
  for (const [name, value] of Object.entries({ handWobble: 0, ...settingChanges })) session.setSetting(name, value);
  if (openObject) session.setOpenObject(openObject);
  const tool = createDrawTool({ document: parts.doc, session, viewport: parts.viewport, picking: parts.picking, snapping: parts.snapping });
  return { ...parts, session, tool };
}

function event(setup, screen, pressed, keys = {}) {
  return toolEvent({ screen, pressed, keys, settings: setup.session.settings });
}

// Presses at `from`, moves to `to` in a few steps with an optional sideways
// wobble, and returns the feedback before the pen lifts. `lift` false leaves
// the pen down.
function drag(setup, from, to, { wobble = 0, lift = true, keys = {} } = {}) {
  const a = setup.viewport.toScreen(from);
  const b = setup.viewport.toScreen(to);
  const side = [-(b[1] - a[1]), b[0] - a[0]];
  setup.tool.down(event(setup, a, true, keys));
  for (let step = 1; step <= DRAG_SPOTS; step++) {
    const share = step / DRAG_SPOTS;
    const bow = Math.sin(share * Math.PI) * wobble;
    setup.tool.move(event(setup, [a[0] + (b[0] - a[0]) * share + side[0] * bow, a[1] + (b[1] - a[1]) * share + side[1] * bow], true, keys));
  }
  setup.tool.move(event(setup, b, true, keys));
  const feedback = setup.tool.feedback();
  if (lift) setup.tool.up(event(setup, b, false, keys));
  return feedback;
}

function lastEdge(doc, objectId = BOX_OBJECT) {
  const edges = doc.toData().model.shapes.find((shape) => shape.id === doc.scene.object(objectId).shape).edges;
  return edges[edges.length - 1];
}

describe('draw tool: feedback', () => {
  it('shows only a marker while the pen hovers', () => {
    const setup = drawSetup('box.json', {}, BOX_OBJECT);
    setup.tool.move(event(setup, setup.viewport.toScreen([1, 0, 1]), false));
    const feedback = setup.tool.feedback();
    expect(feedback.lines).toEqual([]);
    expect(feedback.markers).toEqual([{ position: [1, 0, 1], kind: 'snapped', label: 'point' }]);
    expect(feedback.cursor).toBe('crosshair');
  });

  it('shows the live line, the ink, the drawing plane and the status during a drag', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    const feedback = drag(setup, [2, 0, 0], [3, 0, 0], { lift: false });
    expect(feedback.lines.map((line) => line.style)).toEqual(['x', 'ink']);
    expect(feedback.lines[0].points[0]).toEqual([2, 0, 0]);
    expect(feedback.plane.rail).toBe('x');
    expect(feedback.markers.at(-1)).toEqual({ position: [3, 0, 0], kind: 'snapped', label: 'grid' });
    expect(feedback.status).toBe('Line along X · 1.00 long · on the grid');
    expect(setup.doc.canUndo).toBe(false);
  });

  it('leaves the drawing plane out when it is turned off', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x', showDrawingPlane: false });
    expect(drag(setup, [2, 0, 0], [3, 0, 0], { lift: false }).plane).toBeNull();
  });

  it('draws nothing after cancel', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [2, 0, 0], [3, 0, 0], { lift: false });
    setup.tool.cancel();
    setup.tool.up(event(setup, setup.viewport.toScreen([3, 0, 0]), false));
    expect(setup.tool.feedback().lines).toEqual([]);
    expect(setup.doc.canUndo).toBe(false);
  });
});

describe('draw tool: the edit', () => {
  it('adds one line as one undo step named Draw line', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [2, 0, 0], [3, 0, 0]);
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts())).toMatchObject({ points: 10, lines: 13 });
    expect(setup.doc.status.message).toBe('Draw line');
    setup.doc.undo();
    expect(setup.doc.canUndo).toBe(false);
  });

  it('joins the point it starts on', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' }, BOX_OBJECT);
    drag(setup, [1, 0, 1], [2, 0, 1]);
    const edge = lastEdge(setup.doc);
    expect(edge.a).toBe(GROUND_POINT);
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts()).points).toBe(9);
  });

  it('makes a new object for the first line in an empty scene', () => {
    const setup = drawSetup(null, { lineDirection: 'x' });
    drag(setup, [0, 0, 0], [1, 0, 0]);
    expect(setup.doc.scene.objects()).toHaveLength(1);
  });

  it('keeps a straight line straight with hand wobble at 0', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' }, BOX_OBJECT);
    drag(setup, [2, 0, 0], [3, 0, 0], { wobble: WOBBLE_SHARE });
    const edge = lastEdge(setup.doc);
    expect(edge.curve).toEqual({ type: 'line' });
    expect(edge.segments ?? 1).toBe(1);
  });

  it('keeps the wobble as a stroke, with the stroke settings', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x', handWobble: 1, strokeSegments: 24, maximumStrokePoints: 5 }, BOX_OBJECT);
    drag(setup, [2, 0, 0], [3, 0, 0], { wobble: WOBBLE_SHARE });
    const edge = lastEdge(setup.doc);
    expect(edge.curve.type).toBe('stroke');
    expect(edge.segments).toBe(24);
    expect(edge.curve.points.length).toBeLessThanOrEqual(5);
  });

  it('finishes a box from three lines in one undo step, with the face detail setting', () => {
    const setup = drawSetup(null, { boxFromThreeLines: true, patchDetail: 4, snapToGrid: true });
    for (const [axis, end] of [
      ['x', [1, 0, 0]],
      ['z', [0, 0, 1]],
      ['y', [0, 1, 0]],
    ]) {
      setup.session.setSetting('lineDirection', axis);
      drag(setup, [0, 0, 0], end);
    }
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts())).toMatchObject({ points: 8, lines: 12, faces: 6 });
    expect(setup.doc.status.message).toBe('Finished the box from three lines');
    const faces = setup.doc.toData().model.shapes[0].faces;
    expect(faces.every((face) => face.detail === 4)).toBe(true);
    // One undo takes back the third line and the rest of the box with it.
    setup.doc.undo();
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts())).toMatchObject({ points: 3, lines: 2, faces: 0 });
  });
});

describe('draw tool: the open object', () => {
  it('makes a new object for a line when nothing is open, and opens it, in one undo step', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [2, 0, 0], [3, 0, 0]);
    const objectIds = setup.doc.scene.objects().map((object) => object.id);
    expect(objectIds).toHaveLength(2);
    expect(setup.session.openObjectId).toBe(objectIds[1]);
    setup.doc.undo();
    expect(setup.doc.canUndo).toBe(false);
    expect(setup.session.openObjectId).toBeNull();
  });

  it('puts every new line into the open object', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [2, 0, 0], [3, 0, 0]);
    const openId = setup.session.openObjectId;
    setup.session.setSetting('lineDirection', 'z');
    drag(setup, [3, 0, 0], [3, 0, 1]);
    expect(setup.doc.scene.objects()).toHaveLength(2);
    expect(setup.doc.scene.shapeOfObject(openId).edges()).toHaveLength(2);
    expect(setup.doc.scene.shapeOfObject(openId).points()).toHaveLength(3);
  });

  it('only lines up with a point of a closed object, and does not join it', () => {
    const setup = drawSetup('box.json');
    const feedback = drag(setup, [2, 0, 1], [1, 0, 1]);
    expect(feedback.markers.at(-1)).toEqual({ position: [1, 0, 1], kind: 'snapped', label: 'point · Box', tone: 'lineUp' });
    expect(feedback.status).toBe('Line to a point · 1.00 long · lined up with a point of Box');
    const box = setup.doc.scene.shapeOfObject(BOX_OBJECT);
    expect(box.points()).toHaveLength(8);
    expect(box.edges()).toHaveLength(12);
    const newObject = setup.doc.scene.shapeOfObject(setup.session.openObjectId);
    expect(newObject.points().map((point) => newObject.pointPosition(point.id))).toEqual([
      [2, 0, 1],
      [1, 0, 1],
    ]);
  });

  it('joins a point of the open object, and lines up with one of another object', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [2, 0, 0], [3, 0, 0]);
    setup.tool.move(event(setup, setup.viewport.toScreen([3, 0, 0]), false));
    expect(setup.tool.feedback().markers).toEqual([{ position: [3, 0, 0], kind: 'snapped', label: 'point' }]);
    setup.tool.move(event(setup, setup.viewport.toScreen([1, 0, 1]), false));
    expect(setup.tool.feedback().markers).toEqual([{ position: [1, 0, 1], kind: 'snapped', label: 'point · Box', tone: 'lineUp' }]);
  });
});

describe('draw tool: the "Make new object" button', () => {
  it('shows for a line that touches nothing in the open object', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' }, BOX_OBJECT);
    drag(setup, [2, 0, 0], [3, 0, 0]);
    expect(setup.session.looseLine).toEqual({ objectId: BOX_OBJECT, edgeId: lastEdge(setup.doc).id });
  });

  it('does not show for a line that joins the open object, or for the first line of a new object', () => {
    const joined = drawSetup('box.json', { lineDirection: 'x' }, BOX_OBJECT);
    drag(joined, [1, 0, 1], [2, 0, 1]);
    expect(joined.session.looseLine).toBeNull();
    const first = drawSetup('box.json', { lineDirection: 'x' });
    drag(first, [2, 0, 0], [3, 0, 0]);
    expect(first.session.looseLine).toBeNull();
  });

  it('goes away on the next edit and when the tool stops, but not on cancel', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' }, BOX_OBJECT);
    drag(setup, [2, 0, 0], [3, 0, 0]);
    setup.tool.cancel();
    expect(setup.session.looseLine).not.toBeNull();
    setup.tool.stop();
    expect(setup.session.looseLine).toBeNull();
    drag(setup, [2, 0, 2], [3, 0, 2]);
    expect(setup.session.looseLine).not.toBeNull();
    setup.doc.undo();
    expect(setup.session.looseLine).toBeNull();
  });
});

// The middle of the box's top face, y = 1, and spots on it.
const TOP_FACE_MIDDLE = Object.freeze([0.5, 1, 0.5]);
const TOP_FACE_HEIGHT = 1;
const ON_TOP_START = Object.freeze([0.25, 1, 0.25]);
const ON_TOP_END = Object.freeze([0.75, 1, 0.75]);
// Box point 7 sits at (1, 1, 1), a corner of the top face.
const TOP_CORNER = Object.freeze([1, 1, 1]);
const TOP_CORNER_POINT = 7;
const POSITION_DIGITS = 6;

// The box open, with its top face chosen.
function topFaceSetup(settingChanges = {}) {
  const setup = drawSetup('box.json', { snapToGrid: false, ...settingChanges }, BOX_OBJECT);
  setup.session.setSelection([setup.picking.faceAt(setup.viewport.toScreen(TOP_FACE_MIDDLE)).tag]);
  return setup;
}

function lastLineEnds(setup) {
  const shape = setup.doc.scene.shapeOfObject(BOX_OBJECT);
  const edge = shape.edge(lastEdge(setup.doc).id);
  return [shape.pointPosition(edge.a), shape.pointPosition(edge.b)];
}

describe('draw tool: on the chosen face', () => {
  it('says so in the status while no line is drawn', () => {
    const setup = topFaceSetup();
    expect(setup.tool.feedback().status).toBe('On the chosen face');
  });

  it('puts both ends of the line on the face plane, in the open object', () => {
    const setup = topFaceSetup({ lineDirection: 'free' });
    drag(setup, ON_TOP_START, ON_TOP_END);
    for (const end of lastLineEnds(setup)) expect(end[1]).toBeCloseTo(TOP_FACE_HEIGHT, POSITION_DIGITS);
    const [start, end] = lastLineEnds(setup);
    expect(start[0]).toBeCloseTo(ON_TOP_START[0], POSITION_DIGITS);
    expect(end[2]).toBeCloseTo(ON_TOP_END[2], POSITION_DIGITS);
    expect(setup.doc.scene.objects()).toHaveLength(1);
  });

  it('keeps an axis that lies on the face, and makes a line free when its axis leaves the face', () => {
    const alongX = topFaceSetup({ lineDirection: 'x' });
    expect(drag(alongX, ON_TOP_START, ON_TOP_END).status).toMatch(/^Line along X/);
    const xEnd = lastLineEnds(alongX)[1];
    expect([xEnd[1], xEnd[2]]).toEqual([TOP_FACE_HEIGHT, ON_TOP_START[2]]);
    const alongY = topFaceSetup({ lineDirection: 'y' });
    expect(drag(alongY, ON_TOP_START, ON_TOP_END).status).toMatch(/^Line freely/);
    expect(lastLineEnds(alongY)[1][1]).toBeCloseTo(TOP_FACE_HEIGHT, POSITION_DIGITS);
  });

  it('joins a point on the face, and no point off it can pull the end away', () => {
    const setup = topFaceSetup({ lineDirection: 'free' });
    drag(setup, ON_TOP_START, TOP_CORNER);
    expect(lastEdge(setup.doc).b).toBe(TOP_CORNER_POINT);
    // On screen, ground point 6 at (1, 0, 1) is under the pen, but it is off the face.
    const feedback = drag(setup, ON_TOP_START, [1, 0, 1]);
    expect(feedback.markers.at(-1).kind).toBe('free');
    expect(lastLineEnds(setup)[1][1]).toBeCloseTo(TOP_FACE_HEIGHT, POSITION_DIGITS);
  });

  it('keeps a hand-drawn wobble on the face', () => {
    const setup = topFaceSetup({ lineDirection: 'free', handWobble: 1 });
    drag(setup, ON_TOP_START, ON_TOP_END, { wobble: WOBBLE_SHARE });
    const edge = lastEdge(setup.doc);
    expect(edge.curve.type).toBe('stroke');
    expect(Math.abs(edge.curve.n[1])).toBe(1);
  });
});
