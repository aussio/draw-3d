// Where a face lies: its plane, and how far its lines bend away from it.
import { distance, heightAbove, isOnPlane, planeFrame, planeThrough, signedArea, toFlat } from '../core/planar.js';
import { loopPath } from '../doc/linePath.js';

// The plane of a face's outline: its average facing direction through the
// middle of its points. Null when the outline has no area.
export function facePlane(shape, faceId) {
  return planeThrough(loopPath(shape, shape.face(faceId).loops[0]));
}

// How much a face bends, or null for a face with no area:
//   plane   its average plane
//   points  the points of its lines
//   bend    how far those stray from the plane at the most, or 0 when they
//           are all on it
//   share   the bend as a share of the face's width
export function faceBend(shape, faceId) {
  const plane = facePlane(shape, faceId);
  if (!plane) return null;
  const paths = shape.face(faceId).loops.map((loop) => loopPath(shape, loop));
  const points = paths.flat();
  if (isOnPlane(points, plane)) return { plane, points, bend: 0, share: 0 };
  const bend = Math.max(...points.map((point) => Math.abs(heightAbove(point, plane))));
  return { plane, points, bend, share: bend / widthOf(paths[0], plane) };
}

// Whether a face is flat enough to pull out or to turn as a whole. The small
// bend that lets a side take an outline is too much here.
export function isFlatFace(shape, faceId) {
  return faceBend(shape, faceId)?.bend === 0;
}

// A face's area over its longest reach, which is about its short side.
function widthOf(path, plane) {
  const frame = planeFrame(plane.normal, plane.origin);
  const longest = Math.max(...path.map((point) => Math.max(...path.map((other) => distance(point, other)))));
  return Math.abs(signedArea(path.map((point) => toFlat(point, frame)))) / longest;
}
