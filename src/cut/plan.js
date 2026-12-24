// Finds the cut that the cut lines make on one piece of a shape: which part
// of the solid goes, and what stays. The solid math runs in Manifold.
//
// The rule, as in the old app: a closed outline of cut lines on one face
// cuts straight through the piece along that face's normal. Cut lines on
// other faces then trim that cut. A line that runs in the cut's direction
// from the first face sets how deep the cut goes. Any other line is a knife:
// a flat plane through the line, going straight into the piece, and the part
// on the side of the first face stays.
import { Box3, Vector3 } from 'three';
import { closestOnSegment, planeFrame, pointInLoops, signedArea, toFlat } from '../core/planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE, PARALLEL_SINE, POINT_JOIN_DISTANCE } from '../core/tolerances.js';
import { facePlane, loopPath } from '../doc/faceFinding.js';
import { SOLID_OK, asWalls, pieceSolid, solidData } from './apply.js';

const NOT_CLOSED = 'Cut needs a closed shape: every side needs a face.';

// Faces whose normals agree this closely face the same way, such as the
// front and back of a wall.
const SAME_DIRECTION_COSINE = 0.999;
// The cutter reaches this many times the piece's size past it on each side,
// plus a margin in meters, so it always passes all the way through.
const CUTTER_REACH_FACTOR = 2;
const CUTTER_MARGIN = 1;
// Where the outline runs along the face's own edge, the cutter reaches past
// that edge by this many times the most any face of the piece bends. A bent
// face and the cutter's wall then never run side by side, which would leave
// thin slivers of solid.
const BEND_GROWTH_FACTOR = 2;
// Removed pieces smaller than this, in cubic meters, are no cut.
const MIN_REMOVED_VOLUME = 1e-9;
// A cut that would remove all but this share of the piece is no cut.
const WHOLE_PIECE_SHARE = 1 - 1e-6;
// Flat areas smaller than this, in square meters, are not areas.
const MIN_AREA = 1e-9;
// A step inside an area from its longest side: this share of that side, but
// never more than this many surface tolerances.
const INSIDE_STEP_SHARE = 0.01;
const INSIDE_STEP_TOLERANCES = 2;

// The cut for one piece, or null when its cut lines make no cut. Returns
// { plan } or { problem }.
//   manifold  the loaded Manifold library
//   scene     the doc/ scene
//   objectId  the object that places the shape
//   piece     { pointIds, edgeIds, faceIds } from shape.connectedPieces()
//   cutLines  [{ index, a, b, curve }] in world space, oldest first
export function planCut({ manifold, scene, objectId, piece: wholePiece, cutLines }) {
  if (!wholePiece.faceIds.length || !cutLines.length) return null;
  const shape = scene.shapeOfObject(objectId);
  const piece = closedPart(shape, wholePiece);
  if (!piece) return { problem: NOT_CLOSED };
  const space = scene.space(objectId);
  const scale = scene.object(objectId).transform.scale[0];
  const objectCutLines = cutLines.map((cutLine) => toObjectSpace(cutLine, space, scale));
  const faces = piece.faceIds.map((faceId) => flatFace(shape, faceId)).filter(Boolean);
  placeCutLines(faces, objectCutLines);
  const outline = cutOutline(faces, bendGrowth(faces));
  if (!outline) return null;
  const knives = knifePlanes(faces, outline);
  const solids = cutSolids(manifold, shape, piece, outline, knives);
  if (!solids || solids.problem) return solids;
  const usedIndexes = [...new Set(faces.flatMap((face) => face.cutParts.map((part) => part.cutLine.index)))].sort((first, second) => first - second);
  return {
    plan: Object.freeze({
      objectId,
      shapeId: shape.id,
      pointIds: [...piece.pointIds],
      edgeIds: [...piece.edgeIds],
      faceIds: [...piece.faceIds],
      cutLineIndexes: usedIndexes,
      cutLines: objectCutLines.filter((cutLine) => usedIndexes.includes(cutLine.index)),
      outlineFaceIds: outline.faces.map((face) => face.faceId),
      direction: outline.frame.normal,
      result: solids.result,
      removed: solids.removed,
      removedTriangles: worldTriangles(solids.removed, space),
      removedVolume: solids.removedVolume,
    }),
  };
}

