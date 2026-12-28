// The Draw tool: its feedback during a drag, and the one edit it makes when
// the pen lifts.
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/app/session.js';
import { toolEvent } from '../../src/input/pointer.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { curves } from '../../src/core/curves.js';
import { isLoose } from '../../src/modeling/measure.js';
import { createDrawTool } from '../../src/tools/drawTool.js';
import { sceneCounts } from '../../src/ui/status.js';
import { memoryStorage } from '../app/fakes.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { queryParts, queryPartsForModel } from '../query/viewHelpers.js';
import { dragThrough, levelCircle } from './toolSetup.js';

const CAMERA = [3, 4, 5];
const TARGET = [0.5, 0.5, 0.5];
const BOX_OBJECT = 'o2';
// Box point 6 sits at (1, 0, 1), on the ground.
const GROUND_POINT = 6;
const DRAG_SPOTS = 10;
// A square inside the box's top face, y = 1.
const HOLE_CORNERS = Object.freeze([[0.25, 1, 0.25], [0.75, 1, 0.25], [0.75, 1, 0.75], [0.25, 1, 0.75]]);
// The pen wanders this far to the side, as a share of the line's length on
// screen, so a hand-drawn line has wobble to keep.
const WOBBLE_SHARE = 0.1;

// `openObject` is the object that is open before the tool starts, or null.
function drawSetup(fileName, settingChanges = {}, openObject = null) {
  return drawSetupOn(queryParts(fileName, CAMERA, TARGET), settingChanges, openObject);
}

// The same on parts that a test made itself.
function drawSetupOn(parts, settingChanges = {}, openObject = null) {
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
    expect(edge.curve.type).toBe('path');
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
  it('makes a new object for a line with both ends on nothing when nothing is open, and opens it, in one undo step', () => {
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

  it('only lines up with a point of a closed object while another object is open, and does not join it', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [3, 0, 1], [2, 0, 1]);
    setup.session.setSetting('lineDirection', 'auto');
    const feedback = drag(setup, [2, 0, 1], [1, 0, 1]);
    expect(feedback.markers.at(-1)).toEqual({ position: [1, 0, 1], kind: 'snapped', label: 'point · Box', tone: 'lineUp' });
    expect(feedback.status).toBe('Line to a point · 1.00 long · lined up with a point of Box');
    const box = setup.doc.scene.shapeOfObject(BOX_OBJECT);
    expect(box.points()).toHaveLength(8);
    expect(box.edges()).toHaveLength(12);
    const newObject = setup.doc.scene.shapeOfObject(setup.session.openObjectId);
    expect(newObject.points().map((point) => newObject.pointPosition(point.id))).toEqual([
      [3, 0, 1],
      [2, 0, 1],
      [1, 0, 1],
    ]);
  });

  it('joins a point of the open object, and starts in the object of any other point', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [2, 0, 0], [3, 0, 0]);
    setup.tool.move(event(setup, setup.viewport.toScreen([3, 0, 0]), false));
    expect(setup.tool.feedback().markers).toEqual([{ position: [3, 0, 0], kind: 'snapped', label: 'point' }]);
    setup.tool.move(event(setup, setup.viewport.toScreen([1, 0, 1]), false));
    expect(setup.tool.feedback().markers).toEqual([{ position: [1, 0, 1], kind: 'snapped', label: 'point' }]);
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

  it('does not show for a line that only a face with a hole joins to the rest', () => {
    const { doc } = queryParts('box.json', CAMERA, TARGET);
    doc.edit('Make a hole by hand', (scene) => {
      const shape = scene.shapeOfObject(BOX_OBJECT);
      const firstNewId = shape.nextId;
      const corners = HOLE_CORNERS.map((corner) => shape.addPoint(corner));
      const edgeIds = corners.map((a, index) => shape.addEdge({ a, b: corners[(index + 1) % corners.length] }));
      expect(isLoose(shape, edgeIds[0], firstNewId)).toBe(true);
      const top = shape.faces().find((face) => shape.loopPoints(face.loops[0]).every((id) => shape.pointPosition(id)[1] === 1));
      shape.updateFace(top.id, { loops: [...top.loops, edgeIds] });
      expect(isLoose(shape, edgeIds[0], firstNewId)).toBe(false);
    });
  });

  it('does not show for a line that joins an older loose line', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' }, BOX_OBJECT);
    drag(setup, [2, 0, 0], [3, 0, 0]);
    drag(setup, [3, 0, 0], [4, 0, 0]);
    expect(setup.session.looseLine).toBeNull();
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
    expect(edge.curve.type).toBe('path');
    expect(Math.abs(edge.curve.n[1])).toBe(1);
  });
});

