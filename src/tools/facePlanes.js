// The plane of a face in world space, for the tools that work on a face:
// Cut on the face under the pen, and Draw and Cut on the chosen face. A bent
// face gives its best-fit plane, and `reach` says how far the face's own
// lines stray from it, so its points and lines still count as on it.
import { Vector3 } from 'three';
import { ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { facePlane } from '../modeling/faceFinding.js';
import { loopPath } from '../doc/linePath.js';

// The face's plane as { origin, normal, reach } in world space, with a unit
// normal and the reach in meters, or null when the face has no area.
export function worldFacePlane(scene, objectId, faceId) {
  const shape = scene.shapeOfObject(objectId);
  const plane = facePlane(shape, faceId);
  if (!plane) return null;
  const space = scene.space(objectId);
  const origin = space.toWorld(plane.origin);
  const normal = new Vector3(...space.directionToWorld(plane.normal)).normalize();
  const originVector = new Vector3(...origin);
  const points = shape.face(faceId).loops.flatMap((loop) => loopPath(shape, loop));
  const bend = Math.max(0, ...points.map((point) => Math.abs(new Vector3(...space.toWorld(point)).sub(originVector).dot(normal))));
  return { origin, normal: normal.toArray(), reach: Math.max(ON_SURFACE_TOLERANCE, bend) };
}

// The plane of the session's chosen face, or null when no face is chosen.
export function chosenFacePlane(scene, session) {
  const chosen = session.chosenFace;
  return chosen ? worldFacePlane(scene, chosen.objectId, chosen.faceId) : null;
}
