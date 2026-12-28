// Each edit in modeling/edits.js, on the test shapes and on shapes built here.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { curves } from '../../src/core/curves.js';
import { POINT_JOIN_DISTANCE } from '../../src/core/tolerances.js';
import { loopPath } from '../../src/doc/linePath.js';
import { createScene } from '../../src/doc/scene.js';
import { readScene, writeScene } from '../../src/format/sceneFormat.js';
import { cleanUp } from '../../src/modeling/cleanUp.js';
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
} from '../../src/modeling/edits.js';
import { shapeOpenings } from '../../src/modeling/openings.js';
import { enclosedVolume, isClosedSurface, readShapeFile, sceneFromFile, sharedLineSigns } from '../doc/shapeChecks.js';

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

  // [name, corner of the new box, its three lines from that corner, its volume]
  const ON_A_BOX = [
    ['the middle of a side, away from the solid', [0.5, 0, 1], [[0.3, -0.5, 0], [-0.3, -0.5, 0], [0, 0, 0.5]], 0.15],
    ['the middle of a side, half over a face', [0.5, 0, 1], [[0.3, 0.3, 0], [0.3, -0.3, 0], [0, 0, 0.5]], 0.09],
    ['a corner, away from the solid', [0, 0, 1], [[-0.5, 0, 0], [0, -0.5, 0], [0, 0, 0.5]], 0.125],
    ['a corner, half over a face', [0, 0, 1], [[0.3, 0.3, 0], [-0.3, 0.3, 0], [0, 0, 0.5]], 0.09],
  ];

  it.each(ON_A_BOX)('finishes a closed box from %s', (name, corner, directions, volume) => {
    const scene = sceneFromFile('box.json');
    const shape = scene.shapeOfObject(BOX_OBJECT);
    for (const direction of directions) {
      drawLine(scene, { objectId: BOX_OBJECT, start: at(corner), end: at(corner.map((value, axis) => value + direction[axis])) });
    }
    expect(boxFromThreeLines(scene, { objectId: BOX_OBJECT, pointId: pointAt(shape, corner) })).toBe(true);
    expect(shape.faces()).toHaveLength(12);
    expect(shapeOpenings(shape)).toEqual(NO_OPENINGS);
    expectOutwardClosed(shape, 1 + volume);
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

// Loops drawn inside a face. The outer square is 10 wide, and the loops in it
// are circles or squares.
const WIDE_SQUARE = squareAt([0, 0, 0], 10);
const MIDDLE = [5, 5, 0];
const CIRCLE_POINTS = 32;
const NO_OPENINGS = { openingLines: [], extraFaceLines: [], openings: 0 };
// On the box's front face 13, at z = 1.
const BOX_FACE_SQUARE = squareAt([0.25, 0.25, 1], 0.5);
// That square's box up to z = 2 adds this much to the unit box.
const TOWER_VOLUME = 0.25;
// Well over the surface tolerance.
const CLEAR_BEND = 0.5;

function squareAt([x, y, z], width) {
  return [[x, y, z], [x + width, y, z], [x + width, y + width, z], [x, y + width, z]];
}

// One closed line around the center, flat in x and y. Returns its line id.
function drawCircle(scene, objectId, center, radius) {
  const points = Array.from({ length: CIRCLE_POINTS - 1 }, (_, index) => {
    const angle = (2 * Math.PI * (index + 1)) / CIRCLE_POINTS;
    return [radius * Math.cos(angle) - radius, radius * Math.sin(angle)];
  });
  const start = at([center[0] + radius, center[1], center[2]]);
  return drawLine(scene, { objectId, start, end: start, curve: { type: 'path', n: [0, 0, 1], u: [1, 0, 0], points }, segments: CLOSED_SEGMENTS }).edgeId;
}

// A scene with the wide square open, and its one face.
function wideSquare() {
  const scene = createScene();
  const objectId = drawPath(scene, WIDE_SQUARE);
  const shape = scene.shapeOfObject(objectId);
  return { scene, objectId, shape, outer: shape.faces()[0].id };
}

function lineIds(loops) {
  return loops.map((loop) => loop.map(Math.abs).sort((first, second) => first - second));
}

// The face whose outline is that one closed line.
function insideOf(shape, edgeId) {
  return shape.faces().find((face) => face.loops[0].length === 1 && Math.abs(face.loops[0][0]) === edgeId);
}

function pointAt(shape, position) {
  return shape.points().find((point) => point.position.join() === position.join()).id;
}

// Two faces that share a line use it in opposite directions.
function expectSharedLinesAgree(shape) {
  for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
}

describe('a loop inside a face', () => {
  it('makes a circle a hole in the face, with a new face in it that has the same fields and front', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    shape.updateFace(outer, { material: 'm1' });
    const outline = shape.face(outer).loops[0];
    const circle = drawCircle(scene, objectId, MIDDLE, 2);
    expect(scene.objects()).toHaveLength(1);
    expect(shape.faces()).toHaveLength(2);
    expect(shape.face(outer).loops).toEqual([outline, [-circle]]);
    expect(insideOf(shape, circle)).toMatchObject({ loops: [[circle]], material: 'm1' });
  });

  it('makes a rectangle of four lines a hole with a new face in it', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    drawPath(scene, squareAt([2, 2, 0], 4), { objectId });
    expect(shape.faces()).toHaveLength(2);
    const [outline, hole] = shape.face(outer).loops;
    expect(outline).toHaveLength(4);
    expect(lineIds([hole])).toEqual(lineIds(shape.faces()[1].loops));
    expectSharedLinesAgree(shape);
  });

  it('puts two circles beside each other in one face', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    const [first, second] = [drawCircle(scene, objectId, [3, 3, 0], 1), drawCircle(scene, objectId, [7, 7, 0], 1)];
    expect(lineIds(shape.face(outer).loops.slice(1))).toEqual([[first], [second]]);
    expect(shape.faces()).toHaveLength(3);
    expectSharedLinesAgree(shape);
  });

  it('puts a circle inside a circle into the inner face', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    const [large, small] = [drawCircle(scene, objectId, MIDDLE, 3), drawCircle(scene, objectId, MIDDLE, 1)];
    expect(lineIds(shape.face(outer).loops.slice(1))).toEqual([[large]]);
    expect(lineIds(insideOf(shape, large).loops)).toEqual([[large], [small]]);
    expect(lineIds(insideOf(shape, small).loops)).toEqual([[small]]);
    expectSharedLinesAgree(shape);
  });

  it('moves a hole that the loop goes round to the new face', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    const [small, beside, large] = [drawCircle(scene, objectId, MIDDLE, 1), drawCircle(scene, objectId, [1, 1, 0], 0.5), drawCircle(scene, objectId, MIDDLE, 3)];
    expect(lineIds(shape.face(outer).loops.slice(1))).toEqual([[beside], [large]]);
    expect(lineIds(insideOf(shape, large).loops)).toEqual([[large], [small]]);
    expect(shape.faces()).toHaveLength(4);
    expectSharedLinesAgree(shape);
  });

  it('leaves a hole when the face in it is erased, and moves the hole with its point', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    drawPath(scene, squareAt([2, 2, 0], 4), { objectId });
    const filling = shape.faces()[1].id;
    const pointId = pointAt(shape, [2, 2, 0]);
    movePoints(scene, { objectId, moves: [{ pointId, position: [1, 1, 0] }] });
    expect(shape.facesUsingEdge(shape.edgesAt(pointId)[0])).toEqual([outer, filling]);
    erase(scene, { objectId, faceIds: [filling] });
    movePoints(scene, { objectId, moves: [{ pointId, position: [3, 3, 0] }] });
    expect(shape.faces().map((face) => face.id)).toEqual([outer]);
    expect(shape.loopPoints(shape.face(outer).loops[1])).toContain(pointId);
  });

  it('keeps a loop that crosses the side of the face as a face of its own', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    drawPath(scene, squareAt([8, 8, 0], 4), { objectId });
    expect(shape.face(outer).loops).toHaveLength(1);
    expect(shape.faces()).toHaveLength(2);
  });

  it('still splits the face with a line from side to side, and each piece takes its holes', () => {
    const { scene, objectId, shape } = wideSquare();
    const [low, high] = [drawCircle(scene, objectId, [7, 3, 0], 1), drawCircle(scene, objectId, [3, 7, 0], 1)];
    drawLine(scene, { objectId, start: at([0, 0, 0]), end: at([10, 10, 0]) });
    const pieces = shape.faces().filter((face) => face.loops.length === 2);
    expect(lineIds(pieces.map((face) => face.loops[1])).flat().sort((first, second) => first - second)).toEqual([low, high]);
    expect(shape.faces()).toHaveLength(4);
  });

  it('makes no face for a line from side to side that runs over a hole', () => {
    const { scene, objectId, shape } = wideSquare();
    drawCircle(scene, objectId, MIDDLE, 2);
    const before = shape.faces();
    drawLine(scene, { objectId, start: at([0, 0, 0]), end: at([10, 10, 0]) });
    expect(shape.faces()).toEqual(before);
  });

  it('makes no hole in a face that bends', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    movePoints(scene, { objectId, moves: [{ pointId: pointAt(shape, [10, 10, 0]), position: [10, 10, CLEAR_BEND] }] });
    drawCircle(scene, objectId, [2, 2, 0], 1);
    expect(shape.face(outer).loops).toHaveLength(1);
    expect(shape.faces()).toHaveLength(2);
  });

  it('keeps the box closed, on one of its faces', () => {
    const scene = sceneFromFile('box.json');
    const shape = scene.shapeOfObject(BOX_OBJECT);
    drawPath(scene, BOX_FACE_SQUARE, { objectId: BOX_OBJECT });
    expect(shape.face(BOX_FRONT).loops).toHaveLength(2);
    expect(shapeOpenings(shape)).toEqual(NO_OPENINGS);
    expectOutwardClosed(shape, 1);
  });

  it('stays the same through save and open, and through clean up', () => {
    const { scene, objectId, shape } = wideSquare();
    [3, 1].forEach((radius) => drawCircle(scene, objectId, MIDDLE, radius));
    const model = scene.toData();
    expect(readScene(writeScene({ model })).model).toEqual(model);
    expect(cleanUp(scene, { objectId, weldDistance: POINT_JOIN_DISTANCE }).changed).toBe(false);
    expect(shape.faces()).toHaveLength(3);
  });

  it('lets clean up take a spare point off a face with a circle in it', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    const circle = drawCircle(scene, objectId, MIDDLE, 2);
    splitLine(scene, { objectId, edgeId: Math.abs(shape.face(outer).loops[0][0]), t: 0.5 });
    expect(cleanUp(scene, { objectId, weldDistance: POINT_JOIN_DISTANCE }).points).toBe(1);
    expect(shape.face(outer).loops.map((loop) => loop.length)).toEqual([4, 1]);
    expect(insideOf(shape, circle)).toBeDefined();
  });
});

