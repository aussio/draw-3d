// The test shapes in test/shapes/: the saved files match their builders, and
// the closed shapes follow the "Front and back" rules of the format.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { newellNormal, planeFrame, signedArea, toFlat, triangulateFlat } from '../../src/core/planar.js';
import { readScene, writeScene } from '../../src/format/sceneFormat.js';
import { buildTestShapes } from '../shapes/buildShapes.js';

const SHAPES_FOLDER = join(dirname(fileURLToPath(import.meta.url)), '../shapes');
const VOLUME_DIGITS = 9;
// The box is 1 m on each side. The donut is 2 by 2 by 1 m with a 1 by 1 m
// tunnel through it.
const BOX_VOLUME = 1;
const DONUT_VOLUME = 3;

function readShape(fileName) {
  return readScene(readFileSync(join(SHAPES_FOLDER, fileName), 'utf8')).model.shapes[0];
}

// The positions around a loop of straight edges: the start of each entry.
function loopPositions(loop, shape) {
  const edges = new Map(shape.edges.map((edge) => [edge.id, edge]));
  const positions = new Map(shape.points.map((point) => [point.id, point.position]));
  return loop.map((entry) => {
    const edge = edges.get(Math.abs(entry));
    return positions.get(entry > 0 ? edge.a : edge.b);
  });
}

// Each loop flattened onto the plane that the outline fronts.
function flatLoops(face, shape) {
  const loops = face.loops.map((loop) => loopPositions(loop, shape));
  const frame = planeFrame(newellNormal(loops[0]), loops[0][0]);
  return { loops, flat: loops.map((loop) => loop.map((position) => toFlat(position, frame))) };
}

// The volume inside the faces: positive when every face points outward.
function enclosedVolume(shape) {
  let volume = 0;
  for (const face of shape.faces) {
    const { loops, flat } = flatLoops(face, shape);
    const positions = loops.flat();
    for (const triangle of triangulateFlat(flat[0], flat.slice(1))) {
      const [first, second, third] = triangle.map((index) => positions[index]);
      volume += dot(first, cross(second, third)) / 6;
    }
  }
  return volume;
}

function cross([ax, ay, az], [bx, by, bz]) {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function dot(first, second) {
  return first.reduce((sum, value, axis) => sum + value * second[axis], 0);
}

describe('test shape files', () => {
  const built = buildTestShapes();

  it('has a file for each builder and a builder for each file', () => {
    const files = readdirSync(SHAPES_FOLDER).filter((name) => name.endsWith('.json')).sort();
    expect(files).toEqual(Object.keys(built).sort());
  });

  for (const [fileName, data] of Object.entries(built)) {
    it(`${fileName} matches its builder; run node test/shapes/writeShapes.js after a change`, () => {
      expect(readFileSync(join(SHAPES_FOLDER, fileName), 'utf8')).toBe(writeScene(data));
    });
  }

  it('has a face with holes in the donut and a scene with cut lines', () => {
    expect(readShape('donut.json').faces.filter((face) => face.loops.length > 1)).toHaveLength(2);
    expect(readScene(readFileSync(join(SHAPES_FOLDER, 'cutLines.json'), 'utf8')).view.cuts).toHaveLength(2);
  });

  it('has several drawn path lines in the strokes shape', () => {
    expect(readShape('strokes.json').edges.filter((edge) => edge.curve.type === 'path').length).toBeGreaterThan(1);
  });

  it('has one closed line with a face in the disc', () => {
    const shape = readShape('disc.json');
    expect(shape.points).toHaveLength(1);
    expect(shape.edges).toHaveLength(1);
    const [edge] = shape.edges;
    expect(edge.a).toBe(edge.b);
    expect(edge.curve.u).toEqual([1, 0, 0]);
    expect(shape.faces.map((face) => face.loops)).toEqual([[[edge.id]]]);
  });
});

describe('front and back of the test shapes', () => {
  for (const [fileName, volume] of [['box.json', BOX_VOLUME], ['donut.json', DONUT_VOLUME]]) {
    const shape = readShape(fileName);

    it(`${fileName}: outlines run counterclockwise and holes clockwise from the front`, () => {
      for (const face of shape.faces) {
        const [outline, ...holes] = flatLoops(face, shape).flat;
        expect(signedArea(outline)).toBeGreaterThan(0);
        for (const hole of holes) expect(signedArea(hole)).toBeLessThan(0);
      }
    });

    it(`${fileName}: faces that share a line use it in opposite directions`, () => {
      const uses = new Map();
      for (const entry of shape.faces.flatMap((face) => face.loops.flat())) {
        uses.set(Math.abs(entry), [...(uses.get(Math.abs(entry)) ?? []), Math.sign(entry)]);
      }
      expect([...uses.keys()].sort()).toEqual(shape.edges.map((edge) => edge.id).sort());
      for (const signs of uses.values()) expect(signs.sort()).toEqual([-1, 1]);
    });

    it(`${fileName}: faces point outward`, () => {
      expect(enclosedVolume(shape)).toBeCloseTo(volume, VOLUME_DIGITS);
    });
  }

  it('faceWithHole.json fronts +Z, with its hole clockwise', () => {
    const shape = readShape('faceWithHole.json');
    const [face] = shape.faces;
    const { loops, flat } = flatLoops(face, shape);
    expect(newellNormal(loops[0])).toEqual([0, 0, 1]);
    expect(signedArea(flat[1])).toBeLessThan(0);
  });
});