// Both points of the first line of o4 in the tile "want to join". They are
// points of o2, and o4's line ran between them.
const TILE_START_POINT = 109;
const TILE_END_POINT = 102;
const TILE_OBJECT = 'o2';
const TILE_DUPLICATE_OBJECT = 'o4';
const TILE_CAMERA = Object.freeze([2.5, 3.5, 5]);
const TILE_TARGET = Object.freeze([0.3, 1.2, 2]);

// Another object at (2, 0, 2) to (3, 0, 2), drawn and then closed, so the
// box and it are both closed.
const OTHER_START = Object.freeze([2, 0, 2]);
const OTHER_END = Object.freeze([3, 0, 2]);

function withOtherObject() {
  const setup = drawSetup('box.json', { lineDirection: 'x' });
  drag(setup, OTHER_START, OTHER_END);
  const otherId = setup.session.openObjectId;
  setup.session.setOpenObject(null);
  setup.session.setSetting('lineDirection', 'free');
  return { setup, otherId };
}

function pointPositions(shape) {
  return shape.points().map((point) => shape.pointPosition(point.id));
}

describe('draw tool: a line that touches an object with nothing open', () => {
  it('goes into the object of the point it starts on, joins that point and opens the object, in one undo step', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    setup.tool.move(event(setup, setup.viewport.toScreen([1, 0, 1]), false));
    expect(setup.tool.feedback().markers).toEqual([{ position: [1, 0, 1], kind: 'snapped', label: 'point' }]);
    drag(setup, [1, 0, 1], [2, 0, 1]);
    expect(setup.doc.scene.objects()).toHaveLength(1);
    expect(lastEdge(setup.doc).a).toBe(GROUND_POINT);
    expect(setup.doc.scene.shapeOfObject(BOX_OBJECT).points()).toHaveLength(9);
    expect(setup.session.openObjectId).toBe(BOX_OBJECT);
    expect(setup.session.looseLine).toBeNull();
    setup.doc.undo();
    expect(setup.doc.canUndo).toBe(false);
    expect(setup.doc.scene.shapeOfObject(BOX_OBJECT).points()).toHaveLength(8);
  });

  it('goes into the object of the point it ends on when it starts on nothing', () => {
    const setup = drawSetup('box.json');
    const feedback = drag(setup, [2, 0, 1], [1, 0, 1]);
    expect(feedback.markers.at(-1)).toEqual({ position: [1, 0, 1], kind: 'snapped', label: 'point' });
    expect(feedback.status).toBe('Line to a point · 1.00 long · joined to a point');
    expect(setup.doc.scene.objects()).toHaveLength(1);
    const edge = lastEdge(setup.doc);
    expect(edge.b).toBe(GROUND_POINT);
    const box = setup.doc.scene.shapeOfObject(BOX_OBJECT);
    expect(box.pointPosition(edge.a)).toEqual([2, 0, 1]);
    expect(setup.session.openObjectId).toBe(BOX_OBJECT);
  });

  it('goes into the start object when the start and the end are on two objects, with a new point at the end', () => {
    const { setup, otherId } = withOtherObject();
    drag(setup, OTHER_START, [1, 0, 1]);
    expect(setup.doc.scene.objects()).toHaveLength(2);
    expect(setup.session.openObjectId).toBe(otherId);
    expect(pointPositions(setup.doc.scene.shapeOfObject(otherId))).toEqual([[...OTHER_START], [...OTHER_END], [1, 0, 1]]);
    const box = setup.doc.scene.shapeOfObject(BOX_OBJECT);
    expect(box.points()).toHaveLength(8);
    expect(box.edges()).toHaveLength(12);
  });

  it('goes into the box when it starts on the box and ends on the other object', () => {
    const { setup, otherId } = withOtherObject();
    drag(setup, [1, 0, 1], OTHER_START);
    expect(setup.session.openObjectId).toBe(BOX_OBJECT);
    expect(lastEdge(setup.doc).a).toBe(GROUND_POINT);
    expect(setup.doc.scene.shapeOfObject(BOX_OBJECT).points()).toHaveLength(9);
    expect(setup.doc.scene.shapeOfObject(otherId).points()).toHaveLength(2);
  });

  it('goes into the object of the point it starts on while another object is open, and opens it', () => {
    const { setup, otherId } = withOtherObject();
    setup.session.setOpenObject(otherId);
    drag(setup, [1, 0, 1], OTHER_START);
    expect(setup.session.openObjectId).toBe(BOX_OBJECT);
    expect(lastEdge(setup.doc).a).toBe(GROUND_POINT);
    expect(setup.doc.scene.shapeOfObject(BOX_OBJECT).points()).toHaveLength(9);
    expect(pointPositions(setup.doc.scene.shapeOfObject(otherId))).toEqual([[...OTHER_START], [...OTHER_END]]);
  });

  it('goes into the object of the line it starts on while another object is open, and opens it', () => {
    const { setup, otherId } = withOtherObject();
    setup.session.setOpenObject(otherId);
    drag(setup, [1, 1, 0.5], [2, 1, 0.5]);
    expect(setup.session.openObjectId).toBe(BOX_OBJECT);
    // The box's 12 lines, one more because the start splits its line, and the new line.
    expect(setup.doc.scene.shapeOfObject(BOX_OBJECT).edges()).toHaveLength(14);
    expect(setup.doc.scene.shapeOfObject(otherId).edges()).toHaveLength(1);
  });

  it('goes into the object of the face it starts on, and opens it', () => {
    for (const openFirst of [false, true]) {
      const { setup, otherId } = withOtherObject();
      if (openFirst) setup.session.setOpenObject(otherId);
      setup.session.setSetting('handWobble', 1);
      const feedback = dragThrough(setup, levelCircle([0.5, 1, 0.5], 0.3));
      expect(feedback.markers.at(-1).label).toBe('point');
      expect(setup.session.openObjectId).toBe(BOX_OBJECT);
      const circle = lastEdge(setup.doc);
      expect(circle.b).toBe(circle.a);
      expect(setup.doc.scene.shapeOfObject(otherId).edges()).toHaveLength(1);
    }
  });

  it('offers a new object for a line on a face of another object that touches nothing there', () => {
    const { setup, otherId } = withOtherObject();
    setup.session.setOpenObject(otherId);
    drag(setup, ON_TOP_START, ON_TOP_END);
    expect(setup.session.openObjectId).toBe(BOX_OBJECT);
    expect(setup.session.looseLine).toEqual({ objectId: BOX_OBJECT, edgeId: lastEdge(setup.doc).id });
  });

  it('stays in the open object when it starts in empty space and only ends on a point of another object', () => {
    const { setup, otherId } = withOtherObject();
    setup.session.setOpenObject(otherId);
    const feedback = drag(setup, [2, 0, 1], [1, 0, 1]);
    expect(feedback.markers.at(-1)).toEqual({ position: [1, 0, 1], kind: 'snapped', label: 'point · Box', tone: 'lineUp' });
    expect(setup.session.openObjectId).toBe(otherId);
    expect(setup.doc.scene.shapeOfObject(BOX_OBJECT).points()).toHaveLength(8);
    expect(pointPositions(setup.doc.scene.shapeOfObject(otherId))).toEqual([[...OTHER_START], [...OTHER_END], [2, 0, 1], [1, 0, 1]]);
  });

  it('redraws the first line of o4 in the tile "want to join" into o2, with no new object and no new points', () => {
    const { model } = readShapeFile('bugs/want-to-join.json');
    const objects = model.objects.filter((object) => object.id !== TILE_DUPLICATE_OBJECT);
    const shapes = model.shapes.filter((shape) => objects.some((object) => object.shape === shape.id));
    const setup = drawSetupOn(queryPartsForModel({ ...model, objects, shapes }, TILE_CAMERA, TILE_TARGET), { lineDirection: 'free' });
    const shape = setup.doc.scene.shapeOfObject(TILE_OBJECT);
    const pointCount = shape.points().length;
    drag(setup, shape.pointPosition(TILE_START_POINT), shape.pointPosition(TILE_END_POINT));
    expect(setup.doc.scene.objects().map((object) => object.id)).toEqual([TILE_OBJECT]);
    expect(setup.doc.scene.shapeOfObject(TILE_OBJECT).points()).toHaveLength(pointCount);
    const edge = lastEdge(setup.doc, TILE_OBJECT);
    expect([edge.a, edge.b]).toEqual([TILE_START_POINT, TILE_END_POINT]);
    expect(setup.session.openObjectId).toBe(TILE_OBJECT);
  });
});