// The part of the piece that makes a closed surface, as a piece, or null
// when no part does. A face with a side that no other face of the piece
// shares cannot be part of a closed surface. Such a stray face stays out of
// the cut, and so does each face that is left with a lone side once it is
// out. The cut leaves stray faces as they are. Lines and points that only
// stray faces use stay out too.
function closedPart(shape, piece) {
  const kept = new Set(piece.faceIds);
  const faceEdges = (faceId) => new Set(shape.face(faceId).loops.flat().map(Math.abs));
  const keptFacesOn = (edgeId) => shape.facesUsingEdge(edgeId).filter((faceId) => kept.has(faceId)).length;
  let removedOne = true;
  while (removedOne) {
    removedOne = false;
    for (const faceId of kept) {
      if (![...faceEdges(faceId)].some((edgeId) => keptFacesOn(edgeId) < 2)) continue;
      kept.delete(faceId);
      removedOne = true;
    }
  }
  const faceIds = piece.faceIds.filter((faceId) => kept.has(faceId));
  if (!faceIds.length || !isClosed(shape, faceIds)) return null;
  if (faceIds.length === piece.faceIds.length) return piece;
  const pieceFaces = new Set(piece.faceIds);
  const onlyStray = (edgeId) => {
    const users = shape.facesUsingEdge(edgeId).filter((faceId) => pieceFaces.has(faceId));
    return users.length > 0 && users.every((faceId) => !kept.has(faceId));
  };
  const edgeIds = piece.edgeIds.filter((edgeId) => !onlyStray(edgeId));
  const keptEdges = new Set(edgeIds);
  const pointIds = piece.pointIds.filter((pointId) => {
    const edges = shape.edgesAt(pointId);
    return !edges.length || edges.some((edgeId) => keptEdges.has(edgeId));
  });
  return { pointIds, edgeIds, faceIds };
}

// Every line that one of the faces uses has exactly two of them on it.
function isClosed(shape, faceIds) {
  const faceSet = new Set(faceIds);
  const usedEdges = new Set(faceIds.flatMap((faceId) => shape.face(faceId).loops.flat().map(Math.abs)));
  return [...usedEdges].every((edgeId) => shape.facesUsingEdge(edgeId).filter((faceId) => faceSet.has(faceId)).length === 2);
}

// A path's directions turn into the object. Open path points are fractions
// of the line's length, which stay; a closed path's meters shrink by the
// object's scale, which is the same on every axis.
function toObjectSpace({ index, a, b, curve = { type: 'line' } }, space, scale) {
  return { index, a: space.toObject(a), b: space.toObject(b), curve: curveToObject(curve, space, scale) };
}

function curveToObject(curve, space, scale) {
  if (curve.type !== 'path') return curve;
  const turned = { ...curve, n: space.directionToObject(curve.n) };
  if (curve.u === undefined) return turned;
  return { ...turned, u: space.directionToObject(curve.u), points: curve.points.map((point) => point.map((value) => value / scale)) };
}

// --- faces and the cut lines on them --------------------------------------------

// A face laid flat on its plane: its loops as flat point lists, and how
// far its own points stray from the plane, so a cut line on a bent face
// still counts.
function flatFace(shape, faceId) {
  const plane = facePlane(shape, faceId);
  if (!plane) return null;
  const frame = planeFrame(plane.normal, plane.origin);
  const paths = shape.face(faceId).loops.map((loop) => loopPath(shape, loop));
  const bend = Math.max(...paths.flat().map((point) => Math.abs(heightAbove(point, frame))));
  return { faceId, frame, loops: paths.map((path) => path.map((point) => toFlat(point, frame))), bend, reach: Math.max(ON_SURFACE_TOLERANCE, bend), cutParts: [] };
}

// How far past the face's edge the cutter reaches, or 0 when every face is
// flat enough that the cutter's walls and the faces meet exactly.
function bendGrowth(faces) {
  const growth = BEND_GROWTH_FACTOR * Math.max(0, ...faces.map((face) => face.bend));
  return growth < POINT_JOIN_DISTANCE ? 0 : growth;
}

