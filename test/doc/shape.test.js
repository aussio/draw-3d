// One shape: loading and giving back plain data, the one id counter, the
// queries and the checks that make mistakes fail loudly.
import { describe, expect, it } from 'vitest';
import { byNumber } from '../../src/core/planar.js';
import { createShape, edgeIdsOf, facesAtPoint, otherEnd, removeUnused } from '../../src/doc/shape.js';
import { readShapeFile } from './shapeChecks.js';

// Box ids from test/shapes/buildShapes.js: point 1 is a corner, line 9 runs
// from point 5 to point 6 and face 13 is the front.
const BOX_CORNER = 1;
const BOX_LINE = 9;
const BOX_FRONT = 13;
// A position with more decimals than the file keeps, and the same rounded.
const LONG_POSITION = [0.1234564, 1.0000004, -2.9999996];
const ROUNDED_POSITION = [0.123456, 1, -3];

function boxShape() {
  return createShape(readShapeFile('box.json').model.shapes[0]);
}

// Two unit squares, side by side but not touching, in one shape.
function twoSquares() {
  const shape = createShape({ id: 's1' });
  for (const left of [0, 2]) {
    const corners = [[left, 0, 0], [left + 1, 0, 0], [left + 1, 1, 0], [left, 1, 0]].map((position) => shape.addPoint(position));
    const lines = corners.map((pointId, index) => shape.addEdge({ a: pointId, b: corners[(index + 1) % corners.length] }));
    shape.addFace({ loops: [lines] });
  }
  return shape;
}

describe('shape data', () => {
  it('gives back the data it loaded, for every test shape', () => {
    for (const fileName of ['box.json', 'donut.json', 'faceWithHole.json', 'strokes.json']) {
      const data = readShapeFile(fileName).model.shapes[0];
      expect(createShape(data).toData()).toEqual(data);
    }
  });

  it('hands out one counter to points, lines and faces', () => {
    const shape = createShape({ id: 's1' });
    const first = shape.addPoint([0, 0, 0]);
    const second = shape.addPoint([1, 0, 0]);
    const third = shape.addPoint([0, 1, 0]);
    const lines = [shape.addEdge({ a: first, b: second }), shape.addEdge({ a: second, b: third }), shape.addEdge({ a: third, b: first })];
    const face = shape.addFace({ loops: [lines] });
    expect([first, second, third, ...lines, face]).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(shape.nextId).toBe(8);
  });

  it('never hands out an id again after a removal', () => {
    const shape = boxShape();
    const nextId = shape.nextId;
    shape.removeFace(BOX_FRONT);
    expect(shape.addPoint([2, 2, 2])).toBe(nextId);
  });

  it('fails loudly when an id is the wrong kind', () => {
    const shape = boxShape();
    expect(() => shape.point(BOX_LINE)).toThrow('id 9 in shape s1 is a line, not a point');
    expect(() => shape.edge(BOX_CORNER)).toThrow('is a point, not a line');
    expect(() => shape.face(BOX_LINE)).toThrow('is a line, not a face');
    expect(() => shape.edgesAt(BOX_FRONT)).toThrow('is a face, not a point');
    expect(() => shape.point(1000)).toThrow('shape s1 has no point 1000');
  });

  it('answers lookups from its maps', () => {
    const shape = boxShape();
    expect(shape.edgesAt(BOX_CORNER)).toEqual([14, 17, 22]);
    expect(shape.edgesBetween(5, 6)).toEqual([BOX_LINE]);
    expect(shape.edgesBetween(6, 5)).toEqual([BOX_LINE]);
    expect(shape.edgesBetween(1, 7)).toEqual([]);
    expect(shape.facesUsingEdge(BOX_LINE)).toEqual([BOX_FRONT, 26]);
    expect(shape.loopPoints(shape.face(BOX_FRONT).loops[0])).toEqual([5, 6, 7, 8]);
    expect(shape.entryEnds(-BOX_LINE)).toEqual({ start: 6, end: 5 });
  });

  it('lists every line between two points, when there is more than one', () => {
    const shape = createShape({ id: 's1' });
    const first = shape.addPoint([0, 0, 0]);
    const second = shape.addPoint([1, 0, 0]);
    const straight = shape.addEdge({ a: first, b: second });
    const bent = shape.addEdge({ a: second, b: first, curve: { type: 'path', n: [0, 0, 1], points: [[0.5, 0.1]] } });
    expect(shape.edgesBetween(first, second)).toEqual([straight, bent]);
  });

  it('finds loose pieces, and a face holds its hole to its outline', () => {
    expect(createShape(readShapeFile('faceWithHole.json').model.shapes[0]).connectedPieces()).toHaveLength(1);
    const pieces = twoSquares().connectedPieces();
    expect(pieces.map((piece) => piece.pointIds)).toEqual([[1, 2, 3, 4], [10, 11, 12, 13]]);
    expect(pieces.map((piece) => piece.faceIds)).toEqual([[9], [18]]);
  });

  it('rounds new and moved points to 6 decimals', () => {
    const shape = createShape({ id: 's1' });
    const pointId = shape.addPoint(LONG_POSITION);
    expect(shape.pointPosition(pointId)).toEqual(ROUNDED_POSITION);
    shape.movePoint(pointId, LONG_POSITION.map((value) => value + 1));
    expect(shape.pointPosition(pointId)).toEqual(ROUNDED_POSITION.map((value) => value + 1));
  });

  it('refuses changes that would leave broken links', () => {
    const shape = boxShape();
    expect(() => shape.removePoint(BOX_CORNER)).toThrow('still has lines');
    expect(() => shape.removeEdge(BOX_LINE)).toThrow('still used by faces');
    expect(() => shape.addFace({ loops: [[9, 11]] })).toThrow('loop entry 9 starts at point 5, not at 8');
    expect(() => shape.addEdge({ a: BOX_CORNER, b: BOX_LINE })).toThrow('is a line, not a point');
  });

  it('refuses data with a repeated id or a nextId below an id in use', () => {
    const points = [{ id: 1, position: [0, 0, 0] }];
    expect(() => createShape({ id: 's1', points: [...points, { id: 1, position: [1, 0, 0] }] })).toThrow('id 1 is already used');
    expect(() => createShape({ id: 's1', nextId: 1, points })).toThrow('nextId 1');
  });

  it('keeps stored items from being changed by hand', () => {
    const shape = boxShape();
    expect(() => {
      shape.point(BOX_CORNER).position[0] = 5;
    }).toThrow();
  });
});

