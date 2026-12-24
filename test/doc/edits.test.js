// Each edit in doc/edits.js, on the test shapes and on shapes built here.
import { describe, expect, it } from 'vitest';
import { curves } from '../../src/core/curves.js';
import { writeScene } from '../../src/format/sceneFormat.js';
import { POINT_JOIN_DISTANCE } from '../../src/core/tolerances.js';
import { createScene } from '../../src/doc/scene.js';
import {
  boxFromThreeLines,
  drawLine,
  erase,
  insertSceneData,
  joinObjects,
  joinPoints,
  movePoints,
  separate,
  splitLine,
} from '../../src/doc/edits.js';
import { enclosedVolume, isClosedSurface, readShapeFile, sceneFromFile, sharedLineSigns } from './shapeChecks.js';

const VOLUME_DIGITS = 9;
const POSITION_DIGITS = 9;
const PATCH_DETAIL = 16;
const STROKE_SEGMENTS = 16;
const BOX_OBJECT = 'o2';
// Box ids from test/shapes/buildShapes.js: line 9 runs from point 5 (0, 0, 1)
// to point 6 (1, 0, 1), on the front face 13 and the bottom face 26.
const BOX_LINE = 9;
const BOX_FRONT = 13;
const BOX_BOTTOM = 26;
// The box's faces at x = 1 and at x = 0.
const BOX_RIGHT = 21;
const BOX_LEFT = 24;
// The box's top line at x = 1 is line 10, from point 6 (1, 0, 1) to point 7
// (1, 1, 1). In a copy of the box moved 1 along X, line 12 lies on it.
const BOX_RIGHT_TOP = 10;
const BOX_LEFT_TOP = 12;
const BOX_RIGHT_TOP_ENDS = [6, 7];
const SPLIT_POSITION = [1, 0.5, 1];
// A point this far off a line lands on it, and a point this far off stays
// apart.
const LANDING_GAP = POINT_JOIN_DISTANCE / 2;
const APART_GAP = POINT_JOIN_DISTANCE * 2;
const SQUARE = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]];
const GENTLE_STROKE = { type: 'path', n: [0, 0, 1], points: [[0.25, 0.04], [0.5, -0.03], [0.75, 0.02]] };
// Closer than POINT_JOIN_DISTANCE to the origin.
const NEAR_ORIGIN = [0.00004, 0, 0];

function at(position) {
  return { position };
}

function drawPath(scene, positions, { objectId = null, closed = true, detail } = {}) {
  let target = objectId;
  const count = closed ? positions.length : positions.length - 1;
  for (let index = 0; index < count; index++) {
    target = drawLine(scene, { objectId: target, start: at(positions[index]), end: at(positions[(index + 1) % positions.length]), detail }).objectId;
  }
  return target;
}

function shifted(positions, offset) {
  return positions.map((position) => position.map((value, axis) => value + offset[axis]));
}

function expectOutwardClosed(shape, volume) {
  expect(isClosedSurface(shape)).toBe(true);
  expect(enclosedVolume(shape)).toBeCloseTo(volume, VOLUME_DIGITS);
  for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
}

// A fixed run of edits on the box: split a line, draw across a face, move a
// point, draw a new object and erase a line.
function editTheBox(scene) {
  const { pointId } = splitLine(scene, { objectId: BOX_OBJECT, edgeId: BOX_LINE, t: 0.5 });
  drawLine(scene, { objectId: BOX_OBJECT, start: { pointId }, end: at([0.5, 1, 1]) });
  movePoints(scene, { objectId: BOX_OBJECT, moves: [{ pointId, position: [0.4, 0, 1] }] });
  const { objectId, edgeId } = drawLine(scene, { start: at([3, 0, 0]), end: at([4, 0, 0]), curve: GENTLE_STROKE, segments: STROKE_SEGMENTS });
  drawPath(scene, [[4, 0, 0], [4, 1, 0], [3, 1, 0], [3, 0, 0]], { objectId, closed: false });
  erase(scene, { objectId: BOX_OBJECT, edgeIds: [BOX_LINE] });
  return edgeId;
}

