// A cut in one wall that is not a side of a closed solid, such as a wall of an
// open box or a lone flat face. There is no solid to cut, so the cut lines go
// in as Draw puts lines in, and then the faces inside the outline go.
import { curves } from '../core/curves.js';
import { distance, mix, pointInLoops, toFlat } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { drawLine } from '../doc/edits.js';
import { isOnPlane } from '../doc/faceFinding.js';
import { entryPath, linePoints, loopPath } from '../doc/linePath.js';
import { createScene } from '../doc/scene.js';
import { edgeIdsOf } from '../doc/shape.js';
import { flatMesh } from '../mesh/meshing.js';
import { distanceToLine, piecesBetween, spotInside } from './areas.js';
import { lineThrough } from './chainLines.js';
import { fromFlat } from './surfaces.js';

// The cut that takes `areas` out of a surface and leaves the areas in
// `staying` (see cutAreas), or null when Draw cannot split the wall along
// them. `wall` is what drawWallCut takes, and `meshes` are the faces that go,
// in the object's space. It tries the cut on a copy of the object, so the
// scene stays as it is.
export function wallCut(scene, objectId, { surface, areas, staying }) {
  const shape = scene.shapeOfObject(objectId);
  const lines = linesToDraw(shape, surface, areas);
  if (lines.some((line) => !line)) return null;
  const wall = { faceIds: surface.faceIds, frame: surface.frame, loops: surface.loops, areas, staying, lines };
  const copy = createScene(scene.extract([objectId]));
  const drawn = drawWallCut(copy, objectId, wall);
  if (!drawn) return null;
  const copyShape = copy.shapeOfObject(objectId);
  return { wall, meshes: drawn.faceIds.map((faceId) => flatMesh(copyShape.face(faceId).loops.map((loop) => loopPath(copyShape, loop)))) };
}

// Draws the lines of a wall cut and finds the faces inside its outline. The
// preview and the cut both run this, so they cannot differ. Returns
// { faceIds, edgeIds }, the faces that go and the lines it drew, or null when
// the lines do not split the wall into the areas of the cut.
export function drawWallCut(scene, objectId, { faceIds: wallFaceIds, frame, loops, areas, staying, lines }) {
  const shape = scene.shapeOfObject(objectId);
  const before = new Map(shape.faces().map((face) => [face.id, face]));
  const firstNewId = shape.nextId;
  const wallIds = new Set(wallFaceIds.flatMap((faceId) => edgeIdsOf(shape.face(faceId))).flatMap((edgeId) => [edgeId, shape.edge(edgeId).a, shape.edge(edgeId).b]));
  const isOfWall = ({ id }) => id >= firstNewId || wallIds.has(id);
  const edgeIds = lines.map(({ a, b, fields }) => drawLine(scene, { objectId, start: lineEnd(shape, isOfWall, a), end: lineEnd(shape, isOfWall, b), ...fields, replaces: false })?.edgeId);
  if (edgeIds.includes(undefined)) return null;

  const wallFaces = new Set(wallFaceIds);
  const going = [];
  const kept = [];
  for (const face of shape.faces()) {
    const isNew = !before.has(face.id);
    if (!isNew && !wallFaces.has(face.id)) continue;
    const paths = face.loops.map((loop) => loopPath(shape, loop));
    const flat = isOnPlane(paths.flat(), frame) ? paths.map((path) => path.map((point) => toFlat(point, frame))) : null;
    const spot = flat && spotInside(flat[0], flat.slice(1));
    // A wall that Draw did not split can also hold a spot that stays.
    if (spot && areas.some(({ loop }) => pointInLoops(spot, [loop])) && !staying.some(({ inside }) => pointInLoops(inside, flat))) going.push({ face, flat });
    else if (spot && pointInLoops(spot, loops)) kept.push({ face, flat });
    // Draw also fills loops that a line closes beside the wall. A cut adds no
    // faces there.
    else if (isNew) shape.removeFace(face.id);
  }
  // A cut never takes all of a shape. Draw can also lay a face on top of the
  // wall, or drop a face inside a solid. Neither is this cut.
  if (going.length === shape.faces().length) return null;
  const holds = (faces, spot) => faces.some(({ flat }) => pointInLoops(spot, flat));
  if (!areas.every(({ inside }) => holds(going, inside) && !holds(kept, inside))) return null;
  if ([...before.keys()].some((faceId) => !shape.hasFace(faceId) && !wallFaces.has(faceId))) return null;
  return { faceIds: going.map(({ face }) => face.id), edgeIds };
}

// The lines to draw for the areas, as { a, b, fields } in the object's space.
// Each cut line splits where it meets another line, because Draw joins lines
// only at their ends. The pieces that are no side of an area stay out. An
// entry is null when no line can follow a piece.
function linesToDraw(shape, surface, areas) {
  const { frame } = surface;
  const wallEdges = [...new Set(surface.faceIds.flatMap((faceId) => edgeIdsOf(shape.face(faceId))))];
  const wallPaths = wallEdges.map((edgeId) => entryPath(shape, edgeId).map((point) => toFlat(point, frame)));
  const sides = areas.map(({ loop }) => [...loop, loop[0]]);
  const isSide = (piece) => {
    const middle = Math.floor(piece.length / 2);
    const spot = mix(piece[middle - 1], piece[middle], 1 / 2);
    return sides.some((side) => distanceToLine(spot, side) < ON_SURFACE_TOLERANCE);
  };
  // Closed lines go in last. After a circle makes a hole, Draw cannot split the
  // wall along a line from the edge to that hole.
  const inOrder = [false, true].flatMap((isRing) => surface.lines.filter((line) => Boolean(line.ring) === isRing));
  return inOrder.flatMap((line) => {
    const others = surface.lines.filter((other) => other !== line).flatMap((other) => other.parts);
    return piecesBetween(line.parts, [...wallPaths, ...others])
      .filter(isSide)
      .map((piece) => {
        const positions = piece.map((point) => fromFlat(point, frame));
        const found = lineThrough(positions, frame.normal);
        return found && { a: positions[0], b: positions[positions.length - 1], fields: found.fields };
      });
  });
}

// Where a line ends, for drawLine: the point of the wall it is on, or the spot
// on the line of the wall it is on, or else the position. Cut takes a spot
// that is a little off a line as on it, and Draw needs it closer. A curved
// line shows as straight pieces, so the spot on its curve can be farther off.
function lineEnd(shape, isOfWall, position) {
  const near = nearest(shape.points().filter(isOfWall), (point) => distance(point.position, position));
  if (near) return { pointId: near.id };
  const edge = nearest(shape.edges().filter(isOfWall), (item) => distanceToLine(position, linePoints(shape, item)));
  if (!edge) return { position };
  const table = curves[edge.curve.type];
  const [a, b] = [edge.a, edge.b].map(shape.pointPosition);
  return { position: table.pointAt(edge.curve, a, b, table.closestT(edge.curve, a, b, position)) };
}

// The item nearest to a spot, or null when none is on it.
function nearest(items, distanceOf) {
  let best = { item: null, gap: ON_SURFACE_TOLERANCE };
  for (const item of items) {
    const gap = distanceOf(item);
    if (gap < best.gap) best = { item, gap };
  }
  return best.item;
}
