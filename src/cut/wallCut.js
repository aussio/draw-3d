// A cut in one wall that is not a side of a closed solid, such as a wall of an
// open box or a lone flat face. There is no solid to cut, so the cut lines go
// in as lines of the wall (see modeling/wallLines.js), and then the faces
// inside the outline go.
import { distanceToLine } from '../core/paths.js';
import { mix, pointInLoops } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { loopPath } from '../doc/linePath.js';
import { createScene } from '../doc/scene.js';
import { flatMesh } from '../mesh/meshing.js';
import { drawOnWall, linesOnWall } from '../modeling/wallLines.js';

// The cut that takes `areas` out of a surface and leaves the areas in
// `staying` (see cutAreas), or null when the wall cannot split along them.
// `wall` is what drawWallCut takes, and `meshes` are the faces that go, in the
// object's space. It tries the cut on a copy of the object, so the scene stays
// as it is.
export function wallCut(scene, objectId, { surface, areas, staying }) {
  const paths = surface.lines.map(({ parts, ring }) => ({ parts, closed: ring !== null }));
  const lines = linesOnWall(scene.shapeOfObject(objectId), surface, paths, isSideOf(areas));
  if (lines.some((line) => !line)) return null;
  const wall = { faceIds: surface.faceIds, frame: surface.frame, loops: surface.loops, areas, staying, lines };
  const copy = createScene(scene.extract([objectId]));
  const drawn = drawWallCut(copy, objectId, wall);
  if (!drawn) return null;
  const copyShape = copy.shapeOfObject(objectId);
  return { wall, meshes: drawn.faceIds.map((faceId) => flatMesh(copyShape.face(faceId).loops.map((loop) => loopPath(copyShape, loop)))) };
}

// Whether a piece of a cut line is a side of an area that goes. The other
// pieces stay out of the wall.
function isSideOf(areas) {
  const sides = areas.map(({ loop }) => [...loop, loop[0]]);
  return (piece) => {
    const middle = Math.floor(piece.length / 2);
    const spot = mix(piece[middle - 1], piece[middle], 1 / 2);
    return sides.some((side) => distanceToLine(spot, side) < ON_SURFACE_TOLERANCE);
  };
}

// Draws the lines of a wall cut and finds the faces inside its outline. The
// preview and the cut both run this, so they cannot differ. Returns
// { faceIds, edgeIds }, the faces that go and the lines it drew, or null when
// the lines do not split the wall into the areas of the cut.
export function drawWallCut(scene, objectId, { faceIds, frame, loops, areas, staying, lines }) {
  const drawn = drawOnWall(scene, objectId, { faceIds, frame }, lines);
  if (!drawn) return null;
  const shape = scene.shapeOfObject(objectId);
  const going = [];
  const kept = [];
  for (const face of drawn.faces) {
    const { flat, spot } = face;
    // A wall that the lines did not split can also hold a spot that stays.
    if (spot && areas.some(({ loop }) => pointInLoops(spot, [loop])) && !staying.some(({ inside }) => pointInLoops(inside, flat))) going.push(face);
    else if (spot && pointInLoops(spot, loops)) kept.push(face);
    // The lines can also close loops beside the wall, and those fill with
    // faces. A cut adds no faces there.
    else if (face.isNew) shape.removeFace(face.faceId);
  }
  // A cut never takes all of a shape. The lines can also lay a face on top of
  // the wall, or drop a face inside a solid. Neither is this cut.
  if (going.length === shape.faces().length) return null;
  const holds = (faces, spot) => faces.some(({ flat }) => pointInLoops(spot, flat));
  if (!areas.every(({ inside }) => holds(going, inside) && !holds(kept, inside))) return null;
  if (drawn.lostFaceIds.length) return null;
  return { faceIds: going.map(({ faceId }) => faceId), edgeIds: drawn.edgeIds };
}