describe('ids', () => {
  it('do not depend on what happened earlier in the session', () => {
    const fresh = sceneFromFile('box.json');
    editTheBox(fresh);
    // A second scene, after other work in other scenes and on itself.
    const busy = createScene();
    drawPath(busy, SQUARE);
    editTheBox(sceneFromFile('box.json'));
    drawPath(sceneFromFile('donut.json'), SQUARE);
    busy.fromData(readShapeFile('box.json').model);
    editTheBox(busy);
    expect(busy.toData()).toEqual(fresh.toData());
    expect(writeScene({ model: busy.toData() })).toBe(writeScene({ model: fresh.toData() }));
  });
});

describe('draw line', () => {
  it('puts the first line in a new object, shape first', () => {
    const scene = createScene();
    expect(drawLine(scene, { start: at([0, 0, 0]), end: at([1, 0, 0]) })).toEqual({ objectId: 'o2', edgeId: 3 });
    expect(scene.object('o2').shape).toBe('s1');
  });

  it('changes nothing for a line with no length', () => {
    const scene = createScene();
    expect(drawLine(scene, { start: at([0, 0, 0]), end: at(NEAR_ORIGIN) })).toBeNull();
    expect(scene.toData().objects).toEqual([]);
    const box = sceneFromFile('box.json');
    const before = box.toData();
    expect(drawLine(box, { objectId: BOX_OBJECT, start: { pointId: 1 }, end: at(NEAR_ORIGIN) })).toBeNull();
    expect(box.toData()).toEqual(before);
  });

  it('reuses a point that is closer than the join distance', () => {
    const scene = createScene();
    const { objectId } = drawLine(scene, { start: at([0, 0, 0]), end: at([1, 0, 0]) });
    drawLine(scene, { objectId, start: at(NEAR_ORIGIN), end: at([0, 1, 0]) });
    expect(scene.shapeOfObject(objectId).points()).toHaveLength(3);
  });

  it('gives a line drawn over an old one the new curve, and keeps its id and faces', () => {
    const scene = sceneFromFile('box.json');
    const shape = scene.shapeOfObject(BOX_OBJECT);
    const faces = shape.faces();
    const result = drawLine(scene, { objectId: BOX_OBJECT, start: { pointId: 6 }, end: { pointId: 5 }, curve: GENTLE_STROKE, segments: STROKE_SEGMENTS });
    expect(result.edgeId).toBe(BOX_LINE);
    const edge = shape.edge(BOX_LINE);
    expect([edge.a, edge.b, edge.segments, edge.curve.type]).toEqual([5, 6, STROKE_SEGMENTS, 'path']);
    // Drawn from 6 to 5, so the stored curve runs the other way.
    expect(edge.curve.points[0]).toEqual([0.25, -0.02]);
    expect(shape.faces()).toEqual(faces);
  });

  it('makes a curve that does not fit its ends straight', () => {
    const scene = createScene();
    const alongTheLine = { type: 'path', n: [1, 0, 0], points: [[0.5, 0.1]] };
    const { objectId, edgeId } = drawLine(scene, { start: at([0, 0, 0]), end: at([1, 0, 0]), curve: alongTheLine });
    expect(scene.shapeOfObject(objectId).edge(edgeId).curve).toEqual({ type: 'line' });
  });
});

