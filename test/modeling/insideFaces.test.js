// Inside faces in modeling/insideFaces.js: Join and drawing remove the faces that
// they close inside a solid, but never a face the user just drew, and never
// when that would open the shape. Tested on the user's "want to join" tile
// and on small shapes built here. The user's "thin walls" scene checks that
// a Move join on a closed solid fills no walls inside it.
import { describe, expect, it } from 'vitest';
import { byNumber } from '../../src/core/planar.js';
import { createScene } from '../../src/doc/scene.js';
import { drawLine, erase, joinObjects, joinPoints, splitLine } from '../../src/modeling/edits.js';
import { removeInsideFaces } from '../../src/modeling/insideFaces.js';
import { enclosedVolume, isClosedSurface, sceneFromFile, sharedLineSigns } from '../doc/shapeChecks.js';

const PATCH_DETAIL = 16;
// Every line of a closed solid has 2 faces. A line where a wall meets the
// solid has 3.
const SOLID_FACES = 2;
const WALL_FACES = 3;

// The user's tile: o2 is a closed solid, and o4 is a wedge of 3 faces on top
// of it with no bottom face. Ids found by hand in the file.
const TILE_FILE = 'bugs/want-to-join.json';
const SOLID = 'o2';
const WEDGE = 'o4';
// The wedge's points and where each one lands in o2.
const WEDGE_POINT_LANDS_ON = { 1: 109, 2: 102, 4: 107, 5: 104, 7: 113, 8: 125, 10: 115, 11: 121 };
// The two faces of o2 under the wedge. They end up inside once the wedge
// has a bottom.
const COVERED_FACES = [132, 134];
// Lines of o2 that the wedge's walls also use. They have 3 faces after Join.
const SHARED_LINES = [110, 116, 122, 124, 128, 143];
// Lines that only the covered faces and o2 use. Removing the covered faces
// would leave each with 1 face.
const ONLY_COVERED_LINES = [130, 157, 160];
// The wedge's bottom loop has no face after Join, so these two lines stay
// with 1 face. Line 174 wobbles, so the loop is not flat.
const WOBBLY_BOTTOM_LINE = 174;
const OPEN_AFTER_JOIN = [WOBBLY_BOTTOM_LINE, 176];
// The ends of line 174.
const WOBBLY_LINE_ENDS = [102, 109];
const TILE_COUNTS = { points: 40, lines: 61, faces: 21 };
const JOINED_COUNTS = { points: 40, lines: 65, faces: 24 };
const CLOSED_COUNTS = { points: 40, lines: 65, faces: 23 };

// The user's "thin walls" scene: one object, with walls inside the solid
// that a Move join filled in. Ids found by hand in the file. Every line of
// faces 446, 447, 450, 451 and 452 has 3 or more faces, but 447 is a real
// face: without it, 4 lines would have 1 face.
const THIN_FILE = 'bugs/thin-walls.json';
const THIN_OBJECT = 'o2';
const THIN_WALLS = [446, 450, 451, 452];
const THIN_REAL_FACE = 447;
// The corner that the user's Move joined points into.
const THIN_CORNER = 333;
// A split this close to the corner makes a point that the Move then joins
// back into the corner.
const NEAR_START = 0.05;
const NEAR_END = 0.95;

function counts(shape) {
  return { points: shape.points().length, lines: shape.edges().length, faces: shape.faces().length };
}

function faceCount(shape, edgeId) {
  return shape.facesUsingEdge(edgeId).length;
}

function openLineIds(shape) {
  return shape
    .edges()
    .filter((edge) => faceCount(shape, edge.id) === 1)
    .map((edge) => edge.id);
}

function expectOutwardClosed(shape) {
  expect(isClosedSurface(shape)).toBe(true);
  for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
}

