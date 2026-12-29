// The mesh cache: it reuses a shape's meshes while the shape version stays
// the same, builds them again after it rises, and forgets removed shapes.
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createShape } from '../../src/doc/shape.js';
import { createMeshCache } from '../../src/mesh/meshCache.js';
import { readShapeFile } from '../doc/shapeChecks.js';

// Box ids from test/shapes/buildShapes.js: point 7 is the corner at (1, 1, 1)
// and face 13 is the front.
const BOX_CORNER = 7;
const BOX_FRONT = 13;
const MOVED_CORNER = [2, 2, 2];

// The cache with a version table that the test raises by hand, as the
// document does after each change.
function cacheWithVersions() {
  const versions = new Map();
  const cache = createMeshCache({ shapeVersion: (shapeId) => versions.get(shapeId) ?? 0 });
  const raise = (shapeId) => versions.set(shapeId, (versions.get(shapeId) ?? 0) + 1);
  return { cache, raise };
}

function boxShape() {
  return createShape(readShapeFile('box.json').model.shapes[0]);
}

describe('mesh cache', () => {
  it('gives every face of the shape', () => {
    const { cache } = cacheWithVersions();
    const shape = boxShape();
    expect([...cache.shapeMeshes(shape).keys()]).toEqual(shape.faces().map((face) => face.id));
  });

  it('reuses the meshes while the version stays the same', () => {
    const { cache } = cacheWithVersions();
    const shape = boxShape();
    const first = cache.shapeMeshes(shape);
    shape.movePoint(BOX_CORNER, MOVED_CORNER);
    expect(cache.shapeMeshes(shape)).toBe(first);
  });

  it('builds them again after the version rises', () => {
    const { cache, raise } = cacheWithVersions();
    const shape = boxShape();
    const first = cache.shapeMeshes(shape);
    shape.movePoint(BOX_CORNER, MOVED_CORNER);
    raise(shape.id);
    const second = cache.shapeMeshes(shape);
    expect(second).not.toBe(first);
    expect(second.get(BOX_FRONT).positions).toContain(MOVED_CORNER[0]);
    expect(cache.shapeMeshes(shape)).toBe(second);
    expect([...cache.shapeLines(shape).values()].flat()).toContainEqual(MOVED_CORNER);
    expect(cache.shapeFaceBoxes(shape).get(BOX_FRONT).containsPoint(new Vector3(...MOVED_CORNER))).toBe(true);
  });

  it('forgets shapes that no longer exist', () => {
    const { cache } = cacheWithVersions();
    const shape = boxShape();
    const first = cache.shapeMeshes(shape);
    cache.dropMissing([shape.id]);
    expect(cache.shapeMeshes(shape)).toBe(first);
    cache.dropMissing([]);
    expect(cache.shapeMeshes(shape)).not.toBe(first);
  });
});