// Adds to each face the parts of the cut lines that lie on it. Only the part
// inside the face counts, so a cut line that runs past an edge still works.
// A cut line counts by its straight line; new lines along it take its curve.
function placeCutLines(faces, cutLines) {
  for (const cutLine of cutLines) {
    for (const face of faces) {
      if ([cutLine.a, cutLine.b].some((point) => Math.abs(heightAbove(point, face.frame)) > face.reach)) continue;
      const a = toFlat(cutLine.a, face.frame);
      const b = toFlat(cutLine.b, face.frame);
      for (const [startT, endT] of insideParts(a, b, face.loops)) {
        const start = mix(cutLine.a, cutLine.b, startT);
        const end = mix(cutLine.a, cutLine.b, endT);
        face.cutParts.push({ cutLine, start, end, a: toFlat(start, face.frame), b: toFlat(end, face.frame) });
      }
    }
  }
}

// The outline to cut straight through, on the plane of the face with the
// oldest cut line that closes an area. Areas on faces that face the same
// way join it. Returns { frame, loops, cutterLoops, faces, growth } or null.
// `cutterLoops` are the loops with their sides on the face's own edge moved
// `growth` outward.
function cutOutline(faces, growth) {
  const withArea = faces
    .filter((face) => face.cutParts.length)
    .map((face) => ({ face, areas: closedAreas(face.loops, face.cutParts), oldest: Math.min(...face.cutParts.map((part) => part.cutLine.index)) }))
    .filter((entry) => entry.areas.length)
    .sort((first, second) => first.oldest - second.oldest);
  if (!withArea.length) return null;
  const frame = withArea[0].face.frame;
  const normal = new Vector3(...frame.normal);
  const bases = withArea.filter((entry) => Math.abs(new Vector3(...entry.face.frame.normal).dot(normal)) > SAME_DIRECTION_COSINE);
  // A face that faces the other way turns its loops over on the outline's
  // plane, so each loop turns counterclockwise again there.
  const toOutline = (face, loop) => {
    const placed = loop.map((point) => toFlat(fromFlat(point, face.frame), frame));
    return signedArea(placed) < 0 ? placed.reverse() : placed;
  };
  const loops = [];
  const cutterLoops = [];
  for (const { face, areas } of bases) {
    for (const area of areas) {
      const loop = signedArea(area) < 0 ? [...area].reverse() : area;
      loops.push(toOutline(face, loop));
      cutterLoops.push(toOutline(face, grownLoop(loop, face, growth)));
    }
  }
  return { frame, loops, cutterLoops, faces: bases.map((entry) => entry.face), growth };
}

// A counterclockwise area loop with each side that runs along the face's
// edge, and not along a cut line, moved `growth` outward. Each corner moves
// to where its two sides meet after the move, so sides on cut lines stay on
// their lines.
function grownLoop(loop, face, growth) {
  if (!growth) return loop;
  const sides = loop.map((start, index) => {
    const end = loop[(index + 1) % loop.length];
    const length = flatDistance(start, end);
    if (length < NEAR_ZERO) return null;
    const along = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
    const shift = isEdgeSide(start, end, face) ? growth : 0;
    const outward = [along[1] * shift, -along[0] * shift];
    return { point: [start[0] + outward[0], start[1] + outward[1]], along };
  });
  return loop.map((corner, index) => {
    const before = sides[(index - 1 + loop.length) % loop.length];
    const after = sides[index];
    if (!before || !after) return corner;
    return lineMeeting(before, after) ?? after.point;
  });
}

function isEdgeSide(start, end, face) {
  const middle = flatMix(start, end, 1 / 2);
  const onEdge = face.loops.some((faceLoop) => nearLoop(middle, faceLoop, ON_SURFACE_TOLERANCE));
  const onCutLine = face.cutParts.some((part) => flatSegmentDistance(middle, part.a, part.b) < ON_SURFACE_TOLERANCE);
  return onEdge && !onCutLine;
}

// Where two lines, each a point and a unit direction, meet, or null when
// they run side by side.
function lineMeeting(first, second) {
  const denominator = first.along[0] * second.along[1] - first.along[1] * second.along[0];
  if (Math.abs(denominator) < PARALLEL_SINE) return null;
  const offset = [second.point[0] - first.point[0], second.point[1] - first.point[1]];
  const t = (offset[0] * second.along[1] - offset[1] * second.along[0]) / denominator;
  return [first.point[0] + first.along[0] * t, first.point[1] + first.along[1] * t];
}

