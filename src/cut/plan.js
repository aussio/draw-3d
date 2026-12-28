// Finds the cuts that the cut lines make on one piece of a shape: for each,
// which part of the solid goes, and what stays. The solid math runs in
// Manifold. A wall that is not part of a closed solid takes a flat cut (see
// wallCut.js).
//
// The rule: each cut line cuts as the user drew it, pushed straight through
// the piece. Cut lines that close off an area on one side of the piece cut
// along that side's normal. Cut lines on other sides then trim that cut. A
// line that runs in the cut's direction from the first side sets how deep the
// cut goes. A closed line trims the cut to its inside. Any other line keeps
// the side of it that holds the middle of the outline. The cut lines that are
// left then make the next cut in the same way.
import { Vector3 } from 'three';
import { STRAIGHT_CURVE, curvePoints, isClosedPath, segmentsForNewLine } from '../core/curves.js';
import { centerOf, grownLoop, ringsOf, sideOfLine } from '../core/flatAreas.js';
import { distanceToLine, isStraight } from '../core/paths.js';
import { byNumber, fromFlat, heightAbove, mix, planeFrame, rangeOf, signedArea, toFlat } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE, SAME_DIRECTION_COSINE } from '../core/tolerances.js';
import { closedPart } from '../modeling/faceFinding.js';
import { pieceSize, worldTriangles } from '../modeling/measure.js';
import { SOLID_OK, isCrumb, pieceSolid, solidData } from '../modeling/solid.js';
import { reachThrough, sweptSolid, wallsOfLine } from '../modeling/sweep.js';
import { FAILED_MESSAGE } from './apply.js';
import { cutAreas, ringAreas } from './areas.js';
import { pieceSurfaces, placeCutLines } from './surfaces.js';
import { wallCut } from './wallCut.js';

const NOT_CLOSED = 'Cut needs a closed shape, or an open wall that is perfectly flat.';
const WALL_BENDS = 'This open wall bends a little. Cut works on an open wall only when it is perfectly flat.';
const WALL_WHOLE = 'The cut lines do not close off a part of this open wall.';
const WALL_KEEPS = 'Cut cannot take that part out of this open wall.';
const CROSSED = 'A cut line crosses or meets itself, so Cut cannot tell which side goes.';

// Removed pieces smaller than this, in cubic meters, are no cut.
const MIN_REMOVED_VOLUME = 1e-9;
// A cut that would remove all but this share of the piece is no cut.
const WHOLE_PIECE_SHARE = 1 - 1e-6;

// The cuts for one piece, as { plans, problem }. `problem` is the first reason
// that some of the cut lines cannot cut, or null. Each plan stands alone: it
// is the cut that happens when only that one is applied.
//   manifold        the loaded Manifold library
//   scene           the doc/ scene
//   objectId        the object that places the shape
//   piece           { pointIds, edgeIds, faceIds } from shape.connectedPieces()
//   cutLines        [{ index, a, b, curve }] in world space, oldest first
//   strokeSegments  how many pieces an open drawn line gets
export function planCuts({ manifold, scene, objectId, piece: wholePiece, cutLines, strokeSegments }) {
  const found = { plans: [], problem: null };
  if (!wholePiece.faceIds.length || !cutLines.length) return found;
  // A cut that fails inside Manifold shows as a problem, so it never stops
  // the app or hides the other cuts.
  const attempt = (find) => {
    let answer;
    try {
      answer = find();
    } catch (error) {
      console.warn('cut plan failed', error);
      answer = { problem: FAILED_MESSAGE };
    }
    if (answer?.plan) found.plans.push(answer.plan);
    found.problem ??= answer?.problem ?? null;
    return answer;
  };
  attempt(() => {
    const shape = scene.shapeOfObject(objectId);
    // Stray faces stay out of the cut, and it leaves them as they are.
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
    if (piece) {
      eachCut(surfacesOf(piece.faceIds), (surfaces, withArea) => {
        const outline = cutOutline(withArea);
        return { tried: outline.surfaces, answer: attempt(() => solidPlan({ manifold, shape, objectId, piece, surfaces, outline, space, strokeSegments })) };
      });
    }
    const inSolid = new Set(piece?.faceIds);
    const looseSurfaces = surfacesOf(wholePiece.faceIds.filter((faceId) => !inSolid.has(faceId)));
    const free = withoutLines(looseSurfaces, found.plans.flatMap((plan) => plan.cutLineIndexes));
    // Flat walls go first, so a bent wall never takes a line from one.
    const flatWalls = free.filter((surface) => !surface.bent);
    const wallLines = eachCut(flatWalls, (_, [base]) => ({ tried: [base.surface], answer: attempt(() => wallPlan({ scene, shape, objectId, base, space })) }));
    const bentWalls = withoutLines(free.filter((surface) => surface.bent), wallLines);
    if (surfacesWithArea(bentWalls).length) return { problem: WALL_BENDS };
    if (piece || found.plans.length) return null;
    // Nothing can be cut, so say what is wrong where the lines are.
    if (hasLines(flatWalls)) return { problem: WALL_WHOLE };
    return { problem: hasLines(bentWalls) ? WALL_BENDS : NOT_CLOSED };
  });
  return found;
}