describe('erase a loop inside a face', () => {
  it('makes the face whole again, and undo brings the hole and its face back', () => {
    const doc = createDocument();
    let objectId;
    let circle;
    doc.edit('Draw', (scene) => {
      objectId = drawPath(scene, WIDE_SQUARE);
      circle = drawCircle(scene, objectId, MIDDLE, 2);
    });
    const drawn = doc.toData();
    const outer = doc.scene.shapeOfObject(objectId).faces()[0];
    doc.edit('Erase', (scene) => erase(scene, { objectId, edgeIds: [circle] }));
    expect(doc.scene.shapeOfObject(objectId).faces()).toEqual([{ ...outer, loops: [outer.loops[0]] }]);
    doc.undo();
    expect(doc.toData()).toEqual(drawn);
  });

  it('closes the whole hole when one line or one point of a rectangle goes', () => {
    for (const pick of [(shape, line) => ({ edgeIds: [line] }), (shape, line) => ({ pointIds: [shape.edge(line).a] })]) {
      const { scene, objectId, shape, outer } = wideSquare();
      drawPath(scene, squareAt([2, 2, 0], 4), { objectId });
      erase(scene, { objectId, ...pick(shape, Math.abs(shape.face(outer).loops[1][0])) });
      expect(shape.faces().map((face) => face.id)).toEqual([outer]);
      expect(shape.face(outer).loops).toHaveLength(1);
    }
  });

  it('closes a hole that has no face in it', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    const circle = drawCircle(scene, objectId, MIDDLE, 2);
    erase(scene, { objectId, faceIds: [insideOf(shape, circle).id] });
    erase(scene, { objectId, edgeIds: [circle] });
    expect(shape.face(outer).loops).toHaveLength(1);
  });

  it('gives the holes of the inner face back to the outer face', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    const [large, small] = [drawCircle(scene, objectId, MIDDLE, 3), drawCircle(scene, objectId, MIDDLE, 1)];
    erase(scene, { objectId, edgeIds: [large] });
    expect(lineIds(shape.face(outer).loops.slice(1))).toEqual([[small]]);
    expect(shape.faces()).toHaveLength(2);
    expectSharedLinesAgree(shape);
  });

  it('keeps a hole around the other half when the inner face was split', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    drawPath(scene, squareAt([2, 2, 0], 4), { objectId });
    drawLine(scene, { objectId, start: at([2, 2, 0]), end: at([6, 6, 0]) });
    const side = shape.edgesBetween(pointAt(shape, [2, 2, 0]), pointAt(shape, [6, 2, 0]))[0];
    erase(scene, { objectId, edgeIds: [side] });
    expect(shape.faces()).toHaveLength(2);
    expect(lineIds([shape.face(outer).loops[1]])).toEqual(lineIds(shape.faces()[1].loops));
    expectSharedLinesAgree(shape);
  });
});