describe('erase', () => {
  it('joins the two flat faces of a line back into one, which keeps the lower id and its fields', () => {
    const scene = createScene();
    const objectId = drawPath(scene, SQUARE);
    const shape = scene.shapeOfObject(objectId);
    const { edgeId } = drawLine(scene, { objectId, start: at(SQUARE[0]), end: at(SQUARE[2]) });
    const [lower, higher] = shape.faces();
    shape.updateFace(lower.id, { detail: PATCH_DETAIL });
    shape.updateFace(higher.id, { extras: { from: 'higher' } });
    erase(scene, { objectId, edgeIds: [edgeId] });
    const faces = shape.faces();
    expect(faces.map((face) => [face.id, face.detail, face.extras, face.loops[0].length])).toEqual([[lower.id, PATCH_DETAIL, {}, 4]]);
  });

  it('does not join bent faces', () => {
    const scene = createScene();
    const bent = [[0, 0, 0], [1, 0, 0], [1, 1, 0.5], [0, 1, 0]];
    const objectId = drawPath(scene, [bent[0], bent[2]], { closed: false });
    drawPath(scene, bent, { objectId });
    const shape = scene.shapeOfObject(objectId);
    expect(shape.faces()).toHaveLength(2);
    erase(scene, { objectId, edgeIds: [shape.edgesBetween(1, 2)[0]] });
    expect(shape.faces()).toEqual([]);
  });

  it('removes the faces of a line at a corner of the box, and keeps the points that still have lines', () => {
    const scene = sceneFromFile('box.json');
    const shape = scene.shapeOfObject(BOX_OBJECT);
    erase(scene, { objectId: BOX_OBJECT, edgeIds: [BOX_LINE] });
    expect(shape.faces().map((face) => face.id)).not.toContain(BOX_FRONT);
    expect(shape.faces().map((face) => face.id)).not.toContain(BOX_BOTTOM);
    expect(shape.faces()).toHaveLength(4);
    expect(shape.points()).toHaveLength(8);
  });

  it('erases a point with its lines and faces, and points left with no lines', () => {
    const scene = createScene();
    const objectId = drawPath(scene, SQUARE);
    const shape = scene.shapeOfObject(objectId);
    erase(scene, { objectId, pointIds: [1] });
    expect(shape.faces()).toEqual([]);
    expect(shape.points().map((point) => point.position)).toEqual([SQUARE[1], SQUARE[2], SQUARE[3]]);
    expect(shape.edges()).toHaveLength(2);
  });

  it('removes an object that it leaves empty', () => {
    const scene = createScene();
    const { objectId, edgeId } = drawLine(scene, { start: at([0, 0, 0]), end: at([1, 0, 0]) });
    erase(scene, { objectId, edgeIds: [edgeId] });
    expect(scene.toData().objects).toEqual([]);
    expect(scene.toData().shapes).toEqual([]);
  });

  it('never splits an object', () => {
    const scene = createScene();
    const objectId = drawPath(scene, [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]], { closed: false });
    const shape = scene.shapeOfObject(objectId);
    erase(scene, { objectId, edgeIds: [shape.edgesBetween(2, 4)[0]] });
    expect(scene.objects()).toHaveLength(1);
    expect(shape.connectedPieces()).toHaveLength(2);
  });

  it('erases a face alone and keeps its lines and points', () => {
    const scene = sceneFromFile('box.json');
    const shape = scene.shapeOfObject(BOX_OBJECT);
    erase(scene, { objectId: BOX_OBJECT, faceIds: [BOX_FRONT] });
    expect(shape.hasFace(BOX_FRONT)).toBe(false);
    expect(shape.faces()).toHaveLength(5);
    expect(shape.edges()).toHaveLength(12);
    expect(shape.points()).toHaveLength(8);
    expect(shape.facesUsingEdge(BOX_LINE)).toEqual([BOX_BOTTOM]);
  });

  it('erases faces before lines, so a line erased with its face removes the other face with it', () => {
    const scene = sceneFromFile('box.json');
    const shape = scene.shapeOfObject(BOX_OBJECT);
    erase(scene, { objectId: BOX_OBJECT, faceIds: [BOX_FRONT], edgeIds: [BOX_LINE] });
    expect(shape.hasFace(BOX_FRONT)).toBe(false);
    expect(shape.hasFace(BOX_BOTTOM)).toBe(false);
    expect(shape.hasEdge(BOX_LINE)).toBe(false);
    expect(shape.faces()).toHaveLength(4);
  });

  it('fails loudly on an id of the wrong kind', () => {
    const scene = sceneFromFile('box.json');
    expect(() => erase(scene, { objectId: BOX_OBJECT, edgeIds: [1] })).toThrow('is a point, not a line');
    expect(() => erase(scene, { objectId: BOX_OBJECT, faceIds: [BOX_LINE] })).toThrow();
  });
});