// `count` + 1 points of `at(angle)`, with the angle running from `from` to `to`.
function round(count, at, from = 0, to = 2 * Math.PI) {
  return Array.from({ length: count + 1 }, (unused, index) => at(from + ((to - from) * index) / count));
}

const PEN_STEPS = 48;
const CIRCLE_RADIUS = 0.5;
// A circle on the wall plane that faces the camera, from (0, 0, 0) round
// a center at (0.5, 0, 0) and back.
const circle = (angle) => [CIRCLE_RADIUS + CIRCLE_RADIUS * Math.cos(angle + Math.PI), CIRCLE_RADIUS * Math.sin(angle + Math.PI), 0];
// A figure 8 from (1, 0, 0) that crosses itself at the origin.
const figureEight = (angle) => [Math.cos(angle), Math.sin(angle) * Math.cos(angle), 0];
const FREE_HAND = { lineDirection: 'free', handWobble: 1, snapToGrid: false };

function onlyShape(doc) {
  return doc.toData().model.shapes[0];
}

describe('draw tool: closed loops and lines that turn back', () => {
  it('closes a circle that ends on its start into one line with a face', () => {
    const setup = drawSetup(null, FREE_HAND);
    dragThrough(setup, round(PEN_STEPS, circle));
    const shape = onlyShape(setup.doc);
    expect(shape.points).toHaveLength(1);
    expect(shape.edges).toHaveLength(1);
    const [edge] = shape.edges;
    expect(edge.a).toBe(edge.b);
    expect(edge.curve.type).toBe('path');
    expect(edge.curve.u).toBeDefined();
    expect(edge.segments).toBe(32);
    expect(shape.faces.map((face) => face.loops)).toEqual([[[edge.id]]]);
  });

  it('leaves a circle open when it ends near its start but not on it', () => {
    const setup = drawSetup(null, FREE_HAND);
    dragThrough(setup, round(PEN_STEPS, circle, 0, (7 * Math.PI) / 4));
    const shape = onlyShape(setup.doc);
    expect(shape.points).toHaveLength(2);
    expect(shape.edges[0].curve.type).toBe('path');
    expect(shape.faces).toEqual([]);
  });

  it('does not close a loop while hand wobble is 0', () => {
    const setup = drawSetup(null, { ...FREE_HAND, handWobble: 0 });
    dragThrough(setup, round(PEN_STEPS, circle));
    const shape = onlyShape(setup.doc);
    expect(shape.edges).toHaveLength(1);
    expect(shape.edges[0].a).not.toBe(shape.edges[0].b);
    expect(shape.faces).toEqual([]);
  });

  it('keeps a rainbow that bulges past both of its ends, with no face', () => {
    // Three quarters of a circle from (0, 0, 0) over the top to (1, 0, 0).
    const radius = Math.SQRT1_2;
    const rainbow = (angle) => [CIRCLE_RADIUS + radius * Math.cos(angle), CIRCLE_RADIUS + radius * Math.sin(angle), 0];
    const setup = drawSetup(null, FREE_HAND);
    dragThrough(setup, round(PEN_STEPS, rainbow, (5 * Math.PI) / 4, -Math.PI / 4));
    const shape = onlyShape(setup.doc);
    const [edge] = shape.edges;
    expect(edge.a).not.toBe(edge.b);
    const alongs = edge.curve.points.map(([along]) => along);
    expect(Math.min(...alongs)).toBeLessThan(0);
    expect(Math.max(...alongs)).toBeGreaterThan(1);
    expect(shape.faces).toEqual([]);
  });

  it('keeps a closed figure 8 as one line with no face', () => {
    const setup = drawSetup(null, FREE_HAND);
    dragThrough(setup, round(PEN_STEPS, figureEight));
    const shape = onlyShape(setup.doc);
    expect(shape.edges).toHaveLength(1);
    expect(shape.edges[0].a).toBe(shape.edges[0].b);
    expect(shape.faces).toEqual([]);
  });
});