describe('join on the want to join tile', () => {
  it('keeps the covered faces while the wedge has no bottom, because removing them would open the shape', () => {
    const scene = sceneFromFile(TILE_FILE);
    joinObjects(scene, { objectIds: [SOLID, WEDGE], detail: PATCH_DETAIL });
    const shape = scene.shapeOfObject(SOLID);
    expect(counts(shape)).toEqual(JOINED_COUNTS);
    COVERED_FACES.forEach((faceId) => expect(shape.hasFace(faceId)).toBe(true));
    SHARED_LINES.forEach((edgeId) => expect(faceCount(shape, edgeId)).toBe(WALL_FACES));
    ONLY_COVERED_LINES.forEach((edgeId) => expect(faceCount(shape, edgeId)).toBe(SOLID_FACES));
    expect(openLineIds(shape)).toEqual(OPEN_AFTER_JOIN);
  });

  it('removes the covered faces in the edit that gives the wedge a bottom', () => {
    const scene = sceneFromFile(TILE_FILE);
    joinObjects(scene, { objectIds: [SOLID, WEDGE], detail: PATCH_DETAIL });
    const shape = scene.shapeOfObject(SOLID);
    erase(scene, { objectId: SOLID, edgeIds: [WOBBLY_BOTTOM_LINE] });
    const [start, end] = WOBBLY_LINE_ENDS;
    drawLine(scene, { objectId: SOLID, start: { pointId: start }, end: { pointId: end }, detail: PATCH_DETAIL });
    expect(counts(shape)).toEqual(CLOSED_COUNTS);
    COVERED_FACES.forEach((faceId) => expect(shape.hasFace(faceId)).toBe(false));
    SHARED_LINES.forEach((edgeId) => expect(faceCount(shape, edgeId)).toBe(SOLID_FACES));
    expectOutwardClosed(shape);
  });
});

describe('drawing on the want to join tile', () => {
  it('drawing the wedge into o2 with straight lines leaves every line with exactly 2 faces', () => {
    const scene = sceneFromFile(TILE_FILE);
    const solid = scene.shapeOfObject(SOLID);
    const volumeBefore = enclosedVolume(solid);
    const wedge = scene.shapeOfObject(WEDGE);
    scene.removeObject(WEDGE);
    expect(counts(solid)).toEqual(TILE_COUNTS);
    for (const edge of wedge.edges()) {
      const start = { pointId: WEDGE_POINT_LANDS_ON[edge.a] };
      const end = { pointId: WEDGE_POINT_LANDS_ON[edge.b] };
      drawLine(scene, { objectId: SOLID, start, end, detail: PATCH_DETAIL });
    }
    expect(counts(solid)).toEqual(CLOSED_COUNTS);
    COVERED_FACES.forEach((faceId) => expect(solid.hasFace(faceId)).toBe(false));
    expectOutwardClosed(solid);
    // The wedge adds to the solid.
    expect(enclosedVolume(solid)).toBeGreaterThan(volumeBefore);
  });
});

// A box 2 long, 1 wide and 1 high, split in the middle at x = 1. The
// positions are [x, y, z], with z up. Lines and faces are pairs and loops of
// indexes into LONG_BOX_POINTS.
const LONG_BOX_POINTS = [
  [0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [0, 1, 0],
  [0, 0, 1], [1, 0, 1], [2, 0, 1], [2, 1, 1], [1, 1, 1], [0, 1, 1],
];
const LONG_BOX_LINES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [1, 4],
  [6, 7], [7, 8], [8, 9], [9, 10], [10, 11], [11, 6], [7, 10],
  [0, 6], [1, 7], [2, 8], [3, 9], [4, 10], [5, 11],
];
const BOTTOM_HALVES = [[0, 5, 4, 1], [1, 4, 3, 2]];
const TOP_HALVES = { left: [6, 7, 10, 11], right: [7, 8, 9, 10] };
const SIDE_HALVES = [[0, 1, 7, 6], [1, 2, 8, 7], [3, 4, 10, 9], [4, 5, 11, 10]];
const ENDS = { left: [0, 6, 11, 5], right: [2, 3, 9, 8] };
const MIDDLE_WALL = [1, 4, 10, 7];
// The middle top line, from (1, 0, 1) to (1, 1, 1).
const MIDDLE_TOP = [7, 10];
// The top line of the left end, from (0, 1, 1) to (0, 0, 1).
const LEFT_TOP = [11, 6];
// A line across the left bottom half, from (0, 0, 0) to (1, 1, 0).
const BOTTOM_DIAGONAL = [0, 4];
// The long box holds 2 cubic meters.
const LONG_BOX_VOLUME = 2;

