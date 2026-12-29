// Meshing: faces that share a line meet on the same points, each fill follows
// "Fill and detail" in docs/format-v4.md, triangles face the front, and the
// meshes enclose the right volume.
import { describe, expect, it } from 'vitest';
import { closestOnSegment, newellNormal } from '../../src/core/planar.js';
import { loopPath } from '../../src/doc/linePath.js';
import { createShape } from '../../src/doc/shape.js';
import { bentMesh, meshFace, meshShape, sampleLines } from '../../src/mesh/meshing.js';
import { readShapeFile } from '../doc/shapeChecks.js';

// A mesh point this close to a sampled piece of a line lies on that line.
// Points made on a piece sit within rounding of it, far below this.
const ON_LINE_DISTANCE = 1e-9;
// Triangles smaller than this have no direction to check. A fan from a
// corner makes such slivers along a straight side with several pieces.
const SLIVER_AREA = 1e-12;
const AREA_DIGITS = 9;
const VOLUME_DIGITS = 9;
// A tetrahedron's volume is its triple product over 6.
const TRIPLE_PRODUCT_PER_VOLUME = 6;

// The box is 1 m on each side. The donut is 2 by 2 by 1 m with a 1 by 1 m
// tunnel. The face with a hole is a 2 m square with a 1 m square hole.
const BOX_VOLUME = 1;
const DONUT_VOLUME = 3;
const FACE_WITH_HOLE_AREA = 3;
const HOLE_CORNERS = [[0.5, 0.5], [1.5, 1.5]];
// The disc's 16-cornered circle of radius 0.5: 16 triangles of r² sin(2π / 16) / 2.
const DISC_CORNERS = 16;
const DISC_RADIUS = 0.5;
const DISC_AREA = (DISC_CORNERS * DISC_RADIUS ** 2 * Math.sin((2 * Math.PI) / DISC_CORNERS)) / 2;
// The file keeps the disc's corners to 6 decimals, so its area is only this close.
const DISC_AREA_DIGITS = 6;

const PATCH_DETAIL = 16;
// The patch next to a flat face: its bottom line has more pieces than its
// top line, and both have fewer than the strokes.
const BOTTOM_SEGMENTS = 3;
const TOP_SEGMENTS = 1;
const SIDE_SEGMENTS = 2;
const SMALL_DETAIL = 2;
// Line ids in strokes.json: the square of lines in loop order, the stroke
// that doubles back (16 pieces) and the straight line (1 piece) across from it.
const STROKE_SQUARE = [5, 6, 7, 8];
const ZIGZAG_LINE = 6;
const STRAIGHT_LINE = 8;
// The apex of the pyramid built on the strokes test shape.
const APEX = [0.5, 0.5, 1];
// A 3 m wide patch whose bottom is a bent stroke of 2 pieces with different
// lengths, under a straight top of 5 pieces. Spread by length, the bottom's
// new pieces stay within EVEN_PIECE_RATIO of each other.
const SPREAD_WIDTH = 3;
const SPREAD_SEGMENTS = [2, 1, 5, 1];
const SPREAD_GRID_COLUMNS = 5;
const BENT_BOTTOM = { type: 'path', n: [0, 0, 1], points: [[0.25, -0.25]] };
const EVEN_PIECE_RATIO = 2;
// A line on the bottom of a triangle that leans over and hides from its start.
const DENT = { type: 'path', n: [0, 0, 1], points: [[0.6, 0.05], [0.05, 0.5], [0.8, 0.05]] };
// Areas of the right triangle with unit legs, and of the pentagon under the
// patch: a unit square plus a triangle 1 m wide and 0.5 m high.
const TRIANGLE_AREA = 1 / 2;
const PENTAGON_AREA = 5 / 4;
// The middle of a Coons patch on straight sides is the average of its
// corners, so one corner lifted by 1 m lifts the middle by a quarter.
const BENT_MIDDLE_HEIGHT = 1 / 4;