describe('join points', () => {
  it('closes a loop into a face when an end joins another point', () => {
    const scene = createScene();
    const objectId = drawPath(scene, [...SQUARE, [0, -0.25, 0]], { closed: false });
    const shape = scene.shapeOfObject(objectId);
    const loose = shape.points().at(-1).id;
    joinPoints(scene, { objectId, from: loose, into: 1 });
    expect(shape.hasPoint(loose)).toBe(false);
    expect(shape.edges()).toHaveLength(4);
    expect(shape.faces().map((face) => face.loops[0].length)).toEqual([4]);
  });

  it('removes the line between the two points and the faces that collapse', () => {
    const scene = createScene();
    const objectId = drawPath(scene, [[0, 0, 0], [1, 0, 0], [0, 1, 0]]);
    const shape = scene.shapeOfObject(objectId);
    joinPoints(scene, { objectId, from: 2, into: 1 });
    expect(shape.faces()).toEqual([]);
    expect(shape.edges().map((edge) => [edge.a, edge.b])).toEqual([[4, 1]]);
  });

  it('keeps the box closed and pointing outward after a corner joins a split point', () => {
    const scene = sceneFromFile('box.json');
    const shape = scene.shapeOfObject(BOX_OBJECT);
    const { pointId } = splitLine(scene, { objectId: BOX_OBJECT, edgeId: BOX_LINE, t: 0.5 });
    joinPoints(scene, { objectId: BOX_OBJECT, from: pointId, into: 6 });
    expect(shape.edges()).toHaveLength(12);
    expectOutwardClosed(shape, 1);
  });
});

describe('move points', () => {
  it('rounds positions to 6 decimals', () => {
    const scene = sceneFromFile('box.json');
    movePoints(scene, { objectId: BOX_OBJECT, moves: [{ pointId: 7, position: [1.0000004, 1.2345678, 1] }] });
    expect(scene.shapeOfObject(BOX_OBJECT).pointPosition(7)).toEqual([1, 1.234568, 1]);
  });

  it('makes a stroke straight when its ends meet', () => {
    const scene = createScene();
    const { objectId, edgeId } = drawLine(scene, { start: at([0, 0, 0]), end: at([1, 0, 0]), curve: GENTLE_STROKE });
    const shape = scene.shapeOfObject(objectId);
    movePoints(scene, { objectId, moves: [{ pointId: shape.edge(edgeId).b, position: [0, 0, 0] }] });
    expect(shape.edge(edgeId).curve).toEqual({ type: 'line' });
  });
});

describe('split line', () => {
  it('splits a box line in two, and the faces use both halves', () => {
    const scene = sceneFromFile('box.json');
    const shape = scene.shapeOfObject(BOX_OBJECT);
    const { pointId } = splitLine(scene, { objectId: BOX_OBJECT, edgeId: BOX_LINE, t: 0.25 });
    expect(shape.pointPosition(pointId)).toEqual([0.25, 0, 1]);
    expect([shape.edge(BOX_LINE).a, shape.edge(BOX_LINE).b]).toEqual([5, pointId]);
    expect(shape.face(BOX_FRONT).loops[0]).toHaveLength(5);
    expect(shape.face(BOX_BOTTOM).loops[0]).toHaveLength(5);
    expectOutwardClosed(shape, 1);
  });

  it('keeps the wobble on both halves of a drawn path', () => {
    const scene = createScene();
    const { objectId, edgeId } = drawLine(scene, { start: at([0, 0, 0]), end: at([1, 0, 0]), curve: GENTLE_STROKE, segments: STROKE_SEGMENTS });
    const shape = scene.shapeOfObject(objectId);
    // t is a share of the drawn length, so the middle corner is near, not at, 0.5.
    const t = curves.path.closestT(GENTLE_STROKE, [0, 0, 0], [1, 0, 0], [0.5, -0.03, 0]);
    const { pointId } = splitLine(scene, { objectId, edgeId, t });
    const halves = shape.edgesAt(pointId).map((id) => shape.edge(id));
    expect(halves.map((edge) => [edge.curve.type, edge.segments])).toEqual([['path', STROKE_SEGMENTS], ['path', STROKE_SEGMENTS]]);
    expect(shape.pointPosition(pointId)[1]).toBeCloseTo(-0.03, POSITION_DIGITS);
  });

  it('keeps the box closed and pointing outward after a line splits a face', () => {
    const scene = sceneFromFile('box.json');
    const shape = scene.shapeOfObject(BOX_OBJECT);
    drawLine(scene, { objectId: BOX_OBJECT, start: { pointId: 5 }, end: { pointId: 7 } });
    expect(shape.faces()).toHaveLength(7);
    expectOutwardClosed(shape, 1);
  });

  it('refuses a t at an end', () => {
    const scene = sceneFromFile('box.json');
    expect(() => splitLine(scene, { objectId: BOX_OBJECT, edgeId: BOX_LINE, t: 1 })).toThrow('above 0 and below 1');
  });
});