describe('join and holes', () => {
  it('closes a hole that joined points leave with no area, and keeps the face', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    drawPath(scene, squareAt([2, 2, 0], 4), { objectId });
    const join = (from, into) => joinPoints(scene, { objectId, from: pointAt(shape, from), into: pointAt(shape, into) });
    join([2, 2, 0], [6, 2, 0]);
    expect(shape.face(outer).loops[1]).toHaveLength(3);
    expect(shape.faces()).toHaveLength(2);
    join([2, 6, 0], [6, 6, 0]);
    expect(shape.faces().map((face) => [face.id, face.loops.length])).toEqual([[outer, 1]]);
  });

  it('keeps the hole and its face when another object joins', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    const circle = drawCircle(scene, objectId, MIDDLE, 2);
    const other = drawPath(scene, squareAt([10, 0, 0], 10));
    joinObjects(scene, { objectIds: [objectId, other] });
    expect(shape.faces()).toHaveLength(3);
    expect(lineIds([shape.face(outer).loops[1]])).toEqual([[circle]]);
    expect(insideOf(shape, circle)).toBeDefined();
  });

  it('makes one solid of a box and a second box that stands on a square on its face', () => {
    const scene = sceneFromFile('box.json');
    drawPath(scene, BOX_FACE_SQUARE, { objectId: BOX_OBJECT });
    const tower = drawBoxOn(scene, null);
    joinObjects(scene, { objectIds: [BOX_OBJECT, tower] });
    const shape = scene.shapeOfObject(BOX_OBJECT);
    expect(shapeOpenings(shape)).toEqual(NO_OPENINGS);
    expectOutwardClosed(shape, 1 + TOWER_VOLUME);
  });
});