// The long box built straight into a shape, without the lines in
// `skipLines`, with only the faces in `faces`. Returns the scene, the
// object, the shape and the point ids in the order of LONG_BOX_POINTS.
function longBox({ skipLines, faces }) {
  const scene = createScene();
  const shape = scene.addShape();
  const points = LONG_BOX_POINTS.map((position) => shape.addPoint(position));
  const key = (from, to) => `${from} ${to}`;
  const skipped = new Set(skipLines.map(([from, to]) => key(from, to)));
  const lineIds = new Map();
  for (const [from, to] of LONG_BOX_LINES) {
    if (!skipped.has(key(from, to))) lineIds.set(key(from, to), shape.addEdge({ a: points[from], b: points[to] }));
  }
  const signed = (from, to) => (lineIds.has(key(from, to)) ? lineIds.get(key(from, to)) : -lineIds.get(key(to, from)));
  for (const loop of faces) shape.addFace({ loops: [loop.map((from, index) => signed(from, loop[(index + 1) % loop.length]))] });
  const objectId = scene.addObject({ name: 'Long box', shape: shape.id });
  return { scene, objectId, shape, points };
}

function drawBetween({ scene, objectId, points }, [from, to]) {
  drawLine(scene, { objectId, start: { pointId: points[from] }, end: { pointId: points[to] }, detail: PATCH_DETAIL });
}

// The id of the face whose outline runs through exactly these points.
function faceThrough({ shape, points }, loop) {
  const wanted = loop.map((index) => points[index]).sort(byNumber).join();
  return shape.faces().find((face) => [...new Set(shape.loopPoints(face.loops[0]))].sort(byNumber).join() === wanted)?.id;
}

function byNumber(first, second) {
  return first - second;
}

describe('inside faces on a long box', () => {
  it('removes the middle wall when a drawn line closes the box around it', () => {
    const box = longBox({ skipLines: [LEFT_TOP], faces: [...BOTTOM_HALVES, TOP_HALVES.right, ...SIDE_HALVES, ENDS.right, MIDDLE_WALL] });
    const wall = faceThrough(box, MIDDLE_WALL);
    drawBetween(box, LEFT_TOP);
    expect(faceThrough(box, TOP_HALVES.left)).toBeDefined();
    expect(faceThrough(box, ENDS.left)).toBeDefined();
    expect(box.shape.hasFace(wall)).toBe(false);
    expectOutwardClosed(box.shape);
    expect(enclosedVolume(box.shape)).toBeCloseTo(LONG_BOX_VOLUME);
  });

  it('keeps the middle wall when removing it would leave the box open', () => {
    // The right end is missing, so the wall is a shelf in an open box.
    const box = longBox({ skipLines: [LEFT_TOP], faces: [...BOTTOM_HALVES, TOP_HALVES.right, ...SIDE_HALVES, MIDDLE_WALL] });
    const wall = faceThrough(box, MIDDLE_WALL);
    drawBetween(box, LEFT_TOP);
    expect(faceThrough(box, TOP_HALVES.left)).toBeDefined();
    expect(box.shape.hasFace(wall)).toBe(true);
  });

  it('never removes a face that the user drew in the same edit', () => {
    // No top halves, no middle wall and no middle top line.
    const box = longBox({ skipLines: [MIDDLE_TOP], faces: [...BOTTOM_HALVES, ...SIDE_HALVES, ENDS.left, ENDS.right] });
    drawBetween(box, MIDDLE_TOP);
    // The new line closes both top halves and the middle wall. The wall is
    // inside the box, but the user just made it, so it stays.
    expect(faceThrough(box, TOP_HALVES.left)).toBeDefined();
    expect(faceThrough(box, TOP_HALVES.right)).toBeDefined();
    expect(faceThrough(box, MIDDLE_WALL)).toBeDefined();
  });

  it('leaves an inside face alone when the shape was already closed', () => {
    const allFaces = [...BOTTOM_HALVES, TOP_HALVES.left, TOP_HALVES.right, ...SIDE_HALVES, ENDS.left, ENDS.right, MIDDLE_WALL];
    const box = longBox({ skipLines: [], faces: allFaces });
    const wall = faceThrough(box, MIDDLE_WALL);
    // A line across a bottom half splits it in two. That closes nothing new,
    // so the wall stays.
    drawBetween(box, BOTTOM_DIAGONAL);
    expect(box.shape.faces()).toHaveLength(allFaces.length + 1);
    expect(box.shape.hasFace(wall)).toBe(true);
  });
});