function fileShape(fileName) {
  return createShape(readShapeFile(fileName).model.shapes[0]);
}

// --- shapes built for these tests --------------------------------------------

// A square face on z = 0, 1 m high, that fronts +Z. `segments`, `lift` and
// `curves` list a value for each side or corner, starting at the origin.
function squareShape({ detail = 1, width = 1, segments = [1, 1, 1, 1], lift = [0, 0, 0, 0], curves = [] } = {}) {
  const shape = createShape({ id: 's1' });
  const corners = [[0, 0], [width, 0], [width, 1], [0, 1]].map(([x, y], index) => shape.addPoint([x, y, lift[index]]));
  const lines = corners.map((pointId, index) =>
    shape.addEdge({ a: pointId, b: corners[(index + 1) % corners.length], segments: segments[index], ...(curves[index] && { curve: curves[index] }) }),
  );
  shape.addFace({ loops: [lines], detail });
  return shape;
}

// The strokes test shape closed into a pyramid: its square of three strokes
// and one straight line is the base, a patch that fronts down, and four fans
// rise to an apex. The base's opposite sides have 16 and 1 pieces.
function strokePyramid() {
  const data = readShapeFile('strokes.json').model.shapes[0];
  const shape = createShape(data);
  const base = STROKE_SQUARE;
  const apex = shape.addPoint(APEX);
  const rising = new Map(shape.points().filter((point) => point.id !== apex).map((point) => [point.id, shape.addEdge({ a: point.id, b: apex })]));
  shape.addFace({ loops: [[...base].reverse().map((entry) => -entry)] });
  for (const lineId of base) {
    const { a, b } = shape.edge(lineId);
    shape.addFace({ loops: [[lineId, rising.get(b), -rising.get(a)]] });
  }
  return shape;
}

// A unit square patch on z = 0 with a flat pentagon under it. They share the
// patch's bottom line, which has more pieces than the patch's top line.
function patchOverPentagon() {
  const shape = createShape({ id: 's1' });
  const [left, right, topRight, topLeft, tipRight, tip, tipLeft] = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [1, -1, 0], [0.5, -1.5, 0], [0, -1, 0],
  ].map((position) => shape.addPoint(position));
  const line = (a, b, segments = 1) => shape.addEdge({ a, b, segments });
  const bottom = line(left, right, BOTTOM_SEGMENTS);
  const patchSides = [line(right, topRight, SIDE_SEGMENTS), line(topRight, topLeft, TOP_SEGMENTS), line(topLeft, left, SIDE_SEGMENTS)];
  shape.addFace({ loops: [[bottom, ...patchSides]], detail: SMALL_DETAIL });
  const pentagonSides = [line(left, tipLeft), line(tipLeft, tip), line(tip, tipRight), line(tipRight, right)];
  shape.addFace({ loops: [[...pentagonSides, -bottom]] });
  return shape;
}

// --- reading meshes ------------------------------------------------------------

function meshPoints(mesh) {
  const points = [];
  for (let index = 0; index < mesh.positions.length; index += 3) points.push(mesh.positions.slice(index, index + 3));
  return points;
}

function meshTriangles(mesh) {
  const points = meshPoints(mesh);
  const triangles = [];
  for (let index = 0; index < mesh.indices.length; index += 3) triangles.push(mesh.indices.slice(index, index + 3).map((pointIndex) => points[pointIndex]));
  return triangles;
}

// The mesh points that lie on a line's sampled pieces, each once, in a fixed
// order so two meshes compare.
function pointsOnLine(mesh, samples) {
  const onLine = meshPoints(mesh).filter((point) => samples.slice(1).some((end, index) => closestOnSegment(point, samples[index], end).distance < ON_LINE_DISTANCE));
  const unique = [...new Map(onLine.map((point) => [point.join(), point])).values()];
  return unique.sort((first, second) => first[0] - second[0] || first[1] - second[1] || first[2] - second[2]);
}