// Knife planes from the cut lines on the other faces, as [normal, offset]:
// the cutter keeps the side where normal · x >= offset.
function knifePlanes(faces, outline) {
  const normal = new Vector3(...outline.frame.normal);
  const center = fromFlat(averageOf(outline.loops.flat()), outline.frame);
  const onOutline = (point) => {
    const flat = toFlat(point, outline.frame);
    return pointInLoops(flat, outline.loops) || outline.loops.some((loop) => nearLoop(flat, loop, ON_SURFACE_TOLERANCE + outline.growth));
  };
  const onBase = (point) => outline.faces.some((face) => Math.abs(heightAbove(point, face.frame)) <= face.reach);
  const knives = [];
  for (const face of faces) {
    if (Math.abs(new Vector3(...face.frame.normal).dot(normal)) > SAME_DIRECTION_COSINE) continue;
    for (const { start, end } of face.cutParts) {
      if (!onOutline(mix(start, end, 1 / 2))) continue;
      const knife = knifeFor(face, start, end, { normal, center, onBase });
      if (knife) knives.push(knife);
    }
  }
  return knives;
}

function knifeFor(face, start, end, { normal, center, onBase }) {
  const startVector = new Vector3(...start);
  const endVector = new Vector3(...end);
  const along = endVector.clone().sub(startVector).normalize();
  if (Math.abs(along.dot(normal)) > SAME_DIRECTION_COSINE && (onBase(start) || onBase(end))) {
    // How deep: a plane across the cut at the far end of the line.
    const [near, far] = onBase(start) ? [startVector, endVector] : [endVector, startVector];
    const depthNormal = near.clone().sub(far).normalize();
    return [depthNormal.toArray(), depthNormal.dot(far)];
  }
  const knifeNormal = new Vector3().crossVectors(along, new Vector3(...face.frame.normal));
  if (knifeNormal.length() < NEAR_ZERO) return null;
  knifeNormal.normalize();
  const side = knifeNormal.dot(new Vector3(...center)) - knifeNormal.dot(startVector);
  if (Math.abs(side) < ON_SURFACE_TOLERANCE) return null;
  if (side < 0) knifeNormal.negate();
  return [knifeNormal.toArray(), knifeNormal.dot(startVector)];
}

// --- the solids -----------------------------------------------------------------

// The piece minus the cutter, and the part the cutter takes, as plain data.
// Every Manifold object made here is deleted before it returns.
function cutSolids(manifold, shape, piece, outline, knives) {
  const made = [];
  const keep = (solid) => {
    made.push(solid);
    return solid;
  };
  try {
    const solid = pieceSolid(manifold, shape, piece.faceIds);
    if (!solid) return { problem: NOT_CLOSED };
    keep(solid);
    const pieceVolume = Math.abs(solid.volume());
    if (pieceVolume < MIN_REMOVED_VOLUME) return { problem: NOT_CLOSED };
    let cutter = keep(asWalls(manifold, keep(throughCutter(manifold, outline, pieceReach(shape, piece)))));
    if (cutter.status() !== SOLID_OK) return null;
    let removed = keep(solid.intersect(cutter));
    for (const [normal, offset] of knives) {
      const trimmed = keep(cutter.trimByPlane(normal, offset));
      const trimmedRemoved = keep(solid.intersect(trimmed));
      if (trimmedRemoved.isEmpty() || Math.abs(trimmedRemoved.volume()) < MIN_REMOVED_VOLUME) continue;
      cutter = trimmed;
      removed = trimmedRemoved;
    }
    const removedVolume = Math.abs(removed.volume());
    if (removed.isEmpty() || removedVolume < MIN_REMOVED_VOLUME || removedVolume > pieceVolume * WHOLE_PIECE_SHARE) return null;
    return { result: solidData(keep(solid.subtract(cutter))), removed: solidData(removed), removedVolume };
  } finally {
    for (const solid of made) solid.delete();
  }
}

