// The face triangles of each shape, kept while the shape's version stays the
// same, so the view, picking and Cut share one meshing of each change.
import { meshShape } from './meshing.js';

// A cache that asks `shapeVersion(shapeId)` whether a shape has changed. The
// document's `shapeVersion` fits; it comes in as a need, so this layer does
// not import app/.
export function createMeshCache({ shapeVersion }) {
  // Shape id to { version, meshes }.
  const entries = new Map();

  // Every face of the shape as { positions, indices }, keyed by face id (see
  // meshFace in meshing.js). The same map comes back until the shape's
  // version changes, so callers only read it.
  function shapeMeshes(shape) {
    const version = shapeVersion(shape.id);
    const entry = entries.get(shape.id);
    if (entry && entry.version === version) return entry.meshes;
    const meshes = meshShape(shape);
    entries.set(shape.id, { version, meshes });
    return meshes;
  }

  // Forgets every shape whose id is not in `shapeIds`, such as shapes that an
  // erase, an undo or Open removed.
  function dropMissing(shapeIds) {
    const live = new Set(shapeIds);
    for (const shapeId of [...entries.keys()]) {
      if (!live.has(shapeId)) entries.delete(shapeId);
    }
  }

  return { shapeMeshes, dropMissing };
}
