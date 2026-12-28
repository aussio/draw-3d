// Face finding: which faces a new line makes, whether a line really runs
// across a face, and which way new faces point.
import { describe, expect, it } from 'vitest';
import { newellNormal } from '../../src/core/planar.js';
import { createScene } from '../../src/doc/scene.js';
import { drawLine } from '../../src/modeling/edits.js';
import { enclosedVolume, isClosedSurface, sceneFromFile, sharedLineSigns } from '../doc/shapeChecks.js';

const VOLUME_DIGITS = 9;
const PATCH_DETAIL = 16;
// The flat face with a hole: face 17, a 2 m square with a 1 m square hole.
const HOLE_FACE = 17;

const PENTAGON = [[0, 0, 0], [2, 0, 0], [3, 1, 0], [1, 2, 0], [-1, 1, 0]];
const HEXAGON = [[0, 0, 0], [1, 0, 0], [2, 1, 0], [2, 2, 0], [1, 2, 0], [0, 1, 0]];
// An L: a 2 m square with its top right quarter cut away.
const L_SHAPE = [[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]];
// A 4-sided loop with one corner lifted, so it is not flat.
const BENT_QUAD = [[0, 0, 0], [1, 0, 0], [1, 1, 0.5], [0, 1, 0]];
const UNIT_CUBE_CORNERS = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
// The 12 sides of a cube as pairs of corners, in a jumbled drawing order.
const CUBE_SIDES = [[4, 5], [0, 1], [1, 5], [2, 3], [6, 7], [3, 7], [0, 4], [5, 6], [1, 2], [7, 4], [2, 6], [3, 0]];
const FAR_CUBE_OFFSET = [-3, 2, -5];

// Draws lines from each position to the next, back to the first when `closed`.
// Returns the object id.
function drawPath(scene, positions, { objectId = null, closed = true, detail } = {}) {
  let target = objectId;
  const count = closed ? positions.length : positions.length - 1;
  for (let index = 0; index < count; index++) {
    const line = drawLine(scene, { objectId: target, start: { position: positions[index] }, end: { position: positions[(index + 1) % positions.length] }, detail });
    target = line.objectId;
  }
  return target;
}

function faceNormal(shape, face) {
  return newellNormal(shape.loopPoints(face.loops[0]).map((pointId) => shape.pointPosition(pointId)));
}

function drawCube(scene, offset = [0, 0, 0]) {
  const corners = UNIT_CUBE_CORNERS.map((corner) => corner.map((value, axis) => value + offset[axis]));
  let objectId = null;
  for (const [start, end] of CUBE_SIDES) {
    objectId = drawLine(scene, { objectId, start: { position: corners[start] }, end: { position: corners[end] } }).objectId;
  }
  return scene.shapeOfObject(objectId);
}

describe('new faces around a new line', () => {
  for (const [name, corners] of [['5', PENTAGON], ['6', HEXAGON]]) {
    it(`fills a loop of ${name} lines`, () => {
      const scene = createScene();
      const shape = scene.shapeOfObject(drawPath(scene, corners));
      const faces = shape.faces();
      expect(faces).toHaveLength(1);
      expect(faces[0].loops[0]).toHaveLength(corners.length);
      expect(faceNormal(shape, faces[0])).toEqual([0, 0, 1]);
    });
  }

  it('fills a bent loop of 4 lines as a patch with the given detail', () => {
    const scene = createScene();
    const shape = scene.shapeOfObject(drawPath(scene, BENT_QUAD, { detail: PATCH_DETAIL }));
    expect(shape.faces().map((face) => [face.loops[0].length, face.detail])).toEqual([[4, PATCH_DETAIL]]);
  });

  it('makes two triangles, not a patch, for a bent loop with a diagonal', () => {
    const scene = createScene();
    const objectId = drawPath(scene, [BENT_QUAD[0], BENT_QUAD[2]], { closed: false });
    const shape = scene.shapeOfObject(drawPath(scene, BENT_QUAD, { objectId }));
    expect(shape.faces().map((face) => face.loops[0].length)).toEqual([3, 3]);
  });

  it('does not fill a loop that already has a face', () => {
    const scene = createScene();
    const objectId = drawPath(scene, HEXAGON);
    const shape = scene.shapeOfObject(objectId);
    drawLine(scene, { objectId, start: { position: HEXAGON[0] }, end: { position: HEXAGON[1] } });
    expect(shape.faces()).toHaveLength(1);
  });
});

