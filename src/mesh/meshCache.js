// The sampled lines and the face triangles of each shape, kept while the
// shape's version stays the same, so the view, picking and Cut share one
// meshing of each change.
import { Box3, Vector3 } from 'three';
import { ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { meshShape, sampleLines } from './meshing.js';

const BOX_CORNERS = 8;

// A cache that asks `shapeVersion(shapeId)` whether a shape has changed. The
// document's `shapeVersion` fits; it comes in as a need, so this layer does
// not import app/.
export function createMeshCache({ shapeVersion }) {
  // Shape id to { version, lines, lineHulls, meshes, faceBoxes }.
  const entries = new Map();

  // The same maps come back until the shape's version changes, so callers
  // only read them.
  function entryFor(shape) {
    const version = shapeVersion(shape.id);
    const known = entries.get(shape.id);
    if (known && known.version === version) return known;
    const lines = sampleLines(shape);
    const meshes = meshShape(shape, lines);
    const lineHulls = new Map([...lines].map(([edgeId, samples]) => [edgeId, hullOf(samples)]));
    const faceBoxes = new Map([...meshes].map(([faceId, mesh]) => [faceId, boxAround(mesh)]));
    const entry = { version, lines, lineHulls, meshes, faceBoxes };
    entries.set(shape.id, entry);
    return entry;
  }

  // The sampled points of every line of the shape, keyed by line id (see
  // sampleLines in meshing.js).
  function shapeLines(shape) {
    return entryFor(shape).lines;
  }

  // A few points around each sampled line, keyed by line id. The line stays
  // between them, so it is only near a spot on screen if they are around it.
  function shapeLineHulls(shape) {
    return entryFor(shape).lineHulls;
  }

  // Every face of the shape as { positions, indices }, keyed by face id (see
  // meshFace in meshing.js).
  function shapeMeshes(shape) {
    return entryFor(shape).meshes;
  }

  // A Box3 in shape space around each face's mesh, keyed by face id. A ray
  // that misses the box misses the face.
  function shapeFaceBoxes(shape) {
    return entryFor(shape).faceBoxes;
  }

  // Forgets every shape whose id is not in `shapeIds`, such as shapes that an
  // erase, an undo or Open removed.
  function dropMissing(shapeIds) {
    const live = new Set(shapeIds);
    for (const shapeId of [...entries.keys()]) {
      if (!live.has(shapeId)) entries.delete(shapeId);
    }
  }

  return { shapeLines, shapeLineHulls, shapeMeshes, shapeFaceBoxes, dropMissing };
}

// The corners of the box around the samples, or the samples when they are
// fewer.
function hullOf(samples) {
  if (samples.length <= BOX_CORNERS) return samples;
  const { min, max } = new Box3().setFromPoints(samples.map((sample) => new Vector3(...sample)));
  return [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => [x, y, z])));
}

// The box of a flat face has no thickness, so without the margin a rounding
// error could make a ray miss it.
function boxAround({ positions }) {
  return new Box3().setFromArray(positions).expandByScalar(ON_SURFACE_TOLERANCE);
}