describe('box from three lines', () => {
  function threeLines(ends) {
    const scene = createScene();
    let objectId = null;
    for (const end of ends) objectId = drawLine(scene, { objectId, start: at([0, 0, 0]), end: at(end) }).objectId;
    return { scene, objectId };
  }

  it('finishes a box with closed faces that point outward', () => {
    const { scene, objectId } = threeLines([[2, 0, 0], [0, 0, 1], [0, 1, 0]]);
    expect(boxFromThreeLines(scene, { objectId, pointId: 1, detail: PATCH_DETAIL })).toBe(true);
    const shape = scene.shapeOfObject(objectId);
    expect([shape.points().length, shape.edges().length, shape.faces().length]).toEqual([8, 12, 6]);
    expect(shape.faces().every((face) => face.detail === PATCH_DETAIL)).toBe(true);
    expectOutwardClosed(shape, 2);
  });

  it('copies the wobble of each drawn line onto the lines alongside it', () => {
    const scene = createScene();
    const { objectId } = drawLine(scene, { start: at([0, 0, 0]), end: at([1, 0, 0]), curve: GENTLE_STROKE, segments: STROKE_SEGMENTS });
    drawLine(scene, { objectId, start: at([0, 0, 0]), end: at([0, 1, 0]) });
    drawLine(scene, { objectId, start: at([0, 0, 0]), end: at([0, 0, 1]) });
    boxFromThreeLines(scene, { objectId, pointId: 1 });
    const shape = scene.shapeOfObject(objectId);
    const strokes = shape.edges().filter((edge) => edge.curve.type === 'path');
    expect(strokes).toHaveLength(4);
    for (const edge of strokes) expect(edge.curve).toEqual(GENTLE_STROKE);
  });

  it('makes no box from lines that are too flat or from a busy point', () => {
    const flat = threeLines([[1, 0, 0], [0, 1, 0], [1, 1, 0.01]]);
    expect(boxFromThreeLines(flat.scene, { objectId: flat.objectId, pointId: 1 })).toBe(false);
    const box = sceneFromFile('box.json');
    expect(boxFromThreeLines(box, { objectId: BOX_OBJECT, pointId: 1 })).toBe(false);
  });
});

describe('insert scene data', () => {
  it('gives clashing ids new numbers, keeps the others and moves by the offset', () => {
    const scene = sceneFromFile('box.json');
    const box = readShapeFile('box.json').model;
    const farShape = { ...box.shapes[0], id: 's5' };
    const farObject = { ...box.objects[0], id: 'o6', shape: 's5', name: 'Far' };
    const model = { shapes: [box.shapes[0], farShape], objects: [box.objects[0], farObject] };
    const { objectIds } = insertSceneData(scene, { model, offset: [2, 0, 0] });
    // s5 and o6 are new to the scene and stay; s1 and o2 clash and come after them.
    expect(objectIds).toEqual(['o8', 'o6']);
    expect(scene.object('o8').shape).toBe('s7');
    expect(scene.object('o6').shape).toBe('s5');
    expect(scene.object('o8').transform.translation).toEqual([2, 0, 0]);
    expect(scene.shape('s7').toData().points).toEqual(box.shapes[0].points);
    expect(scene.nextId).toBe(9);
  });

  it('gives the same ids for the same insert', () => {
    const results = [0, 1].map(() => {
      const scene = sceneFromFile('box.json');
      insertSceneData(scene, { model: readShapeFile('donut.json').model });
      return writeScene({ model: scene.toData() });
    });
    expect(results[1]).toBe(results[0]);
  });
});