// The outline pushed out along its normal, far enough past the piece on
// both sides to pass all the way through.
function throughCutter(manifold, outline, reach) {
  const length = reach * CUTTER_REACH_FACTOR + CUTTER_MARGIN;
  const section = new manifold.CrossSection(outline.cutterLoops);
  try {
    const extruded = manifold.Manifold.extrude(section, 2 * length);
    const { u, v, normal, origin } = outline.frame;
    const start = new Vector3(...origin).addScaledVector(new Vector3(...normal), -length);
    const placed = extruded.transform([...u, 0, ...v, 0, ...normal, 0, ...start.toArray(), 1]);
    extruded.delete();
    return placed;
  } finally {
    section.delete();
  }
}

function pieceReach(shape, piece) {
  const box = new Box3();
  for (const pointId of piece.pointIds) box.expandByPoint(new Vector3(...shape.pointPosition(pointId)));
  return box.getSize(new Vector3()).length();
}

// The removed piece's triangles in world space, three points each, for the
// preview and for tapping it.
function worldTriangles(data, space) {
  const triangles = [];
  for (const index of data.triangles) triangles.push(...space.toWorld(data.positions.slice(index * 3, index * 3 + 3)));
  return triangles;
}

// --- flat areas -----------------------------------------------------------------

// The areas of a flat face that its cut lines close off: every area except
// the biggest one. The face outline and the cut lines form a flat drawing:
// every line splits where it crosses another, then each enclosed area is
// walked. Returns flat loops.
function closedAreas(loops, cutParts) {
  const lines = [...loops.flatMap((loop) => loop.map((point, index) => [point, loop[(index + 1) % loop.length]])), ...cutParts.map((part) => [part.a, part.b])];
  const drawing = splitDrawing(lines);
  const areas = walkAreas(drawing).filter(({ loop, area }) => area > MIN_AREA && pointInLoops(pointInside(loop), loops));
  if (areas.length < 2) return [];
  const biggest = areas.reduce((best, area) => (area.area > best.area ? area : best));
  return areas.filter((area) => area !== biggest).map((area) => area.loop);
}

// The drawing's points, joined when close, and for each point its
// neighbors sorted by angle.
function splitDrawing(lines) {
  const points = [];
  const pointId = (point) => {
    const found = points.findIndex((other) => flatDistance(other, point) < ON_SURFACE_TOLERANCE);
    if (found >= 0) return found;
    points.push(point);
    return points.length - 1;
  };
  const pieces = new Set();
  lines.forEach(([a, b], index) => {
    const ts = [0, 1, ...lines.flatMap((other, otherIndex) => (otherIndex === index ? [] : crossings(a, b, other[0], other[1])))].sort((first, second) => first - second);
    let previous = pointId(a);
    for (const t of ts) {
      const id = pointId(flatMix(a, b, t));
      if (id !== previous) pieces.add(previous < id ? `${previous},${id}` : `${id},${previous}`);
      previous = id;
    }
  });
  const neighbors = new Map();
  for (const piece of pieces) {
    const [first, second] = piece.split(',').map(Number);
    neighbors.set(first, [...(neighbors.get(first) ?? []), second]);
    neighbors.set(second, [...(neighbors.get(second) ?? []), first]);
  }
  const angle = (from, to) => Math.atan2(points[to][1] - points[from][1], points[to][0] - points[from][0]);
  for (const [point, list] of neighbors) list.sort((first, second) => angle(point, first) - angle(point, second));
  return { points, neighbors };
}

// Each area walked with its inside on the left, with its signed area. The
// outside of a group of lines walks clockwise and has a negative area.
function walkAreas({ points, neighbors }) {
  const walked = new Set();
  const areas = [];
  for (const [start, list] of neighbors) {
    for (const first of list) {
      if (walked.has(`${start}>${first}`)) continue;
      const loop = [];
      let [from, to] = [start, first];
      while (!walked.has(`${from}>${to}`)) {
        walked.add(`${from}>${to}`);
        loop.push(points[from]);
        const around = neighbors.get(to);
        const next = around[(around.indexOf(from) - 1 + around.length) % around.length];
        [from, to] = [to, next];
      }
      areas.push({ loop, area: signedArea(loop) });
    }
  }
  return areas;
}