function hasExactPoint(mesh, point) {
  return meshPoints(mesh).some((meshPoint) => meshPoint.every((value, axis) => value === point[axis]));
}

// Each line that two faces use, with the two faces.
function sharedLines(shape) {
  return shape.edges().map((edge) => ({ lineId: edge.id, faceIds: shape.facesUsingEdge(edge.id) })).filter(({ faceIds }) => faceIds.length === 2);
}

function cross([ax, ay, az], [bx, by, bz]) {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function dot(first, second) {
  return first.reduce((sum, value, axis) => sum + value * second[axis], 0);
}

function subtract(first, second) {
  return first.map((value, axis) => value - second[axis]);
}

// Twice the area of a triangle, along its facing direction.
function triangleNormal([first, second, third]) {
  return cross(subtract(second, first), subtract(third, first));
}

function meshArea(mesh) {
  return meshTriangles(mesh).reduce((sum, triangle) => sum + Math.hypot(...triangleNormal(triangle)) / 2, 0);
}

function meshVolume(meshes) {
  let volume = 0;
  for (const mesh of meshes.values()) {
    for (const [first, second, third] of meshTriangles(mesh)) volume += dot(first, cross(second, third)) / TRIPLE_PRODUCT_PER_VOLUME;
  }
  return volume;
}

// Twice the area of a loop, along its facing direction.
function newellSum(points) {
  return points.reduce((sum, point, index) => cross(point, points[(index + 1) % points.length]).map((value, axis) => value + sum[axis]), [0, 0, 0]);
}

// The Newell normal of a face's sampled outline, which defines its front.
function sampledOutlineNormal(shape, face) {
  const lineSamples = sampleLines(shape);
  const outline = face.loops[0].flatMap((entry) => {
    const samples = lineSamples.get(Math.abs(entry));
    return (entry > 0 ? samples : [...samples].reverse()).slice(0, -1);
  });
  return newellNormal(outline);
}

// --- tests ---------------------------------------------------------------------

describe('lines shared by two faces', () => {
  const sameCountShapes = {
    box: () => fileShape('box.json'),
    donut: () => fileShape('donut.json'),
    'face with a hole, plus the same face turned around': () => {
      const shape = fileShape('faceWithHole.json');
      shape.addFace({ loops: shape.face(17).loops.map((loop) => [...loop].reverse().map((entry) => -entry)) });
      return shape;
    },
  };

  for (const [name, build] of Object.entries(sameCountShapes)) {
    it(`give exactly the same points in both faces: ${name}`, () => {
      const shape = build();
      const meshes = meshShape(shape);
      const lineSamples = sampleLines(shape);
      const lines = sharedLines(shape);
      expect(lines.length).toBeGreaterThan(0);
      for (const { lineId, faceIds } of lines) {
        const [first, second] = faceIds.map((faceId) => pointsOnLine(meshes.get(faceId), lineSamples.get(lineId)));
        expect(first).toEqual(second);
        expect(first).toHaveLength(lineSamples.get(lineId).length);
      }
    });
  }

  // When a patch side has fewer pieces than its grid, the patch adds points on
  // the sampled pieces. The neighbor's points are all there, and the extra
  // points sit on its pieces, so no crack opens.
  for (const [name, build] of Object.entries({ 'stroke pyramid of a patch and fans': strokePyramid, 'patch next to a flat face': patchOverPentagon })) {
    it(`keep every sample in both faces, with extra patch points only on the pieces: ${name}`, () => {
      const shape = build();
      const meshes = meshShape(shape);
      const lineSamples = sampleLines(shape);
      for (const { lineId, faceIds } of sharedLines(shape)) {
        const samples = lineSamples.get(lineId);
        for (const faceId of faceIds) {
          for (const sample of samples) expect(hasExactPoint(meshes.get(faceId), sample)).toBe(true);
        }
        const [first, second] = faceIds.map((faceId) => pointsOnLine(meshes.get(faceId), samples));
        const fewer = first.length <= second.length ? first : second;
        expect(fewer).toHaveLength(samples.length);
      }
    });
  }

  it('share points when the patch side has the most pieces', () => {
    const shape = patchOverPentagon();
    const [patch, pentagon] = shape.faces();
    const bottom = patch.loops[0][0];
    const samples = sampleLines(shape).get(bottom);
    const meshes = meshShape(shape);
    expect(pointsOnLine(meshes.get(patch.id), samples)).toEqual(pointsOnLine(meshes.get(pentagon.id), samples));
  });

  it('meet a fan on the stroke with 16 pieces, and add points where the base side has 1', () => {
    const shape = strokePyramid();
    const meshes = meshShape(shape);
    const lineSamples = sampleLines(shape);
    const base = shape.faces().find((face) => face.loops[0].length === 4);
    const zigzag = ZIGZAG_LINE;
    const straight = STRAIGHT_LINE;
    const fanOn = (lineId) => shape.facesUsingEdge(lineId).find((faceId) => faceId !== base.id);
    expect(pointsOnLine(meshes.get(base.id), lineSamples.get(zigzag))).toEqual(pointsOnLine(meshes.get(fanOn(zigzag)), lineSamples.get(zigzag)));
    const baseOnStraight = pointsOnLine(meshes.get(base.id), lineSamples.get(straight));
    expect(baseOnStraight).toHaveLength(lineSamples.get(zigzag).length);
    expect(pointsOnLine(meshes.get(fanOn(straight)), lineSamples.get(straight))).toHaveLength(lineSamples.get(straight).length);
  });
});

describe('patch fill', () => {
  it('gives a 16 by 16 grid for detail 16 with straight sides', () => {
    const shape = squareShape({ detail: PATCH_DETAIL });
    const mesh = bentMesh(shape, shape.faces()[0], sampleLines(shape));
    const points = meshPoints(mesh);
    expect(points).toHaveLength((PATCH_DETAIL + 1) ** 2);
    expect(mesh.indices).toHaveLength(PATCH_DETAIL * PATCH_DETAIL * 2 * 3);
    const step = 1 / PATCH_DETAIL;
    points.forEach((point, index) => {
      const column = index % (PATCH_DETAIL + 1);
      const row = Math.floor(index / (PATCH_DETAIL + 1));
      expect(point[0]).toBeCloseTo(column * step, AREA_DIGITS);
      expect(point[1]).toBeCloseTo(row * step, AREA_DIGITS);
    });
  });

  it('starts at the first entry, with u along it and v back along the last entry', () => {
    const shape = squareShape({ detail: SMALL_DETAIL });
    const points = meshPoints(bentMesh(shape, shape.faces()[0], sampleLines(shape)));
    expect(points[0]).toEqual([0, 0, 0]);
    expect(points[SMALL_DETAIL]).toEqual([1, 0, 0]);
    expect(points[points.length - 1]).toEqual([1, 1, 0]);
  });

  it('takes the grid count from the side with the most pieces in each direction', () => {
    const segments = [BOTTOM_SEGMENTS, SIDE_SEGMENTS, TOP_SEGMENTS, 1];
    const shape = squareShape({ detail: 1, segments });
    const points = meshPoints(bentMesh(shape, shape.faces()[0], sampleLines(shape)));
    expect(points).toHaveLength((BOTTOM_SEGMENTS + 1) * (SIDE_SEGMENTS + 1));
  });

  it('spreads extra points on a side by length, keeping its samples', () => {
    const shape = squareShape({ width: SPREAD_WIDTH, segments: SPREAD_SEGMENTS, curves: [BENT_BOTTOM] });
    const face = shape.faces()[0];
    const samples = sampleLines(shape).get(face.loops[0][0]);
    const bottomRow = meshPoints(bentMesh(shape, face, sampleLines(shape))).slice(0, SPREAD_GRID_COLUMNS + 1);
    for (const sample of samples) expect(bottomRow).toContainEqual(sample);
    const sampleLengths = samples.slice(1).map((point, index) => Math.hypot(...subtract(point, samples[index])));
    expect(sampleLengths[0]).not.toBeCloseTo(sampleLengths[1]);
    const pieceLengths = bottomRow.slice(1).map((point, index) => Math.hypot(...subtract(point, bottomRow[index])));
    expect(Math.max(...pieceLengths) / Math.min(...pieceLengths)).toBeLessThan(EVEN_PIECE_RATIO);
  });

  it('meshes a bent patch through its four lifted corners', () => {
    const shape = squareShape({ detail: SMALL_DETAIL, lift: [0, 0, 1, 0] });
    const points = meshPoints(bentMesh(shape, shape.faces()[0], sampleLines(shape)));
    expect(points[points.length - 1]).toEqual([1, 1, 1]);
    const middle = points[Math.floor(points.length / 2)];
    expect(middle[2]).toBeCloseTo(BENT_MIDDLE_HEIGHT, AREA_DIGITS);
  });
});

describe('flat faces whose outline curves inward', () => {
  // A triangle outside the outline adds area, so the area alone finds it.
  const outlineArea = (shape, face) => Math.hypot(...newellSum(loopPath(shape, face.loops[0]))) / 2;

  it('fill only the inside of 4 sides with two arcs cut out', () => {
    const shape = fileShape('bugs/extra-face-arcs.json');
    const [face] = shape.faces();
    expect(meshArea(meshFace(shape, face))).toBeCloseTo(outlineArea(shape, face), AREA_DIGITS);
  });

  it('fill only the inside of 3 sides with a deep dent', () => {
    const shape = createShape({ id: 's1' });
    const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0]].map((position) => shape.addPoint(position));
    const lines = corners.map((pointId, index) => shape.addEdge({ a: pointId, b: corners[(index + 1) % corners.length], ...(index === 0 && { segments: DENT.points.length + 1, curve: DENT }) }));
    shape.addFace({ loops: [lines] });
    const [face] = shape.faces();
    expect(meshArea(meshFace(shape, face))).toBeCloseTo(outlineArea(shape, face), AREA_DIGITS);
  });
});

