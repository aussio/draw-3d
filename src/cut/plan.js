// Finds the cut that the cut lines make on one piece of a shape: which part
// of the solid goes, and what stays. The solid math runs in Manifold. A wall
// that is not part of a closed solid takes a flat cut (see wallCut.js).
//
// The rule: each cut line cuts as the user drew it, pushed straight through
// the piece. Cut lines that close off an area on one side of the piece cut
// along that side's normal. Cut lines on other sides then trim that cut. A
// line that runs in the cut's direction from the first side sets how deep the
// cut goes. A closed line trims the cut to its inside. Any other line keeps
// the side of it that holds the middle of the outline.
import { Box3, Vector3 } from 'three';
import { STRAIGHT_CURVE, curvePoints, isClosedPath, segmentsForNewLine } from '../core/curves.js';
import { flatDistance, fromFlat, mix, planeFrame, signedArea, toFlat } from '../core/planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE, PARALLEL_SINE, SAME_DIRECTION_COSINE } from '../core/tolerances.js';
import { isClosed, withoutLooseFaces } from '../modeling/faceFinding.js';
import { linePoints } from '../doc/linePath.js';
import { byNumber } from '../doc/shape.js';
import { cutAreas, distanceToLine, loopSides, ringAreas, ringsOf } from './areas.js';
import { SOLID_OK, pieceSolid, solidData } from './solid.js';
import { heightAbove, pieceSurfaces, placeCutLines } from './surfaces.js';
import { cutterReach, sideOfLine, sweptSolid, wallsOfLine } from './sweep.js';
import { wallCut } from './wallCut.js';

const NOT_CLOSED = 'Cut needs a closed shape: every side needs a face.';
const CROSSED = 'A cut line crosses or meets itself, so Cut cannot tell which side goes.';

// Removed pieces smaller than this, in cubic meters, are no cut.
const MIN_REMOVED_VOLUME = 1e-9;
// A cut that would remove all but this share of the piece is no cut.
const WHOLE_PIECE_SHARE = 1 - 1e-6;
// The middle of an area is the sum over its sides of the side's two ends
// added up, times its cross product, over this many times the area.
const CENTER_SUM_PER_AREA = 6;

// The cut for one piece, or null when its cut lines make no cut. Returns
// { plan } or { problem }.
//   manifold        the loaded Manifold library
//   scene           the doc/ scene
//   objectId        the object that places the shape
//   piece           { pointIds, edgeIds, faceIds } from shape.connectedPieces()
//   cutLines        [{ index, a, b, curve }] in world space, oldest first
//   strokeSegments  how many pieces an open drawn line gets
export function planCut({ manifold, scene, objectId, piece: wholePiece, cutLines, strokeSegments }) {
  if (!wholePiece.faceIds.length || !cutLines.length) return null;
  const shape = scene.shapeOfObject(objectId);
  const piece = closedPart(shape, wholePiece);
  const space = scene.space(objectId);
  const objectCutLines = cutLines.map((cutLine) => ({
    index: cutLine.index,
    points: cutLinePoints(cutLine, strokeSegments).map((point) => space.toObject(point)),
    closed: isClosedPath(cutLine.curve ?? STRAIGHT_CURVE),
  }));
  const surfacesOf = (faceIds) => {
    const surfaces = pieceSurfaces(shape, faceIds);
    placeCutLines(surfaces, objectCutLines);
    return surfaces;
  };
  const found = piece && solidPlan({ manifold, shape, objectId, piece, surfaces: surfacesOf(piece.faceIds), space, strokeSegments });
  if (found) return found;
  const inSolid = new Set(piece?.faceIds);
  const looseFaceIds = wholePiece.faceIds.filter((faceId) => !inSolid.has(faceId));
  return wallPlan({ scene, shape, objectId, surfaces: surfacesOf(looseFaceIds), space }) ?? (piece ? null : { problem: NOT_CLOSED });
}

// The cut through the closed part of a piece, as planCut returns it.
function solidPlan({ manifold, shape, objectId, piece, surfaces, space, strokeSegments }) {
  const outline = cutOutline(surfaces);
  if (!outline) return null;
  const reach = cutterReach(pieceSize(shape, piece));
  const trims = cutTrims(surfaces, outline, reach);
  if (trims.problem) return trims;
  const sweeps = withWallIds([outline, ...trims], shape.nextId);
  const solids = cutSolids(manifold, shape, piece, sweeps, reach);
  if (!solids || solids.problem) return solids;
  return {
    plan: Object.freeze({
      objectId,
      shapeId: shape.id,
      pointIds: [...piece.pointIds],
      edgeIds: [...piece.edgeIds],
      faceIds: [...piece.faceIds],
      cutLineIndexes: usedCutLines(surfaces),
      outlineFaceIds: outline.surfaces.flatMap((surface) => surface.faceIds),
      strokeSegments,
      walls: sweeps.flatMap((sweep) => sweep.walls),
      result: solids.result,
      removed: solids.removed,
      removedTriangles: worldTriangles(solids.removed, space),
      removedVolume: solids.removedVolume,
    }),
  };
}

