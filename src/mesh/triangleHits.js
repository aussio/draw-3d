// Where a ray meets the triangles of a mesh.
import { Vector3 } from 'three';

const TRIANGLE_CORNERS = 3;

// Every spot where the ray meets one of the mesh's triangles, from either side.
export function triangleHits(ray, { positions, indices }) {
  const corner = (index) => new Vector3(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
  const hits = [];
  for (let index = 0; index < indices.length; index += TRIANGLE_CORNERS) {
    const hit = ray.intersectTriangle(corner(indices[index]), corner(indices[index + 1]), corner(indices[index + 2]), false, new Vector3());
    if (hit) hits.push(hit);
  }
  return hits;
}