// The area of each face that is flat in x and y, holes left out, from small
// to large. A face that faces down has an area below 0.
function flatAreas(shape) {
  const loopArea = (loop) => {
    const path = loopPath(shape, loop);
    return path.reduce((sum, [x, y], index) => {
      const [nextX, nextY] = path[(index + 1) % path.length];
      return sum + (x * nextY - y * nextX) / 2;
    }, 0);
  };
  return shape
    .faces()
    .map((face) => face.loops.reduce((sum, loop) => sum + loopArea(loop), 0))
    .sort((first, second) => first - second);
}

function expectAreas(shape, areas) {
  const found = flatAreas(shape);
  expect(found).toHaveLength(areas.length);
  areas.forEach((area, index) => expect(found[index]).toBeCloseTo(area, POSITION_DIGITS));
}

function lineBetween(shape, from, to) {
  return shape.edgesBetween(pointAt(shape, from), pointAt(shape, to))[0];
}

// A stroke bent to the left of its line, with corners at equal lengths, so
// its samples in BULGE_SEGMENTS pieces are its corners.
const BULGE = { type: 'path', n: [0, 0, 1], points: [[0, 0.5], [0.5, 0.5], [1, 0.5]] };
const BULGE_SEGMENTS = 4;
// The area between BULGE and its straight line, for a line of length 1.
const BULGE_AREA = 0.5;

