// Helpers for the doc/ tests: load a test shape file into a scene, and check
// the "Front and back" rules on a live shape.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newellNormal, planeFrame, toFlat, triangulateFlat } from '../../src/core/planar.js';
import { readScene } from '../../src/format/sceneFormat.js';
import { createScene } from '../../src/doc/scene.js';

const SHAPES_FOLDER = join(dirname(fileURLToPath(import.meta.url)), '../shapes');
// A tetrahedron's volume is its triple product over 6.
const TRIPLE_PRODUCT_PER_VOLUME = 6;

export function shapeFileText(fileName) {
  return readFileSync(join(SHAPES_FOLDER, fileName), 'utf8');
}

export function readShapeFile(fileName) {
  return readScene(shapeFileText(fileName));
}

export function sceneFromFile(fileName) {
  return createScene(readShapeFile(fileName).model);
}

// The positions around each loop of a face, assuming straight lines.
function loopPositions(shape, face) {
  return face.loops.map((loop) => shape.loopPoints(loop).map((pointId) => shape.pointPosition(pointId)));
}

function flatLoops(shape, face) {
  const loops = loopPositions(shape, face);
  const frame = planeFrame(newellNormal(loops[0]), loops[0][0]);
  return { loops, flat: loops.map((loop) => loop.map((position) => toFlat(position, frame))) };
}

// The volume inside the faces: positive when every face points outward.
export function enclosedVolume(shape) {
  let volume = 0;
  for (const face of shape.faces()) {
    const { loops, flat } = flatLoops(shape, face);
    const positions = loops.flat();
    for (const triangle of triangulateFlat(flat[0], flat.slice(1))) {
      const [first, second, third] = triangle.map((index) => positions[index]);
      volume += dot(first, cross(second, third)) / TRIPLE_PRODUCT_PER_VOLUME;
    }
  }
  return volume;
}

// For each line that two faces use: the signs of the two uses. Each pair
// must be [-1, 1].
export function sharedLineSigns(shape) {
  const uses = new Map();
  for (const entry of shape.faces().flatMap((face) => face.loops.flat())) {
    uses.set(Math.abs(entry), [...(uses.get(Math.abs(entry)) ?? []), Math.sign(entry)]);
  }
  return [...uses.values()].filter((signs) => signs.length > 1).map((signs) => signs.sort());
}

// Whether every line is used by exactly two faces.
export function isClosedSurface(shape) {
  return shape.edges().every((edge) => shape.facesUsingEdge(edge.id).length === 2);
}

function cross([ax, ay, az], [bx, by, bz]) {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function dot(first, second) {
  return first.reduce((sum, value, axis) => sum + value * second[axis], 0);
}