describe('join objects', () => {
  it('moves the second object in through world space and maps its old ids', () => {
    const scene = createScene();
    const first = drawPath(scene, SQUARE);
    const second = drawPath(scene, shifted(SQUARE, [3, 0, 0]));
    scene.updateObject(second, { transform: { translation: [0, 0, 1] } });
    const { objectId, moved } = joinObjects(scene, { objectIds: [first, second] });
    expect(objectId).toBe(first);
    expect(scene.hasObject(second)).toBe(false);
    const shape = scene.shapeOfObject(first);
    expect(shape.faces()).toHaveLength(2);
    const newCorner = moved.get(second).get(1);
    expect(newCorner.objectId).toBe(first);
    expect(shape.pointPosition(newCorner.id)).toEqual([3, 0, 1]);
  });

  it('welds points in the same spot, keeps the older line, and removes the wall the two boxes share', () => {
    const scene = sceneFromFile('box.json');
    const { objectIds } = insertSceneData(scene, { model: readShapeFile('box.json').model, offset: [1, 0, 0] });
    const { moved } = joinObjects(scene, { objectIds: [BOX_OBJECT, objectIds[0]] });
    const shape = scene.shapeOfObject(BOX_OBJECT);
    // The shared wall is inside the solid now, so the join removes it.
    expect([shape.points().length, shape.edges().length, shape.faces().length]).toEqual([12, 20, 10]);
    expect(shape.hasFace(BOX_RIGHT)).toBe(false);
    expectOutwardClosed(shape, 2);
    const ids = moved.get(objectIds[0]);
    // The second box's corner 1 sits on the first box's corner 2.
    expect(ids.get(1)).toEqual({ objectId: BOX_OBJECT, id: 2 });
    expect(ids.get(7)).not.toBeNull();
    // The second box's left face doubled the wall, so it is gone too.
    expect(ids.get(BOX_LEFT)).toBeNull();
  });

  // Two boxes side by side. The line where they meet is split in one box,
  // `gap` off the line along X, away from that box.
  function twoBoxesWithSplit(splitInSecond, gap = 0) {
    const scene = sceneFromFile('box.json');
    const { objectIds } = insertSceneData(scene, { model: readShapeFile('box.json').model, offset: [1, 0, 0] });
    const [objectId, edgeId, side] = splitInSecond ? [objectIds[0], BOX_LEFT_TOP, -1] : [BOX_OBJECT, BOX_RIGHT_TOP, 1];
    const { pointId } = splitLine(scene, { objectId, edgeId, t: 0.5 });
    const [x, y, z] = scene.shapeOfObject(objectId).pointPosition(pointId);
    movePoints(scene, { objectId, moves: [{ pointId, position: [x + side * gap, y, z] }] });
    const { moved } = joinObjects(scene, { objectIds: [BOX_OBJECT, objectIds[0]] });
    const shape = scene.shapeOfObject(BOX_OBJECT);
    const split = splitInSecond ? moved.get(objectIds[0]).get(pointId).id : pointId;
    return { shape, split };
  }

  function facesWithPoint(shape, pointId) {
    return shape.faces().filter((face) => face.loops.some((loop) => shape.loopPoints(loop).includes(pointId)));
  }

  it('splits the second object\'s line where a point of the first lands on it', () => {
    const { shape, split } = twoBoxesWithSplit(false);
    // The first box's point stays, and both top faces run through it.
    expect(shape.pointPosition(split)).toEqual(SPLIT_POSITION);
    expect(facesWithPoint(shape, split)).toHaveLength(2);
    expect(shape.edgesBetween(...BOX_RIGHT_TOP_ENDS)).toEqual([]);
    expect([shape.points().length, shape.edges().length, shape.faces().length]).toEqual([13, 21, 10]);
    expectOutwardClosed(shape, 2);
  });

  it('splits the first object\'s line where a point of the second lands on it', () => {
    const { shape, split } = twoBoxesWithSplit(true);
    expect(shape.pointPosition(split)).toEqual(SPLIT_POSITION);
    expect(facesWithPoint(shape, split)).toHaveLength(2);
    expect(shape.edgesBetween(...BOX_RIGHT_TOP_ENDS)).toEqual([]);
    expect([shape.points().length, shape.edges().length, shape.faces().length]).toEqual([13, 21, 10]);
    expectOutwardClosed(shape, 2);
  });

  it('splits a line at a point closer than the join distance, and not at one farther away', () => {
    for (const splitInSecond of [false, true]) {
      const near = twoBoxesWithSplit(splitInSecond, LANDING_GAP);
      expect(near.shape.edgesBetween(...BOX_RIGHT_TOP_ENDS)).toEqual([]);
      expect(facesWithPoint(near.shape, near.split)).toHaveLength(2);
      const far = twoBoxesWithSplit(splitInSecond, APART_GAP);
      expect(far.shape.edgesBetween(...BOX_RIGHT_TOP_ENDS)).toHaveLength(1);
    }
  });

  it('turns a stroke normal with its object', () => {
    const scene = createScene();
    const first = drawPath(scene, SQUARE);
    const { objectId: second } = drawLine(scene, { start: at([5, 0, 0]), end: at([6, 0, 0]), curve: GENTLE_STROKE });
    scene.updateObject(second, { transform: { rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] } });
    joinObjects(scene, { objectIds: [first, second] });
    const stroke = scene.shapeOfObject(first).edges().find((edge) => edge.curve.type === 'path');
    expect(stroke.curve.n).toEqual([0, -1, 0]);
  });
});