describe('an end on a line', () => {
  it('splits the side of a face where the line ends, and both halves stay in the face', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    const { edgeId } = drawLine(scene, { objectId, start: at([5, -3, 0]), end: at([5, 0, 0]) });
    const middle = pointAt(shape, [5, 0, 0]);
    expect(shape.edge(edgeId).b).toBe(middle);
    expect(shape.edgesAt(middle)).toHaveLength(3);
    expect(shape.loopPoints(shape.face(outer).loops[0])).toContain(middle);
    expectAreas(shape, [100]);
  });

  it('splits a side of a box in both faces, and the box stays closed', () => {
    const scene = sceneFromFile('box.json');
    drawLine(scene, { objectId: BOX_OBJECT, start: at(SPLIT_POSITION), end: at([2, 0.5, 1]) });
    const shape = scene.shapeOfObject(BOX_OBJECT);
    const halves = shape.edgesAt(pointAt(shape, SPLIT_POSITION)).filter((edgeId) => shape.facesUsingEdge(edgeId).length);
    expect(halves.map((edgeId) => shape.facesUsingEdge(edgeId))).toEqual([[BOX_FRONT, BOX_RIGHT], [BOX_FRONT, BOX_RIGHT]]);
    expect(shapeOpenings(shape)).toEqual(NO_OPENINGS);
    expect(enclosedVolume(shape)).toBeCloseTo(1, VOLUME_DIGITS);
  });

  it('joins an end just off a line onto it, and leaves an end farther off apart', () => {
    for (const [gap, splits] of [[LANDING_GAP, true], [APART_GAP, false]]) {
      const { scene, objectId, shape } = wideSquare();
      drawLine(scene, { objectId, start: at([5, -3, 0]), end: at([5, -gap, 0]) });
      expect(shape.edges()).toHaveLength(splits ? 6 : 5);
      expect(shape.points().some((point) => point.position.join() === '5,0,0')).toBe(splits);
    }
  });

  it('splits a curved side on its curve', () => {
    const scene = createScene();
    const { objectId, edgeId } = drawLine(scene, { start: at([0, 0, 0]), end: at([4, 0, 0]), curve: BULGE, segments: BULGE_SEGMENTS });
    drawPath(scene, [[4, 0, 0], [4, -4, 0], [0, -4, 0], [0, 0, 0]], { objectId, closed: false });
    const shape = scene.shapeOfObject(objectId);
    const top = curves.path.pointAt(shape.edge(edgeId).curve, [0, 0, 0], [4, 0, 0], 0.5);
    const [area] = flatAreas(shape);
    drawLine(scene, { objectId, start: at(top), end: at([2, -4, 0]) });
    expect(shape.faces()).toHaveLength(2);
    expectAreas(shape, [area / 2, area / 2]);
    expectSharedLinesAgree(shape);
  });

  it('splits a closed line at both ends of a line across it', () => {
    const { scene, objectId, shape } = wideSquare();
    drawCircle(scene, objectId, MIDDLE, 2);
    drawLine(scene, { objectId, start: at([5, 3, 0]), end: at([5, 7, 0]) });
    expect(shape.faces()).toHaveLength(3);
    const areas = flatAreas(shape);
    expect(areas[0]).toBeCloseTo(areas[1], 2);
    expect(areas[0] + areas[1]).toBeCloseTo(Math.PI * 2 ** 2, 0);
    expect(areas[0] + areas[1] + areas[2]).toBeCloseTo(100, POSITION_DIGITS);
    expectSharedLinesAgree(shape);
  });

  it('starts a closed line on a side at a new point of that side', () => {
    const { scene, objectId, shape } = wideSquare();
    const circle = drawCircle(scene, objectId, [12, 5, 0], 2);
    const { edgeId } = drawLine(scene, { objectId, start: at([10, 7, 0]), end: at([10, 7, 0]), curve: CLOSED_SQUARE, segments: CLOSED_SEGMENTS });
    expect(shape.edgesAt(shape.edge(edgeId).a)).toHaveLength(3);
    expect(shape.edge(circle).a).not.toBe(shape.edge(edgeId).a);
  });

  it('changes nothing when the line is refused', () => {
    const { scene, objectId } = wideSquare();
    const before = scene.toData();
    expect(drawLine(scene, { objectId, start: at([5, 0, 0]), end: at([5, LANDING_GAP, 0]) })).toBeNull();
    expect(drawLine(scene, { objectId, start: at([5, 0, 0]), end: at([5, 0, 0]), curve: GENTLE_STROKE })).toBeNull();
    expect(scene.toData()).toEqual(before);
  });

  it('leaves the lines of other objects alone', () => {
    const { scene, objectId, shape } = wideSquare();
    const { objectId: other } = drawLine(scene, { start: at([5, 0, 0]), end: at([5, -3, 0]) });
    expect(other).not.toBe(objectId);
    expect(shape.edges()).toHaveLength(4);
  });

  for (const [name, start, end, sideLines] of [
    ['from its middle to its middle', [3, 0, 0], [6, 0, 0], 3],
    ['backward from its middle to its middle', [6, 0, 0], [3, 0, 0], 3],
    ['from its middle to its end', [3, 0, 0], [10, 0, 0], 2],
    ['from its start to its middle', [0, 0, 0], [3, 0, 0], 2],
  ]) {
    it(`makes no second line when a line runs along a side ${name}`, () => {
      const { scene, objectId, shape } = wideSquare();
      const { edgeId } = drawLine(scene, { objectId, start: at(start), end: at(end) });
      expect(edgeId).toBe(lineBetween(shape, start, end));
      expect(shape.edgesBetween(pointAt(shape, start), pointAt(shape, end))).toHaveLength(1);
      expect(shape.edges()).toHaveLength(3 + sideLines);
      expectAreas(shape, [100]);
    });
  }
});