// The app's default 3D view, and the Top and Front views it turns to. Each
// preset keeps the distance from the target.
const VIEW_TARGET = Object.freeze([0, 0.6, 0]);
const VIEW_3D = Object.freeze([4.89, 4.6, 6.23]);
const VIEW_DISTANCE = distance(VIEW_3D, VIEW_TARGET);
const presetCamera = (direction) => {
  const length = Math.hypot(...direction);
  return VIEW_TARGET.map((value, axis) => value + (direction[axis] / length) * VIEW_DISTANCE);
};
const VIEW_TOP = presetCamera([0, 1, 0.0001]);
const VIEW_FRONT = presetCamera([0, 0, 1]);
// A rough ring of pen spots on screen: its middle, its radius and how much
// it wobbles, in pixels, and how many spots it has.
const RING_MIDDLE = Object.freeze([400, 330]);
const RING_RADIUS = 100;
const RING_WOBBLE = 4;
const RING_WAVES = 5;
const RING_SPOTS = 50;
// A ring that misses its start ends this many pixels short of it.
const MISS_PIXELS = 15;
// The finished line, seen from the camera, stays this close to the pen.
const PEN_MATCH_PIXELS = 3;
const SAMPLE_COUNT = 256;
const NORMAL_DIGITS = 3;
const CURVE_HAND = { handWobble: 1, snapToGrid: false };