// The thin walls scene with the walls erased: a closed solid with every line
// at 2 faces.
function thinWallsFixed() {
  const scene = sceneFromFile(THIN_FILE);
  erase(scene, { objectId: THIN_OBJECT, faceIds: THIN_WALLS });
  return { scene, shape: scene.shapeOfObject(THIN_OBJECT) };
}

function faceIds(shape) {
  return shape.faces().map((face) => face.id);
}

describe('inside faces on the thin walls scene', () => {
  it('finds the 4 walls to remove, and keeps the real face that overlaps them', () => {
    const scene = sceneFromFile(THIN_FILE);
    const shape = scene.shapeOfObject(THIN_OBJECT);
    expect(removeInsideFaces(shape, { closedIn: () => true })).toEqual(THIN_WALLS);
    expect(shape.hasFace(THIN_REAL_FACE)).toBe(true);
    expectOutwardClosed(shape);
  });

  it('is a closed solid once the walls are erased', () => {
    const { shape } = thinWallsFixed();
    expectOutwardClosed(shape);
    expect(openLineIds(shape)).toEqual([]);
  });

  it('a Move join into the corner fills no walls inside the solid', () => {
    const { scene: fixed, shape: fixedShape } = thinWallsFixed();
    const lines = fixedShape.edgesAt(THIN_CORNER);
    expect(lines.length).toBeGreaterThan(0);
    for (const edgeId of lines) {
      // A copy of the fixed scene for each line at the corner.
      const scene = createScene(fixed.toData());
      const shape = scene.shapeOfObject(THIN_OBJECT);
      const before = faceIds(shape);
      const t = shape.edge(edgeId).a === THIN_CORNER ? NEAR_START : NEAR_END;
      const { pointId } = splitLine(scene, { objectId: THIN_OBJECT, edgeId, t });
      joinPoints(scene, { objectId: THIN_OBJECT, from: pointId, into: THIN_CORNER });
      expect(faceIds(shape)).toEqual(before);
      expectOutwardClosed(shape);
    }
  });
});

describe('a Move join on a long box', () => {
  // The left top line ends at a loose point above the corner (0, 0, 1). The
  // left top half and the left end have no faces yet.
  const LOOSE_CORNER = [0, 0.1, 1.1];
  const LEFT_TOP_START = LEFT_TOP[0];
  const LEFT_TOP_END = LEFT_TOP[1];

  function boxWithLooseCorner() {
    const box = longBox({ skipLines: [LEFT_TOP], faces: [...BOTTOM_HALVES, TOP_HALVES.right, ...SIDE_HALVES, ENDS.right, MIDDLE_WALL] });
    const loose = box.shape.addPoint(LOOSE_CORNER);
    box.shape.addEdge({ a: box.points[LEFT_TOP_START], b: loose });
    return { ...box, loose };
  }

  it('closes the box and removes the middle wall in the same join', () => {
    const box = boxWithLooseCorner();
    const wall = faceThrough(box, MIDDLE_WALL);
    joinPoints(box.scene, { objectId: box.objectId, from: box.loose, into: box.points[LEFT_TOP_END] });
    expect(faceThrough(box, TOP_HALVES.left)).toBeDefined();
    expect(faceThrough(box, ENDS.left)).toBeDefined();
    expect(box.shape.hasFace(wall)).toBe(false);
    expectOutwardClosed(box.shape);
    expect(enclosedVolume(box.shape)).toBeCloseTo(LONG_BOX_VOLUME);
  });

  it('fills no new wall when the box was already closed', () => {
    const allFaces = [...BOTTOM_HALVES, TOP_HALVES.left, TOP_HALVES.right, ...SIDE_HALVES, ENDS.left, ENDS.right];
    const box = longBox({ skipLines: [], faces: allFaces });
    // A loose point near the middle bottom corner (1, 0, 0), on a short line
    // from it, joins back into the corner. The middle loop through it is
    // inside the box, so it gets no face.
    const loose = box.shape.addPoint([1, 0.1, 0.1]);
    box.shape.addEdge({ a: box.points[MIDDLE_WALL[0]], b: loose });
    joinPoints(box.scene, { objectId: box.objectId, from: loose, into: box.points[MIDDLE_WALL[0]] });
    expect(box.shape.faces()).toHaveLength(allFaces.length);
    expect(faceThrough(box, MIDDLE_WALL)).toBeUndefined();
    expectOutwardClosed(box.shape);
  });
});