describe('splitting a face by a line', () => {
  it('splits a face when the line runs inside it, and both pieces keep its fields', () => {
    const scene = createScene();
    const objectId = drawPath(scene, L_SHAPE);
    const shape = scene.shapeOfObject(objectId);
    const [face] = shape.faces();
    shape.updateFace(face.id, { detail: PATCH_DETAIL, extras: { note: 'kept' } });
    const { edgeId } = drawLine(scene, { objectId, start: { position: L_SHAPE[0] }, end: { position: L_SHAPE[3] } });
    const pieces = shape.faces();
    expect(pieces).toHaveLength(2);
    expect(shape.hasFace(face.id)).toBe(false);
    for (const piece of pieces) {
      expect(piece.detail).toBe(PATCH_DETAIL);
      expect(piece.extras).toEqual({ note: 'kept' });
      expect(faceNormal(shape, piece)).toEqual([0, 0, 1]);
    }
    expect(pieces.map((piece) => piece.loops[0].find((entry) => Math.abs(entry) === edgeId)).sort()).toEqual([-edgeId, edgeId]);
  });

  it('does not split a face when the line runs outside it', () => {
    const scene = createScene();
    const objectId = drawPath(scene, L_SHAPE);
    const shape = scene.shapeOfObject(objectId);
    const [face] = shape.faces();
    drawLine(scene, { objectId, start: { position: L_SHAPE[2] }, end: { position: L_SHAPE[4] } });
    expect(shape.face(face.id)).toEqual(face);
    // The line closes the cut-away corner, which becomes a face of its own.
    expect(shape.faces().map((item) => item.loops[0].length)).toEqual([6, 3]);
  });

  it('does not split a face by a line from its outline to its hole', () => {
    const scene = sceneFromFile('faceWithHole.json');
    const shape = scene.shapeOfObject('o2');
    const face = shape.face(HOLE_FACE);
    drawLine(scene, { objectId: 'o2', start: { position: [0, 0, 0] }, end: { position: [0.5, 0.5, 0] } });
    expect(shape.faces()).toEqual([face]);
  });

  it('does not split a face by a line that runs through its hole', () => {
    const scene = sceneFromFile('faceWithHole.json');
    const shape = scene.shapeOfObject('o2');
    const face = shape.face(HOLE_FACE);
    drawLine(scene, { objectId: 'o2', start: { position: [0.5, 0.5, 0] }, end: { position: [1.5, 1.5, 0] } });
    expect(shape.face(HOLE_FACE)).toEqual(face);
  });
});

describe('front and back of new faces', () => {
  it('makes faces that share a line use it in opposite directions', () => {
    const scene = createScene();
    const objectId = drawPath(scene, [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]);
    drawPath(scene, [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]], { objectId, closed: false });
    const shape = scene.shapeOfObject(objectId);
    expect(shape.faces()).toHaveLength(2);
    expect(sharedLineSigns(shape)).toEqual([[-1, 1]]);
  });

  for (const [name, offset] of [['at the origin', [0, 0, 0]], ['away from the origin', FAR_CUBE_OFFSET]]) {
    it(`makes the faces of a closed box point outward, ${name}`, () => {
      const shape = drawCube(createScene(), offset);
      expect(shape.faces()).toHaveLength(6);
      expect(isClosedSurface(shape)).toBe(true);
      expect(enclosedVolume(shape)).toBeCloseTo(1, VOLUME_DIGITS);
      for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
    });
  }
});