describe('fan and flat fill', () => {
  it('fills a 3-sided face as a fan from the start of its first entry', () => {
    const shape = createShape({ id: 's1' });
    const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0]].map((position) => shape.addPoint(position));
    const lines = corners.map((pointId, index) => shape.addEdge({ a: pointId, b: corners[(index + 1) % corners.length], segments: SIDE_SEGMENTS }));
    shape.addFace({ loops: [lines] });
    const mesh = bentMesh(shape, shape.faces()[0], sampleLines(shape));
    expect(meshPoints(mesh)[0]).toEqual([0, 0, 0]);
    expect(mesh.indices.filter((pointIndex, index) => index % 3 === 0).every((pointIndex) => pointIndex === 0)).toBe(true);
    expect(meshArea(mesh)).toBeCloseTo(TRIANGLE_AREA, AREA_DIGITS);
  });

  it('leaves the hole of a face with a hole empty', () => {
    const shape = fileShape('faceWithHole.json');
    const mesh = meshFace(shape, shape.faces()[0]);
    expect(meshArea(mesh)).toBeCloseTo(FACE_WITH_HOLE_AREA, AREA_DIGITS);
    const [[holeLeft, holeBottom], [holeRight, holeTop]] = HOLE_CORNERS;
    for (const triangle of meshTriangles(mesh)) {
      const [x, y] = [0, 1].map((axis) => triangle.reduce((sum, point) => sum + point[axis], 0) / 3);
      expect(x > holeLeft && x < holeRight && y > holeBottom && y < holeTop).toBe(false);
    }
  });

  it('fills a 5-sided face flat', () => {
    const shape = patchOverPentagon();
    const pentagon = shape.faces()[1];
    expect(meshArea(meshFace(shape, pentagon))).toBeCloseTo(PENTAGON_AREA, AREA_DIGITS);
  });

  it('fills a face whose outline is one closed line flat, facing its front', () => {
    const shape = fileShape('disc.json');
    const mesh = meshFace(shape, shape.faces()[0]);
    expect(meshArea(mesh)).toBeCloseTo(DISC_AREA, DISC_AREA_DIGITS);
    for (const point of meshPoints(mesh)) expect(point[2]).toBe(0);
    for (const triangle of meshTriangles(mesh)) expect(triangleNormal(triangle)[2]).toBeGreaterThan(0);
    const [edge] = shape.edges();
    for (const sample of sampleLines(shape).get(edge.id)) expect(hasExactPoint(mesh, sample)).toBe(true);
  });

  it('gives no triangles for a face with no area', () => {
    const shape = createShape({ id: 's1' });
    const [first, second] = [[0, 0, 0], [1, 0, 0]].map((position) => shape.addPoint(position));
    const lines = [shape.addEdge({ a: first, b: second }), shape.addEdge({ a: second, b: first })];
    shape.addFace({ loops: [lines] });
    expect(meshFace(shape, shape.faces()[0])).toEqual({ positions: [], indices: [] });
  });
});