describe('toData', () => {
  it('gives the same frozen data until the shape changes, so comparing it is quick', () => {
    const shape = boxShape();
    const first = shape.toData();
    expect(shape.toData()).toBe(first);
    expect(() => first.points.push({})).toThrow();
    expect(() => (first.points[0].position[0] = 1)).toThrow();
  });

  it('gives new data after every kind of change, and leaves the old data as it was', () => {
    const shape = boxShape();
    const loose = {};
    const changes = [
      () => shape.movePoint(BOX_CORNER, LONG_POSITION),
      () => (loose.start = shape.addPoint([5, 0, 0])),
      () => (loose.end = shape.addPoint([6, 0, 0])),
      () => (loose.edge = shape.addEdge({ a: loose.start, b: loose.end })),
      () => shape.updateEdge(loose.edge, { smooth: true }),
      () => shape.removeEdge(loose.edge),
      () => shape.removePoint(loose.end),
      () => shape.updateFace(BOX_FRONT, { detail: 3 }),
      () => shape.removeFace(BOX_FRONT),
      () => shape.addFace({ loops: boxShape().face(BOX_FRONT).loops }),
    ];
    for (const change of changes) {
      const before = shape.toData();
      const copy = structuredClone(before);
      change();
      expect(shape.toData(), change.toString()).not.toEqual(copy);
      expect(before).toEqual(copy);
      expect(shape.toData()).toEqual(createShape(shape.toData()).toData());
    }
  });
});

describe('shape helpers', () => {
  it('gives each line of a face once, in loop order', () => {
    expect(edgeIdsOf({ loops: [[5, -9, 5], [-7]] })).toEqual([5, 9, 7]);
  });

  it('finds the faces at a point, in id order', () => {
    const shape = boxShape();
    const expected = shape.faces().filter((face) => face.loops.flatMap(shape.loopPoints).includes(BOX_CORNER)).map((face) => face.id);
    expect(expected).toHaveLength(3);
    expect(facesAtPoint(shape, BOX_CORNER)).toEqual(expected);
  });

  it('gives the point at the other end of a line, and the same point for a closed line', () => {
    expect(otherEnd({ a: 5, b: 6 }, 5)).toBe(6);
    expect(otherEnd({ a: 5, b: 6 }, 6)).toBe(5);
    expect(otherEnd({ a: 5, b: 5 }, 5)).toBe(5);
  });

  it('removes only the lines and points that nothing uses', () => {
    const shape = twoSquares();
    const [gone, kept] = shape.faces();
    const linesOf = [gone, kept].map(edgeIdsOf);
    const pointsOf = [gone, kept].map((face) => shape.loopPoints(face.loops[0]));
    shape.removeFace(gone.id);
    removeUnused(shape, linesOf.flat(), pointsOf.flat());
    expect(shape.edges().map((edge) => edge.id)).toEqual(linesOf[1]);
    expect(shape.points().map((point) => point.id)).toEqual(pointsOf[1]);
  });

  it('sorts ids as numbers', () => {
    expect([10, 9, 1].sort(byNumber)).toEqual([1, 9, 10]);
  });
});