describe('separate', () => {
  it('moves each loose piece into its own object, keeping its ids', () => {
    const scene = createScene();
    const objectId = drawPath(scene, SQUARE);
    drawPath(scene, shifted(SQUARE, [3, 0, 0]), { objectId });
    scene.updateObject(objectId, { name: 'Crates', transform: { translation: [0, 0, 1] } });
    const pieceIds = scene.shapeOfObject(objectId).connectedPieces()[1];
    const { objectIds, moved } = separate(scene, { objectId });
    expect(objectIds).toEqual([objectId, 'o4']);
    const newShape = scene.shapeOfObject('o4');
    expect(newShape.points().map((point) => point.id)).toEqual(pieceIds.pointIds);
    expect(newShape.faces().map((face) => face.id)).toEqual(pieceIds.faceIds);
    expect(scene.object('o4').name).toBe('Crates');
    expect(scene.object('o4').transform.translation).toEqual([0, 0, 1]);
    expect(scene.shapeOfObject(objectId).faces()).toHaveLength(1);
    expect(moved.get(pieceIds.pointIds[0])).toEqual({ objectId: 'o4', id: pieceIds.pointIds[0] });
    expect(moved.has(1)).toBe(false);
  });

  it('leaves a face with a hole as one piece', () => {
    const scene = sceneFromFile('faceWithHole.json');
    expect(separate(scene, { objectId: BOX_OBJECT })).toEqual({ objectIds: [BOX_OBJECT], moved: new Map() });
  });

  it('with a line, moves only the piece that holds it', () => {
    const scene = createScene();
    const objectId = drawPath(scene, SQUARE);
    drawPath(scene, shifted(SQUARE, [3, 0, 0]), { objectId });
    const { edgeId } = drawLine(scene, { objectId, start: at([0, 3, 0]), end: at([1, 3, 0]) });
    const { objectIds, moved } = separate(scene, { objectId, edgeId });
    expect(objectIds).toHaveLength(2);
    expect(scene.shapeOfObject(objectIds[1]).edges().map((edge) => edge.id)).toEqual([edgeId]);
    expect(moved.get(edgeId)).toEqual({ objectId: objectIds[1], id: edgeId });
    expect(scene.shapeOfObject(objectId).connectedPieces()).toHaveLength(2);
  });

  it('with a line in an object of one piece, moves nothing', () => {
    const scene = createScene();
    const objectId = drawPath(scene, SQUARE);
    const [edge] = scene.shapeOfObject(objectId).edges();
    expect(separate(scene, { objectId, edgeId: edge.id })).toEqual({ objectIds: [objectId], moved: new Map() });
  });
});

// A closed unit square line from the point it starts on, along +X first.
const CLOSED_SQUARE = { type: 'path', n: [0, 0, 1], u: [1, 0, 0], points: [[1, 0], [1, 1], [0, 1]] };
const CLOSED_SEGMENTS = 32;

function drawLoop(scene, curve, position = [0, 0, 0]) {
  return drawLine(scene, { start: at(position), end: at(position), curve, segments: CLOSED_SEGMENTS });
}