// Finds one cut after another until no cut line that is left closes an area.
// `find(surfaces, withArea)` gets the surfaces with the lines that are left,
// and those with an area as surfacesWithArea gives them. It returns { tried,
// answer }: the surfaces it cut from, and the plan or the problem. The lines
// of the answer are then done. An answer that names none is done with all
// lines on the surfaces it tried, so every round uses up a line. Returns the
// indexes of all the lines that are done.
function eachCut(surfaces, find) {
  const done = new Set();
  for (;;) {
    const left = withoutLines(surfaces, done);
    const withArea = surfacesWithArea(left);
    if (!withArea.length) return done;
    const { tried, answer } = find(left, withArea);
    for (const index of answer?.plan?.cutLineIndexes ?? answer?.cutLineIndexes ?? usedCutLines(tried)) done.add(index);
  }
}

// The surfaces without the cut lines that have these indexes.
function withoutLines(surfaces, indexes) {
  const gone = new Set(indexes);
  return surfaces.map((surface) => ({
    ...surface,
    lines: surface.lines.filter((line) => !gone.has(line.cutLine.index)),
    edgeLines: surface.edgeLines.filter((cutLine) => !gone.has(cutLine.index)),
  }));
}

// The cut through the closed part of a piece: { plan }, { problem }, or null
// when it takes nothing or everything.
function solidPlan({ manifold, shape, objectId, piece, surfaces, outline, space, strokeSegments }) {
  const reach = reachThrough(pieceSize(shape, piece));
  const { trims, problem, reaching } = cutTrims(surfaces, outline, reach);
  const withOutlineLines = (indexes) => [...new Set([...usedCutLines(outline.surfaces), ...indexes])].sort(byNumber);
  if (problem) return { problem, cutLineIndexes: withOutlineLines(reaching) };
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
      cutLineIndexes: withOutlineLines(solids.trimLines),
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

// The cut in one flat wall outside the closed part: { plan } or { problem }.
// `base` is the wall as surfacesWithArea gives it, and `wall` is what
// drawWallCut takes.
function wallPlan({ scene, shape, objectId, base, space }) {
  const found = wallCut(scene, objectId, base);
  if (!found) return { problem: WALL_KEEPS };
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

function indexesOf(lines) {
  return lines.map((line) => line.cutLine.index);
}

function hasLines(surfaces) {
  return surfaces.some((surface) => surface.lines.length);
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
  return isStraight(points) ? [a, b] : points;
}

// Gives each curved wall an id of its own, from `firstId` up. The shape has
// no face with such an id.
function withWallIds(sweeps, firstId) {
  let nextId = firstId;
  return sweeps.map((sweep) => ({ ...sweep, walls: sweep.walls.map((wall) => ({ ...wall, id: nextId++ })) }));
}

// --- the outline ----------------------------------------------------------------

// The outline to cut straight through, on the plane of the surface with the
// oldest cut line that closes an area. Areas on surfaces that face the same
// way join it. `withArea` comes from surfacesWithArea. Returns:
//   frame     its plane
//   loops     the areas, flat
//   cutLoops  the areas as the cutter takes them, a little past bent edges
//   walls     the curved walls that the cutter can make
//   surfaces  the surfaces it lies on
function cutOutline(withArea) {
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
    cutLoops: bases.flatMap(({ surface, areas }) => areas.map(({ loop }) => toOutline(surface, cutterLoop(loop, surface)))),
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

// An area loop as the cutter takes it: each side that runs along the surface's
// edge, and not along a cut line, moves outward by that edge's growth.
function cutterLoop(loop, surface) {
  if (surface.edges.every((edge) => !edge.growth)) return loop;
  return grownLoop(loop, (middle) => sideGrowth(middle, surface));
}

function sideGrowth(middle, surface) {
  if (surface.lines.some((line) => line.parts.some((part) => distanceToLine(middle, part) < ON_SURFACE_TOLERANCE))) return 0;
  const edge = surface.edges.find(({ flat }) => distanceToLine(middle, flat) < ON_SURFACE_TOLERANCE);
  return edge?.growth ?? 0;
}

// --- the trims ------------------------------------------------------------------

// What the cut lines on the other surfaces leave of the cut:
//   trims     a list of { frame, cutLoops, walls, cutLineIndexes }, where each
//             one keeps only what is inside its loops when they are pushed
//             through along the frame's normal
//   problem   set when a line crosses itself and so has no two sides. Then
//             `reaching` has the indexes of the cut lines that reach the cut.
function cutTrims(surfaces, outline, reach) {
  const normal = new Vector3(...outline.frame.normal);
  const center = fromFlat(centerOf(outline.loops), outline.frame);
  const trims = [];
  const reaching = [];
  for (const surface of surfaces) {
    if (!surface.lines.length || Math.abs(new Vector3(...surface.frame.normal).dot(normal)) > SAME_DIRECTION_COSINE) continue;
    const { frame } = surface;
    // Seen from this surface, the cut is a band that runs in the cut's
    // direction. `across` is the direction from one side of it to the other.
    const across = new Vector3().crossVectors(normal, new Vector3(...frame.normal)).normalize();
    const lines = surface.lines.filter((line) => reachesBand(line.span, outline, across));
    reaching.push(...indexesOf(lines));
    const depths = lines.filter((line) => isDepthLine(line.span, outline));
    for (const line of depths) trims.push({ ...depthTrim(line.span, surface, outline, reach), cutLineIndexes: indexesOf([line]) });
    const others = lines.filter((line) => !depths.includes(line));
    const open = [];
    for (const line of others.filter(({ ring }) => !ring)) {
      const side = sideOfLine(line.span.map((point) => toFlat(point, frame)), toFlat(center, frame), reach);
      if (side.crossed) return { problem: CROSSED, reaching };
      open.push({ line, loop: side.loop });
    }
    const rings = [...others.flatMap(({ ring }) => (ring ? [ring] : [])), ...ringsOf(open.flatMap(({ line }) => line.parts))];
    const loops = rings.length ? ringAreas(surface.loops, others.flatMap((line) => line.parts), rings) : [];
    if (loops.length) trims.push({ frame, cutLoops: loops.map((loop) => cutterLoop(loop, surface)), walls: surfaceWalls(surface, frame), cutLineIndexes: indexesOf(others.filter((line) => line.ring || isOnRing(line, rings))) });
    for (const { line, loop } of open) if (loop && !isOnRing(line, rings)) trims.push({ frame, cutLoops: [loop], walls: wallsOfLine(line.span, frame), cutLineIndexes: indexesOf([line]) });
  }
  return { trims };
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
// it. A trim that would leave nothing of the cut does not count, so
// `trimLines` has only the cut lines of the trims that did. Every Manifold
// object made here is deleted before it returns.
function cutSolids(manifold, shape, piece, [outline, ...trims], reach) {
  const made = [];
  const keep = (solid) => {
    made.push(solid);
    return solid;
  };
  const pushedThrough = ({ frame, cutLoops, walls }) => keep(sweptSolid(manifold, { frame, loops: cutLoops, walls }, reach));
  try {
    const solid = pieceSolid(manifold, shape, piece.faceIds);
    if (!solid) return { problem: NOT_CLOSED };
    keep(solid);
    const pieceVolume = Math.abs(solid.volume());
    if (pieceVolume < MIN_REMOVED_VOLUME) return { problem: NOT_CLOSED };
    let cutter = pushedThrough(outline);
    if (cutter.status() !== SOLID_OK) return null;
    let removed = keep(solid.intersect(cutter));
    const trimLines = [];
    for (const trim of trims) {
      const trimmed = keep(cutter.intersect(pushedThrough(trim)));
      const trimmedRemoved = keep(solid.intersect(trimmed));
      if (trimmedRemoved.isEmpty() || Math.abs(trimmedRemoved.volume()) < MIN_REMOVED_VOLUME) continue;
      cutter = trimmed;
      removed = trimmedRemoved;
      trimLines.push(...trim.cutLineIndexes);
    }
    const removedVolume = Math.abs(removed.volume());
    if (removed.isEmpty() || removedVolume < MIN_REMOVED_VOLUME || removedVolume > pieceVolume * WHOLE_PIECE_SHARE) return null;
    const left = keep(solid.subtract(cutter));
    const parts = left.decompose().map(keep);
    // Where a new wall crosses an old bent wall at a low angle, crumbs stay
    // between the two.
    const whole = parts.filter((part) => !isCrumb(part));
    return { result: solidData(whole.length ? whole : [left]), removed: solidData([removed]), removedVolume, trimLines };
  } finally {
    for (const solid of made) solid.delete();
  }
}