function distance(first, second) {
  return Math.hypot(...first.map((value, axis) => value - second[axis]));
}

// The pen spots of a rough ring that starts at its right side. With `miss`,
// it stops that many pixels short of its start; else it ends on its start.
function ringScreens(middle = RING_MIDDLE, miss = 0) {
  const lastAngle = 2 * Math.PI - miss / RING_RADIUS;
  return Array.from({ length: RING_SPOTS + 1 }, (unused, index) => {
    const angle = (lastAngle * index) / RING_SPOTS;
    const radius = index === 0 || (index === RING_SPOTS && !miss) ? RING_RADIUS : RING_RADIUS + RING_WOBBLE * Math.sin(RING_WAVES * angle);
    return [middle[0] + radius * Math.cos(angle), middle[1] + radius * Math.sin(angle)];
  });
}

function penThrough(setup, screens) {
  setup.tool.down(event(setup, screens[0], true));
  for (const screen of screens.slice(1)) setup.tool.move(event(setup, screen, true));
  setup.tool.up(event(setup, screens[screens.length - 1], false));
}

// A setup whose session camera matches its viewport, so the start in empty
// space can use the camera's target.
function viewSetup(fileName, cameraPosition, settingChanges = {}, openObject = null) {
  const setup = drawSetupOn(queryParts(fileName, cameraPosition, VIEW_TARGET), settingChanges, openObject);
  setup.session.setCamera({ position: cameraPosition, target: VIEW_TARGET });
  return setup;
}

// The last line drawn, with its ends and its sampled curve in world space.
function drawnLine(setup) {
  const objectId = setup.doc.scene.objects().at(-1).id;
  const shape = setup.doc.scene.shapeOfObject(objectId);
  const edge = lastEdge(setup.doc, objectId);
  const space = setup.doc.scene.space(objectId);
  const a = space.toWorld(shape.pointPosition(edge.a));
  const b = space.toWorld(shape.pointPosition(edge.b));
  const samples = curves[edge.curve.type].sample(edge.curve, shape.pointPosition(edge.a), shape.pointPosition(edge.b), SAMPLE_COUNT).map((sample) => space.toWorld(sample.point));
  return { edge, a, b, samples, faces: setup.doc.toData().model.shapes.find((data) => data.id === setup.doc.scene.object(objectId).shape).faces };
}

function towardCamera(setup) {
  return setup.viewport.lookDirection().map((value) => -value);
}

function expectSameDirection(actual, expected) {
  actual.forEach((value, axis) => expect(value).toBeCloseTo(expected[axis], NORMAL_DIGITS));
}

// Every sample of the line lies on the plane through `a` with the path normal.
function expectFlatOnItsPlane({ edge, a, samples }) {
  for (const sample of samples) {
    const offset = sample.map((value, axis) => value - a[axis]);
    expect(Math.abs(offset.reduce((sum, value, axis) => sum + value * edge.curve.n[axis], 0))).toBeLessThan(ON_PLANE_METERS);
  }
}