// Where segment a-b meets segment c-d, as shares along a-b from 0 to 1. The
// ends of c-d that touch a-b count too, which covers lines that overlap.
function crossings(a, b, c, d) {
  const along = [b[0] - a[0], b[1] - a[1]];
  const other = [d[0] - c[0], d[1] - c[1]];
  const length = Math.hypot(...along);
  if (length < NEAR_ZERO) return [];
  const found = [];
  const denominator = along[0] * other[1] - along[1] * other[0];
  if (Math.abs(denominator) > NEAR_ZERO) {
    const t = ((c[0] - a[0]) * other[1] - (c[1] - a[1]) * other[0]) / denominator;
    const otherT = ((c[0] - a[0]) * along[1] - (c[1] - a[1]) * along[0]) / denominator;
    const otherLength = Math.hypot(...other);
    const inRange = (value, size) => value > -ON_SURFACE_TOLERANCE / size && value < 1 + ON_SURFACE_TOLERANCE / size;
    if (inRange(t, length) && inRange(otherT, otherLength)) found.push(Math.min(1, Math.max(0, t)));
  }
  for (const end of [c, d]) {
    const t = ((end[0] - a[0]) * along[0] + (end[1] - a[1]) * along[1]) / (length * length);
    const off = Math.abs((end[0] - a[0]) * along[1] - (end[1] - a[1]) * along[0]) / length;
    if (t > 0 && t < 1 && off < ON_SURFACE_TOLERANCE) found.push(t);
  }
  return found;
}

// The parts of segment a-b inside the face, as [startT, endT] shares along
// it. Parts shorter than the surface tolerance are dropped.
function insideParts(a, b, loops) {
  const length = flatDistance(a, b);
  if (length < ON_SURFACE_TOLERANCE) return [];
  const sides = loops.flatMap((loop) => loop.map((point, index) => [point, loop[(index + 1) % loop.length]]));
  const ts = [0, 1, ...sides.flatMap(([c, d]) => crossings(a, b, c, d))].sort((first, second) => first - second);
  const parts = [];
  for (let index = 0; index + 1 < ts.length; index++) {
    const [startT, endT] = [ts[index], ts[index + 1]];
    if ((endT - startT) * length < ON_SURFACE_TOLERANCE || !pointInLoops(flatMix(a, b, (startT + endT) / 2), loops)) continue;
    const last = parts[parts.length - 1];
    if (last && (startT - last[1]) * length < ON_SURFACE_TOLERANCE) last[1] = endT;
    else parts.push([startT, endT]);
  }
  return parts;
}

// A spot just inside an area, to the left of its longest side.
function pointInside(loop) {
  const sides = loop.map((point, index) => [point, loop[(index + 1) % loop.length]]);
  const [a, b] = sides.reduce((best, side) => (flatDistance(...side) > flatDistance(...best) ? side : best));
  const length = flatDistance(a, b);
  const step = Math.min(ON_SURFACE_TOLERANCE * INSIDE_STEP_TOLERANCES, length * INSIDE_STEP_SHARE) / length;
  return [(a[0] + b[0]) / 2 - (b[1] - a[1]) * step, (a[1] + b[1]) / 2 + (b[0] - a[0]) * step];
}

function nearLoop(point, loop, tolerance) {
  return loop.some((start, index) => flatSegmentDistance(point, start, loop[(index + 1) % loop.length]) < tolerance);
}

function flatSegmentDistance(point, start, end) {
  return closestOnSegment([...point, 0], [...start, 0], [...end, 0]).distance;
}

// --- small helpers --------------------------------------------------------------

function heightAbove(point, frame) {
  return new Vector3(...point).sub(new Vector3(...frame.origin)).dot(new Vector3(...frame.normal));
}

function fromFlat([x, y], frame) {
  return new Vector3(...frame.origin).addScaledVector(new Vector3(...frame.u), x).addScaledVector(new Vector3(...frame.v), y).toArray();
}

function mix(a, b, t) {
  return a.map((value, axis) => value + (b[axis] - value) * t);
}

function flatMix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function flatDistance(a, b) {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function averageOf(points) {
  const sum = points.reduce((total, point) => [total[0] + point[0], total[1] + point[1]], [0, 0]);
  return [sum[0] / points.length, sum[1] / points.length];
}