describe('a path across a face', () => {
  // Three lines that cut 6 out of the front side of the wide square.
  const NOTCH = [[4, 0, 0], [4, 3, 0], [6, 3, 0], [6, 0, 0]];
  const NOTCH_AREAS = [6, 94];
  const BOX_NOTCH = [[0.25, 0, 1], [0.25, 0.5, 1], [0.75, 0.5, 1], [0.75, 0, 1]];
  const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

  function drawInOrder(scene, objectId, order, backward) {
    for (const index of order) {
      const ends = [at(NOTCH[index]), at(NOTCH[index + 1])];
      const [start, end] = backward.includes(index) ? ends.reverse() : ends;
      drawLine(scene, { objectId, start, end });
    }
  }

  it('splits the face, and both pieces keep its fields and front', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    shape.updateFace(outer, { material: 'm1', detail: PATCH_DETAIL });
    drawPath(scene, NOTCH, { objectId, closed: false });
    expectAreas(shape, NOTCH_AREAS);
    expect(shape.hasFace(outer)).toBe(false);
    for (const face of shape.faces()) expect(face).toMatchObject({ material: 'm1', detail: PATCH_DETAIL });
    expectSharedLinesAgree(shape);
  });

  for (const order of ORDERS) {
    it(`gives the same pieces for lines drawn in the order ${order}, each in either direction`, () => {
      for (const backward of [[], [0], [1], [2], [0, 1], [0, 2], [1, 2], [0, 1, 2]]) {
        const { scene, objectId, shape } = wideSquare();
        drawInOrder(scene, objectId, order, backward);
        expectAreas(shape, NOTCH_AREAS);
        expectSharedLinesAgree(shape);
      }
    });
  }

  for (const [name, path, areas] of [
    ['two sides', [[4, 0, 0], [4, 6, 0], [10, 6, 0]], [36, 64]],
    ['two corners', [[0, 0, 0], [5, 2, 0], [10, 0, 0]], [10, 90]],
    ['a corner and a side', [[0, 0, 0], [5, 5, 0], [5, 10, 0]], [37.5, 62.5]],
  ]) {
    it(`splits a face from ${name}`, () => {
      const { scene, objectId, shape } = wideSquare();
      drawPath(scene, path, { objectId, closed: false });
      expectAreas(shape, areas);
      expectSharedLinesAgree(shape);
    });
  }

  it('splits a face along one arc from a side back to that side', () => {
    const { scene, objectId, shape } = wideSquare();
    drawLine(scene, { objectId, start: at([4, 0, 0]), end: at([6, 0, 0]), curve: BULGE, segments: BULGE_SEGMENTS });
    const area = BULGE_AREA * 2 ** 2;
    expectAreas(shape, [area, 100 - area]);
    expectSharedLinesAgree(shape);
  });

  it('splits a face along one arc from a corner to the middle of a side there', () => {
    const { scene, objectId, shape } = wideSquare();
    drawLine(scene, { objectId, start: at([0, 0, 0]), end: at([2, 0, 0]), curve: { ...BULGE, points: [[0.5, 0.5]] }, segments: 2 });
    expectAreas(shape, [1, 99]);
    expectSharedLinesAgree(shape);
  });

  it('splits a face along a path with an arc in it', () => {
    const { scene, objectId, shape } = wideSquare();
    drawPath(scene, NOTCH.slice(0, 2), { objectId, closed: false });
    drawPath(scene, NOTCH.slice(2), { objectId, closed: false });
    drawLine(scene, { objectId, start: at(NOTCH[1]), end: at(NOTCH[2]), curve: BULGE, segments: BULGE_SEGMENTS });
    const area = 6 + BULGE_AREA * 2 ** 2;
    expectAreas(shape, [area, 100 - area]);
  });

  it('keeps a box a closed solid', () => {
    const scene = sceneFromFile('box.json');
    drawPath(scene, BOX_NOTCH, { objectId: BOX_OBJECT, closed: false });
    const shape = scene.shapeOfObject(BOX_OBJECT);
    expect(shape.faces()).toHaveLength(7);
    expect(shapeOpenings(shape)).toEqual(NO_OPENINGS);
    expectOutwardClosed(shape, 1);
  });

  it('keeps a box a closed solid when the path is one arc', () => {
    const scene = sceneFromFile('box.json');
    drawLine(scene, { objectId: BOX_OBJECT, start: at(BOX_NOTCH[0]), end: at(BOX_NOTCH[3]), curve: BULGE, segments: BULGE_SEGMENTS });
    const shape = scene.shapeOfObject(BOX_OBJECT);
    expect(shape.faces()).toHaveLength(7);
    expect(shapeOpenings(shape)).toEqual(NO_OPENINGS);
    expectSharedLinesAgree(shape);
  });

  it('leaves loose lines that branch off the path in the face', () => {
    const { scene, objectId, shape } = wideSquare();
    drawPath(scene, [NOTCH[1], [2, 5, 0], [2, 8, 0]], { objectId, closed: false });
    drawPath(scene, [NOTCH[2], [5, 1, 0]], { objectId, closed: false });
    drawPath(scene, NOTCH, { objectId, closed: false });
    expectAreas(shape, NOTCH_AREAS);
    expect(shape.edges().filter((edge) => !shape.facesUsingEdge(edge.id).length)).toHaveLength(3);
  });

  it('takes the way with the fewest lines, then the lowest line id', () => {
    // A file can hold a face with loose lines across it that never split it.
    const splitWith = (ways) => {
      const { scene, objectId, shape } = wideSquare();
      const middle = shape.addPoint([5, 3, 0]);
      const corners = { left: pointAt(shape, [0, 0, 0]), right: pointAt(shape, [10, 0, 0]), top: pointAt(shape, [10, 10, 0]) };
      const bend = shape.addPoint([7, 2, 0]);
      const lines = { bend: [[middle, bend], [bend, corners.right]], right: [[middle, corners.right]], top: [[middle, corners.top]] };
      for (const way of ways) for (const [a, b] of lines[way]) shape.addEdge({ a, b });
      drawLine(scene, { objectId, start: { pointId: corners.left }, end: { pointId: middle } });
      return shape;
    };
    expectAreas(splitWith(['bend', 'top']), [40, 60]);
    expectAreas(splitWith(['right', 'top']), [15, 85]);
    expectAreas(splitWith(['top', 'right']), [40, 60]);
  });

  it('makes no face for a path over a hole', () => {
    const { scene, objectId, shape, outer } = wideSquare();
    drawPath(scene, squareAt([4, 4, 0], 2), { objectId });
    const before = shape.faces().map((face) => face.id);
    drawPath(scene, [[0, 5, 0], [1, 5.5, 0], [9, 5.5, 0], [10, 5, 0]], { objectId, closed: false });
    expect(shape.faces().map((face) => face.id)).toEqual(before);
    expect(shape.face(outer).loops).toHaveLength(2);
    expectAreas(shape, [4, 96]);
  });

  it('makes no face for a path that crosses itself', () => {
    const { scene, objectId, shape } = wideSquare();
    drawPath(scene, [[4, 0, 0], [6, 3, 0], [4, 3, 0], [6, 0, 0]], { objectId, closed: false });
    expectAreas(shape, [100]);
  });

  it('gives each hole to the piece that it is in', () => {
    const { scene, objectId, shape } = wideSquare();
    drawCircle(scene, objectId, [2, 2, 0], 1);
    drawCircle(scene, objectId, [8, 8, 0], 1);
    drawPath(scene, [[5, 0, 0], [6, 5, 0], [5, 10, 0]], { objectId, closed: false });
    expect(shape.faces().map((face) => face.loops.length)).toEqual([1, 1, 2, 2]);
    expectSharedLinesAgree(shape);
  });

  it('cuts a piece off the face at the side of a hole', () => {
    const { scene, objectId, shape } = wideSquare();
    drawPath(scene, squareAt([4, 4, 0], 2), { objectId });
    drawPath(scene, [[4, 5, 0], [3, 5, 0], [3, 3, 0], [5, 3, 0], [5, 4, 0]], { objectId, closed: false });
    expectAreas(shape, [3, 4, 93]);
    expectSharedLinesAgree(shape);
  });

  it('undoes the last line in one step, and saves and opens the same', () => {
    const doc = createDocument();
    const objectId = doc.edit('Square', (scene) => drawPath(scene, WIDE_SQUARE));
    doc.edit('Two lines', (scene) => drawPath(scene, NOTCH.slice(0, 3), { objectId, closed: false }));
    const before = doc.toData();
    doc.edit('Last line', (scene) => drawLine(scene, { objectId, start: at(NOTCH[2]), end: at(NOTCH[3]) }));
    const { model } = readScene(writeScene({ model: doc.toData().model }));
    expect(model).toEqual(doc.toData().model);
    expectAreas(createScene(model).shapeOfObject(objectId), NOTCH_AREAS);
    doc.undo();
    expect(doc.toData()).toEqual(before);
  });

  it('removes both pieces when one line of a longer path is erased', () => {
    const { scene, objectId, shape } = wideSquare();
    drawPath(scene, NOTCH, { objectId, closed: false });
    erase(scene, { objectId, edgeIds: [lineBetween(shape, NOTCH[1], NOTCH[2])] });
    expect(shape.faces()).toHaveLength(0);
  });
});