// The cut in one wall of the faces outside the closed part, or null. Only the
// wall with the outline is cut, and it must be flat. `wall` is what
// drawWallCut takes.
function wallPlan({ scene, shape, objectId, surfaces, space }) {
  const [base] = surfacesWithArea(surfaces.filter((surface) => !surface.bent));
  const found = base && wallCut(scene, objectId, base);
  if (!found) return null;
  const { faceIds } = base.surface;
  return {
    plan: Object.freeze({
      objectId,
      shapeId: shape.id,
      faceIds,
      cutLineIndexes: usedCutLines([base.surface]),
      outlineFaceIds: faceIds,
      wall: found.wall,
      removedTriangles: found.meshes.flatMap(({ positions, indices }) => worldTriangles({ positions, triangles: indices }, space)),
    }),
  };
}

function usedCutLines(surfaces) {
  const cutLines = surfaces.flatMap(({ lines, edgeLines }) => [...lines.map((line) => line.cutLine), ...edgeLines]);
  return [...new Set(cutLines.map((cutLine) => cutLine.index))].sort(byNumber);
}

// Where a cut line runs, as points from its start to its end. Every part of
// Cut reads a cut line from here, so the preview, the cut and the new lines
// agree. A drawn line that nowhere leaves its straight line is that line.
export function cutLinePoints({ a, b, curve = STRAIGHT_CURVE }, strokeSegments) {
  const points = curvePoints(curve, a, b, segmentsForNewLine(curve, strokeSegments));
  return points.every((point) => distanceToLine(point, [a, b]) < ON_SURFACE_TOLERANCE) ? [a, b] : points;
}

// Gives each curved wall an id of its own, from `firstId` up. The shape has
// no face with such an id.
function withWallIds(sweeps, firstId) {
  let nextId = firstId;
  return sweeps.map((sweep) => ({ ...sweep, walls: sweep.walls.map((wall) => ({ ...wall, id: nextId++ })) }));
}