describe('closed lines', () => {
  it('draws a loop that ends on its start as one line with a face', () => {
    const scene = createScene();
    const { objectId, edgeId } = drawLoop(scene, CLOSED_SQUARE);
    const shape = scene.shapeOfObject(objectId);
    expect(shape.points()).toHaveLength(1);
    expect(shape.edge(edgeId).a).toBe(shape.edge(edgeId).b);
    expect(shape.edge(edgeId).curve).toEqual(CLOSED_SQUARE);
    expect(shape.faces().map((face) => face.loops)).toEqual([[[edgeId]]]);
  });

  it('refuses a loop that is straight or has too few points, and changes nothing', () => {
    const scene = createScene();
    expect(drawLoop(scene, { type: 'line' })).toBeNull();
    expect(drawLoop(scene, { ...CLOSED_SQUARE, points: [[1, 0]] })).toBeNull();
    expect(scene.objects()).toEqual([]);
  });

  it('keeps a loop that crosses itself as one line with no face', () => {
    const scene = createScene();
    const bowTie = { ...CLOSED_SQUARE, points: [[1, 1], [1, 0], [0, 1]] };
    const { objectId } = drawLoop(scene, bowTie);
    const shape = scene.shapeOfObject(objectId);
    expect(shape.edges()).toHaveLength(1);
    expect(shape.faces()).toEqual([]);
  });

  it('moves the whole loop with its point', () => {
    const scene = createScene();
    const { objectId, edgeId } = drawLoop(scene, CLOSED_SQUARE);
    const shape = scene.shapeOfObject(objectId);
    movePoints(scene, { objectId, moves: [{ pointId: shape.edge(edgeId).a, position: [2, 3, 0] }] });
    const position = shape.pointPosition(shape.edge(edgeId).a);
    expect(shape.edge(edgeId).curve).toEqual(CLOSED_SQUARE);
    expect(curves.path.pointAt(shape.edge(edgeId).curve, position, position, 0.5)).toEqual([3, 4, 0]);
    expect(shape.faces()).toHaveLength(1);
  });

  it('splits a loop into two open lines, and its face uses both', () => {
    const scene = createScene();
    const { objectId, edgeId } = drawLoop(scene, CLOSED_SQUARE);
    const shape = scene.shapeOfObject(objectId);
    const start = shape.edge(edgeId).a;
    const { pointId } = splitLine(scene, { objectId, edgeId, t: 0.5 });
    expect(shape.pointPosition(pointId)).toEqual([1, 1, 0]);
    const halves = shape.edgesAt(pointId).map((id) => shape.edge(id));
    expect(halves).toHaveLength(2);
    for (const half of halves) {
      expect([half.a, half.b].sort()).toEqual([start, pointId].sort());
      expect(half.curve.type).toBe('path');
      expect(half.curve.u).toBeUndefined();
    }
    expect(shape.faces()[0].loops[0]).toHaveLength(2);
  });

  it('takes the face away when the loop is erased', () => {
    const scene = createScene();
    const objectId = drawPath(scene, SQUARE);
    const { edgeId } = drawLine(scene, { objectId, start: at([3, 0, 0]), end: at([3, 0, 0]), curve: CLOSED_SQUARE, segments: CLOSED_SEGMENTS });
    const shape = scene.shapeOfObject(objectId);
    expect(shape.faces()).toHaveLength(2);
    erase(scene, { objectId, edgeIds: [edgeId] });
    expect(shape.faces()).toHaveLength(1);
    expect(shape.hasEdge(edgeId)).toBe(false);
  });

  it('turns and scales a loop with its object when objects join', () => {
    const scene = createScene();
    const first = drawPath(scene, SQUARE);
    const { objectId: second } = drawLoop(scene, CLOSED_SQUARE, [5, 0, 0]);
    // A quarter turn about +X, and twice the size.
    scene.updateObject(second, { transform: { rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], scale: [2, 2, 2] } });
    joinObjects(scene, { objectIds: [first, second] });
    const loop = scene.shapeOfObject(first).edges().find((edge) => edge.a === edge.b);
    expect(loop.curve.n).toEqual([0, -1, 0]);
    expect(loop.curve.u).toEqual([1, 0, 0]);
    expect(loop.curve.points).toEqual([[2, 0], [2, 2], [0, 2]]);
  });
});