// Draws three lines from a corner of BOX_FACE_SQUARE and finishes their box.
function drawBoxOn(scene, objectId) {
  const [corner, alongX, , alongY] = BOX_FACE_SQUARE;
  let target = objectId;
  for (const end of [alongX, alongY, [corner[0], corner[1], 2]]) target = drawLine(scene, { objectId: target, start: at(corner), end: at(end) }).objectId;
  expect(boxFromThreeLines(scene, { objectId: target, pointId: pointAt(scene.shapeOfObject(target), corner) })).toBe(true);
  return target;
}

describe('a box drawn on a face', () => {
  it('becomes part of the solid that it stands on, with no face between them', () => {
    const scene = sceneFromFile('box.json');
    drawBoxOn(scene, BOX_OBJECT);
    const shape = scene.shapeOfObject(BOX_OBJECT);
    expect(shapeOpenings(shape)).toEqual(NO_OPENINGS);
    expectOutwardClosed(shape, 1 + TOWER_VOLUME);
  });

  it('keeps its bottom face and points outward when it stands on an open face', () => {
    const scene = createScene();
    const objectId = drawPath(scene, squareAt([0, 0, 1], 1));
    drawBoxOn(scene, objectId);
    const shape = scene.shapeOfObject(objectId);
    const [sheet, ...boxFaces] = shape.faces();
    expect(sheet.loops).toHaveLength(2);
    expect(boxFaces).toHaveLength(6);
    shape.removeFace(sheet.id);
    expect(enclosedVolume(shape)).toBeCloseTo(TOWER_VOLUME, VOLUME_DIGITS);
    expectSharedLinesAgree(shape);
  });
});