// The part of the piece that makes a closed surface, as a piece, or null
// when no part does. Faces that cannot be part of one are stray: they stay
// out of the cut, and the cut leaves them as they are. Lines and points that
// only stray faces use stay out too.
function closedPart(shape, piece) {
  const kept = withoutLooseFaces(shape, piece.faceIds);
  const faceIds = [...kept];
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

// --- the outline ----------------------------------------------------------------

// The outline to cut straight through, on the plane of the surface with the
// oldest cut line that closes an area. Areas on surfaces that face the same
// way join it. Returns null, or:
//   frame     its plane
//   loops     the areas, flat
//   cutLoops  the areas as the cutter takes them, a little past bent edges
//   walls     the curved walls that the cutter can make
//   surfaces  the surfaces it lies on
function cutOutline(surfaces) {
  const withArea = surfacesWithArea(surfaces);
  if (!withArea.length) return null;
  const { frame } = withArea[0].surface;
  const normal = new Vector3(...frame.normal);
  const bases = withArea.filter((entry) => Math.abs(new Vector3(...entry.surface.frame.normal).dot(normal)) > SAME_DIRECTION_COSINE);
  // A surface that faces the other way turns its loops over on the outline's
  // plane, so each loop turns counterclockwise again there.
  const toOutline = (surface, loop) => {
    const placed = loop.map((point) => toFlat(fromFlat(point, surface.frame), frame));
    return signedArea(placed) < 0 ? placed.reverse() : placed;
  };
  return {
    frame,
    loops: bases.flatMap(({ surface, areas }) => areas.map(({ loop }) => toOutline(surface, loop))),
    cutLoops: bases.flatMap(({ surface, areas }) => areas.map(({ loop }) => toOutline(surface, grownLoop(loop, surface)))),
    walls: bases.flatMap(({ surface }) => surfaceWalls(surface, frame)),
    surfaces: bases.map(({ surface }) => surface),
  };
}

// The surfaces where cut lines close off areas that go, as { surface, areas,
// staying }, the one with the oldest cut line first.
function surfacesWithArea(surfaces) {
  return surfaces
    .filter((surface) => surface.lines.length)
    .map((surface) => {
      const { going, staying } = cutAreas(surface.loops, surface.lines.flatMap((line) => line.parts), surface.lines.filter((line) => line.ring).map((line) => line.ring));
      return { surface, areas: going, staying, oldest: Math.min(...surface.lines.map((line) => line.cutLine.index)) };
    })
    .filter((entry) => entry.areas.length)
    .sort((first, second) => first.oldest - second.oldest);
}

// The curved walls that can rise from a surface: along its cut lines, and
// along its own curved edges.
function surfaceWalls(surface, frame) {
  const lines = [...surface.lines.map((line) => line.cutLine.points), ...surface.edges.filter((edge) => !edge.growth).map((edge) => edge.path)];
  return lines.flatMap((points) => wallsOfLine(points, frame));
}

// A counterclockwise area loop with each side that runs along the surface's
// edge, and not along a cut line, moved outward by that edge's growth. Each
// corner moves to where its two sides meet after the move, so sides on cut
// lines stay on their lines.
function grownLoop(loop, surface) {
  if (surface.edges.every((edge) => !edge.growth)) return loop;
  const sides = loopSides(loop).map(([start, end]) => {
    const length = flatDistance(start, end);
    if (length < NEAR_ZERO) return null;
    const along = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
    const shift = sideGrowth(mix(start, end, 1 / 2), surface);
    return { point: [start[0] + along[1] * shift, start[1] - along[0] * shift], along };
  });
  return loop.map((corner, index) => {
    const before = sides[(index - 1 + loop.length) % loop.length];
    const after = sides[index];
    if (!before || !after) return corner;
    return lineMeeting(before, after) ?? after.point;
  });
}

function sideGrowth(middle, surface) {
  if (surface.lines.some((line) => line.parts.some((part) => distanceToLine(middle, part) < ON_SURFACE_TOLERANCE))) return 0;
  const edge = surface.edges.find(({ flat }) => distanceToLine(middle, flat) < ON_SURFACE_TOLERANCE);
  return edge?.growth ?? 0;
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

// --- the trims ------------------------------------------------------------------

// What the cut lines on the other surfaces leave of the cut: a list of
// { frame, cutLoops, walls }, where each one keeps only what is inside its
// loops when they are pushed through along the frame's normal. Returns
// { problem } when a line crosses itself and so has no two sides.
function cutTrims(surfaces, outline, reach) {
  const normal = new Vector3(...outline.frame.normal);
  const center = fromFlat(centerOf(outline.loops), outline.frame);
  const trims = [];
  for (const surface of surfaces) {
    if (!surface.lines.length || Math.abs(new Vector3(...surface.frame.normal).dot(normal)) > SAME_DIRECTION_COSINE) continue;
    const { frame } = surface;
    // Seen from this surface, the cut is a band that runs in the cut's
    // direction. `across` is the direction from one side of it to the other.
    const across = new Vector3().crossVectors(normal, new Vector3(...frame.normal)).normalize();
    const lines = surface.lines.filter((line) => reachesBand(line.span, outline, across));
    const depths = lines.filter((line) => isDepthLine(line.span, outline));
    for (const { span } of depths) trims.push(depthTrim(span, surface, outline, reach));
    const others = lines.filter((line) => !depths.includes(line));
    const open = [];
    for (const line of others.filter(({ ring }) => !ring)) {
      const side = sideOfLine(line.span.map((point) => toFlat(point, frame)), toFlat(center, frame), reach);
      if (side.crossed) return { problem: CROSSED };
      open.push({ line, loop: side.loop });
    }
    const rings = [...others.flatMap(({ ring }) => (ring ? [ring] : [])), ...ringsOf(open.flatMap(({ line }) => line.parts))];
    const loops = rings.length ? ringAreas(surface.loops, others.flatMap((line) => line.parts), rings) : [];
    if (loops.length) trims.push({ frame, cutLoops: loops.map((loop) => grownLoop(loop, surface)), walls: surfaceWalls(surface, frame) });
    for (const { line, loop } of open) if (loop && !isOnRing(line, rings)) trims.push({ frame, cutLoops: [loop], walls: wallsOfLine(line.span, frame) });
  }
  return trims;
}

// Whether a line meets the band of the cut, measured across it. A line that
// runs in the cut's direction has no width there, so it counts when it sits
// on the band or on its edge.
function reachesBand(points, outline, across) {
  const place = (point) => across.dot(new Vector3(...point));
  const [lineStart, lineEnd] = rangeOf(points.map(place));
  const [bandStart, bandEnd] = rangeOf(outline.loops.flat().map((point) => place(fromFlat(point, outline.frame))));
  if (lineEnd - lineStart > ON_SURFACE_TOLERANCE) return Math.min(lineEnd, bandEnd) - Math.max(lineStart, bandStart) > ON_SURFACE_TOLERANCE;
  const slack = ON_SURFACE_TOLERANCE + Math.max(...outline.surfaces.flatMap((surface) => surface.edges.map((edge) => edge.growth)));
  return lineStart > bandStart - slack && lineEnd < bandEnd + slack;
}

// A line that runs in the cut's direction from the outline's plane.
function isDepthLine(span, outline) {
  const [start, end] = [span[0], span[span.length - 1]];
  const along = new Vector3(...end).sub(new Vector3(...start)).normalize();
  return Math.abs(along.dot(new Vector3(...outline.frame.normal))) > SAME_DIRECTION_COSINE && (isOnOutline(start, outline) || isOnOutline(end, outline));
}

function isOnOutline(point, outline) {
  return outline.surfaces.some((surface) => Math.abs(heightAbove(point, surface.frame)) <= surface.reach);
}

// What a depth line keeps of the cut: the part before its far end. The floor
// of the cut goes square across the depth line, so two cuts of the same depth
// next to each other get one level floor, also on a face that bends a little.
function depthTrim(span, surface, outline, reach) {
  const [start, end] = [span[0], span[span.length - 1]];
  const [near, far] = isOnOutline(start, outline) ? [start, end] : [end, start];
  const along = new Vector3(...far).sub(new Vector3(...near)).normalize();
  const sideways = new Vector3(...surface.frame.normal).projectOnPlane(along);
  const frame = planeFrame(sideways.toArray(), far);
  const across = new Vector3().crossVectors(sideways, along);
  const floor = [new Vector3(...far).sub(across), new Vector3(...far).add(across)];
  const { loop } = sideOfLine(floor.map((point) => toFlat(point.toArray(), frame)), toFlat(near, frame), reach);
  return { frame, cutLoops: [loop], walls: [] };
}

// Whether an open line is a side of an area that the lines close off by
// themselves.
function isOnRing(line, rings) {
  return line.parts.some((part) => rings.some((ring) => distanceToLine(mix(part[0], part[1], 1 / 2), [...ring, ring[0]]) < ON_SURFACE_TOLERANCE));
}

// --- the solids -----------------------------------------------------------------

// The piece minus the cutter, and the part the cutter takes, as plain data.
// The cutter is the outline pushed through, and then what each trim keeps of
// it. Every Manifold object made here is deleted before it returns.
function cutSolids(manifold, shape, piece, [outline, ...trims], reach) {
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
    let cutter = keep(sweptSolid(manifold, outline, reach));
    if (cutter.status() !== SOLID_OK) return null;
    let removed = keep(solid.intersect(cutter));
    for (const trim of trims) {
      const trimmed = keep(cutter.intersect(keep(sweptSolid(manifold, trim, reach))));
      const trimmedRemoved = keep(solid.intersect(trimmed));
      if (trimmedRemoved.isEmpty() || Math.abs(trimmedRemoved.volume()) < MIN_REMOVED_VOLUME) continue;
      cutter = trimmed;
      removed = trimmedRemoved;
    }
    const removedVolume = Math.abs(removed.volume());
    if (removed.isEmpty() || removedVolume < MIN_REMOVED_VOLUME || removedVolume > pieceVolume * WHOLE_PIECE_SHARE) return null;
    const left = keep(solid.subtract(cutter));
    const parts = left.decompose().map(keep);
    const whole = parts.filter((part) => !isCrumb(part));
    return { result: solidData(whole.length ? whole : [left]), removed: solidData([removed]), removedVolume };
  } finally {
    for (const solid of made) solid.delete();
  }
}

// Whether a loose part of the result is thinner than the tolerance. Where a
// new wall crosses an old bent wall at a low angle, such crumbs stay between
// the two. A plate has half its thickness in volume for each bit of surface.
function isCrumb(part) {
  return Math.abs(part.volume()) < (part.surfaceArea() * ON_SURFACE_TOLERANCE) / 2;
}

// The length of the piece's box from corner to corner, with its lines as
// they bend.
function pieceSize(shape, piece) {
  const box = new Box3();
  for (const edgeId of piece.edgeIds) for (const point of linePoints(shape, shape.edge(edgeId))) box.expandByPoint(new Vector3(...point));
  return box.getSize(new Vector3()).length();
}

// The removed piece's triangles in world space, three points each, for the
// preview and for tapping it.
function worldTriangles(data, space) {
  const triangles = [];
  for (const index of data.triangles) triangles.push(...space.toWorld(data.positions.slice(index * 3, index * 3 + 3)));
  return triangles;
}

// --- small helpers --------------------------------------------------------------

// The middle of flat areas: the spot where they would balance.
function centerOf(loops) {
  const sum = [0, 0];
  for (const [first, second] of loops.flatMap(loopSides)) {
    const cross = first[0] * second[1] - second[0] * first[1];
    sum.forEach((value, axis) => (sum[axis] = value + (first[axis] + second[axis]) * cross));
  }
  const area = loops.reduce((total, loop) => total + signedArea(loop), 0);
  return sum.map((value) => value / (CENTER_SUM_PER_AREA * area));
}

function rangeOf(values) {
  return [Math.min(...values), Math.max(...values)];
}