describe('front of the triangles', () => {
  const shapes = {
    box: () => fileShape('box.json'),
    donut: () => fileShape('donut.json'),
    'face with a hole': () => fileShape('faceWithHole.json'),
    'patch next to a flat face': patchOverPentagon,
    'bent patch': () => squareShape({ detail: PATCH_DETAIL, lift: [0, 0, 1, 0] }),
    'fan and patch of straight lines': () => {
      const shape = createShape({ id: 's1' });
      const corners = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [-1, 0.5, 0]].map((position) => shape.addPoint(position));
      const line = (a, b) => shape.addEdge({ a: corners[a], b: corners[b], segments: SIDE_SEGMENTS });
      const square = [line(0, 1), line(1, 2), line(2, 3), line(3, 0)];
      shape.addFace({ loops: [square], detail: PATCH_DETAIL });
      shape.addFace({ loops: [[-square[3], line(3, 4), line(4, 0)]] });
      return shape;
    },
  };

  for (const [name, build] of Object.entries(shapes)) {
    it(`agrees with the face's Newell normal: ${name}`, () => {
      const shape = build();
      const meshes = meshShape(shape);
      for (const face of shape.faces()) {
        const normal = sampledOutlineNormal(shape, face);
        const triangles = meshTriangles(meshes.get(face.id)).map(triangleNormal).filter((direction) => Math.hypot(...direction) > SLIVER_AREA);
        expect(triangles.length).toBeGreaterThan(0);
        for (const direction of triangles) expect(dot(direction, normal)).toBeGreaterThan(0);
      }
    });
  }

  it('turns over with the face', () => {
    const shape = squareShape({ detail: SMALL_DETAIL });
    const face = shape.faces()[0];
    shape.addFace({ loops: [[...face.loops[0]].reverse().map((entry) => -entry)] });
    const [front, back] = shape.faces().map((each) => meshTriangles(meshFace(shape, each)).map(triangleNormal));
    for (const direction of front) expect(direction[2]).toBeGreaterThan(0);
    for (const direction of back) expect(direction[2]).toBeLessThan(0);
  });
});

describe('enclosed volume', () => {
  it('is 1 for the box', () => {
    expect(meshVolume(meshShape(fileShape('box.json')))).toBeCloseTo(BOX_VOLUME, VOLUME_DIGITS);
  });

  it('is 3 for the donut', () => {
    expect(meshVolume(meshShape(fileShape('donut.json')))).toBeCloseTo(DONUT_VOLUME, VOLUME_DIGITS);
  });
});