// Seen from the camera, each pen spot lies on the finished line.
function expectLooksLikeThePen(setup, line, screens) {
  const onScreen = line.samples.map((sample) => setup.viewport.toScreen(sample));
  for (const screen of screens) {
    expect(Math.min(...onScreen.map((spot) => Math.hypot(spot[0] - screen[0], spot[1] - screen[1])))).toBeLessThan(PEN_MATCH_PIXELS);
  }
}

const ON_PLANE_METERS = 0.001;

describe("draw tool: a curve's plane is picked when the pen goes down", () => {
  it('puts a closed ring from the default 3D view on the plane square to the view, with a face', () => {
    const setup = viewSetup(null, VIEW_3D, CURVE_HAND);
    const screens = ringScreens();
    penThrough(setup, screens);
    const line = drawnLine(setup);
    expect(line.edge.a).toBe(line.edge.b);
    expectSameDirection(line.edge.curve.n, towardCamera(setup));
    expect(line.faces).toHaveLength(1);
    expectFlatOnItsPlane(line);
    expectLooksLikeThePen(setup, line, screens);
  });

  it('puts the same ring ending 15 px short of its start on the same plane, as an open line', () => {
    const closed = viewSetup(null, VIEW_3D, CURVE_HAND);
    penThrough(closed, ringScreens());
    const open = viewSetup(null, VIEW_3D, CURVE_HAND);
    const screens = ringScreens(RING_MIDDLE, MISS_PIXELS);
    penThrough(open, screens);
    const line = drawnLine(open);
    expect(line.edge.a).not.toBe(line.edge.b);
    expect(line.faces).toEqual([]);
    expectSameDirection(line.edge.curve.n, drawnLine(closed).edge.curve.n);
    expectFlatOnItsPlane(line);
    expectLooksLikeThePen(open, line, screens);
    // The end is where the pen stopped, not slid along an axis.
    const endScreen = open.viewport.toScreen(line.b);
    expect(Math.hypot(endScreen[0] - screens.at(-1)[0], endScreen[1] - screens.at(-1)[1])).toBeLessThan(PEN_MATCH_PIXELS);
  });

  it('does the same in Auto line direction and in Free', () => {
    for (const lineDirection of ['auto', 'free']) {
      const setup = viewSetup(null, VIEW_3D, { ...CURVE_HAND, lineDirection });
      penThrough(setup, ringScreens(RING_MIDDLE, MISS_PIXELS));
      expectSameDirection(drawnLine(setup).edge.curve.n, towardCamera(setup));
    }
  });

  it('puts a ring in the Top view on the floor', () => {
    const setup = viewSetup(null, VIEW_TOP, CURVE_HAND);
    penThrough(setup, ringScreens());
    const line = drawnLine(setup);
    expect(line.edge.curve.n).toEqual([0, 1, 0]);
    for (const sample of line.samples) expect(sample[1]).toBeCloseTo(0, POSITION_DIGITS);
    const open = viewSetup(null, VIEW_TOP, CURVE_HAND);
    penThrough(open, ringScreens(RING_MIDDLE, MISS_PIXELS));
    expect(drawnLine(open).edge.curve.n).toEqual([0, 1, 0]);
  });

  it('puts a ring in the Front view on the front wall through the target, not far behind it on the floor', () => {
    const setup = viewSetup(null, VIEW_FRONT, CURVE_HAND);
    penThrough(setup, ringScreens());
    const line = drawnLine(setup);
    expect(line.edge.curve.n).toEqual([0, 0, 1]);
    for (const sample of line.samples) expect(sample[2]).toBeCloseTo(VIEW_TARGET[2], POSITION_DIGITS);
    const open = viewSetup(null, VIEW_FRONT, CURVE_HAND);
    penThrough(open, ringScreens(RING_MIDDLE, MISS_PIXELS));
    expect(drawnLine(open).edge.curve.n).toEqual([0, 0, 1]);
    expect(drawnLine(open).a[2]).toBeCloseTo(VIEW_TARGET[2], POSITION_DIGITS);
  });

  it('puts a ring that starts on a face on that face, open or closed', () => {
    for (const miss of [0, MISS_PIXELS]) {
      const setup = drawSetup('box.json', CURVE_HAND, BOX_OBJECT);
      const middle = setup.viewport.toScreen(TOP_FACE_MIDDLE);
      const ringMiddle = [middle[0], middle[1]];
      const small = ringScreens(ringMiddle, miss).map(([x, y]) => [ringMiddle[0] + (x - ringMiddle[0]) / 4, ringMiddle[1] + (y - ringMiddle[1]) / 4]);
      penThrough(setup, small);
      const line = drawnLine(setup);
      expect(line.edge.curve.n).toEqual([0, 1, 0]);
      for (const sample of line.samples) expect(sample[1]).toBeCloseTo(TOP_FACE_HEIGHT, POSITION_DIGITS);
    }
  });

  it('starts a straight line on the face under the pen, not on the ground behind it', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x', snapToGrid: false }, BOX_OBJECT);
    drag(setup, ON_TOP_START, ON_TOP_END);
    expect(lastLineEnds(setup)[0][1]).toBeCloseTo(TOP_FACE_HEIGHT, POSITION_DIGITS);
  });

  it('keeps a chosen face first, even where another face is under the pen', () => {
    // The box's right face, x = 1, is chosen. The ring starts over the top face.
    const setup = drawSetup('box.json', CURVE_HAND, BOX_OBJECT);
    setup.session.setSelection([setup.picking.faceAt(setup.viewport.toScreen([1, 0.5, 0.5])).tag]);
    const middle = setup.viewport.toScreen(TOP_FACE_MIDDLE);
    const small = ringScreens(middle).map(([x, y]) => [middle[0] + (x - middle[0]) / 4, middle[1] + (y - middle[1]) / 4]);
    penThrough(setup, small);
    const line = drawnLine(setup);
    expect(Math.abs(line.edge.curve.n[0])).toBe(1);
    for (const sample of line.samples) expect(sample[0]).toBeCloseTo(1, POSITION_DIGITS);
  });

  it('shows the plane the line lands on from the press, before the line has an end', () => {
    const setup = viewSetup(null, VIEW_3D, CURVE_HAND);
    setup.tool.down(event(setup, RING_MIDDLE, true));
    const feedback = setup.tool.feedback();
    expectSameDirection(feedback.plane.normal, towardCamera(setup));
    expect(feedback.lines.map((line) => line.style)).toEqual(['ink']);
  });

  it('shows the same plane during the drag that the closed ring lands on', () => {
    const setup = viewSetup(null, VIEW_3D, CURVE_HAND);
    const screens = ringScreens();
    setup.tool.down(event(setup, screens[0], true));
    for (const screen of screens.slice(1)) setup.tool.move(event(setup, screen, true));
    const shown = setup.tool.feedback().plane.normal;
    setup.tool.up(event(setup, screens.at(-1), false));
    expectSameDirection(drawnLine(setup).edge.curve.n, shown);
  });

  it('still snaps a straight hand-drawn line to an axis in Auto from the default 3D view', () => {
    const setup = viewSetup(null, VIEW_3D, { handWobble: 1 });
    for (const [axis, to] of [
      ['X', [1, 0, 0]],
      ['Z', [0, 0, 1]],
      ['Y', [0, 1, 0]],
    ]) {
      const feedback = drag(setup, [0, 0, 0], to, { wobble: WOBBLE_SHARE / 4 });
      expect(feedback.status).toMatch(new RegExp(`^Line (along ${axis}|to a point)`));
      const { b } = drawnLine(setup);
      b.forEach((value, index) => expect(value).toBeCloseTo(to[index], POSITION_DIGITS));
    }
  });

  it('slides the end along a locked axis, with the wobble on the plane that holds the axis nearest the view plane', () => {
    const setup = viewSetup(null, VIEW_FRONT, { ...CURVE_HAND, lineDirection: 'x' });
    const screens = ringScreens(RING_MIDDLE, MISS_PIXELS);
    penThrough(setup, screens);
    const line = drawnLine(setup);
    expect(line.a[1]).toBeCloseTo(line.b[1], POSITION_DIGITS);
    expect(line.a[2]).toBeCloseTo(line.b[2], POSITION_DIGITS);
    expect(line.edge.curve.n).toEqual([0, 0, 1]);
  });
});
