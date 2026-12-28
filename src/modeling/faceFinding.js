// Finds the faces a new line makes. A line that runs across a face splits it;
// otherwise the loops the line closes become faces. A loop inside a face
// becomes a hole in it, with a new face in the hole. New faces on a closed
// shape point outward, and faces that share a line use it in opposite directions.
import { Vector3 } from 'three';
import { STRAIGHT_TYPE } from '../core/curves.js';
import { TRIPLE_PRODUCT_PER_VOLUME, byNumber, closestOnSegment, flatDistance, heightAbove, loopCrossesItself, mix, newellNormal, planeFrame, pointInLoops, positiveModulo, segmentCrossings, signedArea, toFlat } from '../core/planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { entryPath, loopPath } from '../doc/linePath.js';
import { FACE_DEFAULTS, edgeIdsOf, faceFields } from '../doc/shape.js';
import { SOLID_FACE_COUNT, faceUses } from './openings.js';

// A loop of straight lines needs three entries to hold an area. A loop with
// a curved line can hold one with fewer: one closed line, such as a drawn
// circle, or two lines between the same two points, such as a rainbow and
// its base.
export const MIN_LOOP_LENGTH = 3;
const MIN_CURVED_LOOP_LENGTH = 1;
// A loop of 4 entries fills as a patch, so a new one takes the detail
// argument. Other new faces fill flat or as a fan, which ignores detail.
const PATCH_LOOP_LENGTH = 4;

const FULL_TURN = 2 * Math.PI;
// A line that leaves a point within this angle of the way the walk came in
// overlaps that line, so the walk takes it last.
const SAME_DIRECTION_ANGLE = 1e-9;

// The faces a new line makes: the pieces of the face it splits, or else the
// new faces around it. A line that completes a path across a face without
// splitting it makes none, because they would lie on top of that face.
// Returns the ids of the new faces.
export function facesForNewEdge(shape, edgeId, { detail = FACE_DEFAULTS.detail } = {}) {
  const pieces = splitFaceByEdge(shape, edgeId);
  if (pieces.length) return pieces;
  if (crossesWithoutSplit(shape, edgeId)) return [];
  const filled = fillFacesAround(shape, edgeId, { detail });
  orientClosedSurfaces(shape, filled);
  return filled;
}

// ---------------------------------------------------------------------------
// Splitting a face.

// If the line completes a path across a face (see pathAcross), the face splits
// in two along that path. Each piece keeps the fields of the face and its
// front. Returns the ids of the pieces, or [] when nothing split.
function splitFaceByEdge(shape, edgeId) {
  for (const face of shape.faces()) {
    const pieces = splitPieces(shape, face, edgeId);
    if (pieces) return replaceFace(shape, face, pieces);
  }
  return [];
}

// The loops of each piece, or null when the line does not split the face.
function splitPieces(shape, face, edgeId) {
  const across = pathAcross(shape, face, face.loops, edgeId);
  if (!across) return null;
  const { path, loopIndex, frame } = across;
  if (linesCross(path.map((entry) => flatEntry(shape, entry, frame)))) return null;
  const loop = face.loops[loopIndex];
  const points = shape.loopPoints(loop);
  const startIndex = points.indexOf(shape.entryEnds(path[0]).start);
  const endIndex = points.indexOf(shape.entryEnds(path[path.length - 1]).end);
  // Each piece runs the loop one way round from one end of the path to the
  // other, then back along the path, so the two pieces use it in opposite directions.
  const first = [...cyclicSlice(loop, startIndex, endIndex), ...reversedLoop(path)];
  const second = [...cyclicSlice(loop, endIndex, startIndex), ...path];
  if (!holdsArea(shape, first) || !holdsArea(shape, second)) return null;
  return arrangePieces(shape, face, loopIndex, [first, second], frame);
}

// Splitting the outline gives two outlines. Splitting a hole gives one new
// outline (the part of the face that the line closes off) and a new, larger
// hole. The other holes go to the outline that holds them.
function arrangePieces(shape, face, loopIndex, pieces, frame) {
  const area = (loop) => signedArea(flatPath(shape, loop, frame));
  const areas = pieces.map(area);
  const otherHoles = face.loops.slice(1).filter((loop, index) => index + 1 !== loopIndex);
  if (loopIndex === 0) {
    if (!areas.every((value) => value > 0)) return null;
    return assignHoles(shape, pieces, otherHoles, frame);
  }
  const outline = pieces.find((loop, index) => areas[index] > 0);
  const hole = pieces.find((loop, index) => areas[index] < 0);
  if (!outline || !hole) return null;
  return assignHoles(shape, [face.loops[0], outline], [...otherHoles, hole], frame);
}

// Each hole goes to the smallest outline that holds it.
function assignHoles(shape, outlines, holes, frame) {
  const flatOutlines = outlines.map((loop) => flatPath(shape, loop, frame));
  const faces = outlines.map((outline) => [outline]);
  for (const hole of holes) {
    const sample = midpoint(...flatPath(shape, hole, frame).slice(0, 2));
    const holders = flatOutlines.map((flat, index) => ({ index, area: signedArea(flat) })).filter(({ index }) => pointInLoops(sample, [flatOutlines[index]]));
    if (!holders.length) return null;
    const smallest = holders.reduce((best, holder) => (holder.area < best.area ? holder : best));
    faces[smallest.index].push(hole);
  }
  return faces;
}

function replaceFace(shape, face, pieces) {
  const fields = faceFields(face);
  shape.removeFace(face.id);
  return pieces.map((loops) => shape.addFace({ ...fields, loops }));
}

// Whether the line, which split no face, still completes a path across one on
// its plane: a path over a hole of the face, or one that crosses itself.
function crossesWithoutSplit(shape, edgeId) {
  return shape.faces().some((face) =>
    [face.loops, [face.loops[0]]].some((loops) => {
      const across = pathAcross(shape, face, loops, edgeId);
      return across !== null && isOnPlane(entryPath(shape, edgeId), across.frame);
    }),
  );
}

// The path of lines across a face that the line `edgeId` completes. It runs
// from one point of a loop to another point of the same loop. Between them it
// stays inside the loops and touches none of them. A line that joins two
// points of a loop is a path on its own. A longer path must be flat, and so
// must the face. A bent face is judged on its best-fit plane.
// `loops` are the loops of the face that count, with the outline first.
// Returns { path, loopIndex, frame }, with the path as loop entries that run
// in the direction of the line, or null when there is no such path.
function pathAcross(shape, face, loops, edgeId) {
  const edge = shape.edge(edgeId);
  const used = edgeIdsOf(face);
  const frame = faceFrame(shape, face);
  if (edge.a === edge.b || used.includes(edgeId) || !frame) return null;
  const flatLoops = loops.map((loop) => flatPath(shape, loop, frame));
  const loopPoints = loops.map((loop) => new Set(shape.loopPoints(loop)));
  const onLoops = new Set(loopPoints.flatMap((points) => [...points]));
  const isInside = (id) => {
    const { a, b } = shape.edge(id);
    const path = flatEntry(shape, id, frame);
    return runsInside(path, flatLoops, [...(onLoops.has(a) ? [path[0]] : []), ...(onLoops.has(b) ? [path[path.length - 1]] : [])]);
  };
  if (!isInside(edgeId)) return null;
  const isFlat = isOnPlane([entryPath(shape, edgeId), ...loops.map((loop) => loopPath(shape, loop))].flat(), frame);
  const isUsable = rememberEach((id) => isFlat && !used.includes(id) && isOnPlane(entryPath(shape, id), frame) && isInside(id));
  for (const [loopIndex, targets] of loopPoints.entries()) {
    const path = pathThrough(shape, edge, { targets, onLoops, isUsable });
    if (path) return { path, loopIndex, frame };
  }
  return null;
}

// The path through a new line that ends at two different points of `targets`,
// as entries in the direction of the line, or null. Each end of the line goes
// its shortest way to a target (see wayToTarget), and the two ways share no
// point. The end with the lower point id goes first. If the other end then has
// no way left, they swap turns.
function pathThrough(shape, edge, { targets, onLoops, isUsable }) {
  const ends = [edge.a, edge.b].sort(byNumber);
  for (const [first, second] of [ends, [...ends].reverse()]) {
    const firstWay = wayToTarget(shape, first, { targets, onLoops, isUsable, taken: new Set([second]) });
    if (!firstWay) continue;
    const taken = new Set([first, ...firstWay.map((entry) => shape.entryEnds(entry).end)]);
    const secondWay = wayToTarget(shape, second, { targets, onLoops, isUsable, taken });
    if (!secondWay) continue;
    const [fromA, fromB] = first === edge.a ? [firstWay, secondWay] : [secondWay, firstWay];
    return [...reversedLoop(fromA), edge.id, ...fromB];
  }
  return null;
}

// The way from a point along usable lines to the first target that it
// reaches, as entries. It has the fewest lines. Of ways with equally many, it
// takes the lower line id where they part. It never goes through a point of a
// loop or a point in `taken`. It is [] from a target, and null if there is no way.
function wayToTarget(shape, pointId, { targets, onLoops, isUsable, taken }) {
  if (targets.has(pointId)) return [];
  if (onLoops.has(pointId)) return null;
  const ways = new Map([[pointId, []]]);
  // The loop also visits the ways that it adds, so shorter ways come first.
  for (const [at, way] of ways) {
    for (const entry of entriesLeaving(shape, at)) {
      const { end } = shape.entryEnds(entry);
      if (ways.has(end) || taken.has(end) || !isUsable(Math.abs(entry))) continue;
      if (targets.has(end)) return [...way, entry];
      if (!onLoops.has(end)) ways.set(end, [...way, entry]);
    }
  }
  return null;
}

// Whether two of these flat lines cross, other than where one of them ends.
function linesCross(lines) {
  return lines.some((line, index) =>
    lines.slice(0, index).some((other) => {
      const thereAndBack = [...other, ...other.slice(1, -1).reverse()];
      return meetsLoop(line, thereAndBack, [other[0], other[other.length - 1]]);
    }),
  );
}

// Whether a flat path runs inside the first loop and outside the others, and
// crosses no loop except at the spots in `ends`.
function runsInside(path, flatLoops, ends = []) {
  const inner = [];
  for (let index = 1; index < path.length; index++) {
    inner.push(midpoint(path[index - 1], path[index]));
    if (index < path.length - 1) inner.push(path[index]);
  }
  return inner.every((point) => pointInLoops(point, flatLoops)) && !flatLoops.some((flatLoop) => meetsLoop(path, flatLoop, ends));
}

// Whether a flat path crosses or touches a flat loop, except at the spots in `ends`.
function meetsLoop(path, flatLoop, ends) {
  for (let index = 1; index < path.length; index++) {
    for (const crossing of segmentCrossings(path[index - 1], path[index], flatLoop)) {
      const at = mix(path[index - 1], path[index], crossing.t);
      if (!ends.some((end) => flatDistance(at, end) <= ON_SURFACE_TOLERANCE)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Filling new loops.

// New faces for the loops that the line closes. Flat loops of any length are
// found by walking around the line in each plane it lies in. Loops of 3 or 4
// lines may also be bent, because they fill as a fan or a patch. A closed
// line is a loop on its own when it is flat and does not cross itself. A
// loop whose every line already had 2 faces before this fill gets no face:
// it sits inside a closed solid, and a face there would be a wall inside. A
// newly drawn line has no face yet, so this never stops the faces of a
// drawn line. A loop inside a face becomes a hole of that face as well.
// Returns the ids of the new faces.
export function fillFacesAround(shape, edgeId, { detail = FACE_DEFAULTS.detail } = {}) {
  const edge = shape.edge(edgeId);
  const found = edge.a === edge.b ? closedLineLoops(shape, edgeId) : [...flatLoopsAround(shape, edgeId), ...bentLoopsAround(shape, edgeId)];
  const known = new Set(shape.faces().map((face) => loopKey(face.loops[0])));
  const inside = found.map((loop) => isInsideSolid(shape, loop));
  const added = [];
  for (const [index, loop] of found.entries()) {
    const key = loopKey(loop);
    if (known.has(key) || inside[index]) continue;
    known.add(key);
    const inHole = fillAsHole(shape, loop);
    if (inHole !== null) {
      added.push(inHole);
      continue;
    }
    const oriented = orientLikeNeighbors(shape, loop);
    added.push(shape.addFace({ loops: [oriented], detail: oriented.length === PATCH_LOOP_LENGTH ? detail : FACE_DEFAULTS.detail }));
  }
  return added;
}

// Whether every line of the loop already has the 2 faces of a closed solid.
function isInsideSolid(shape, loop) {
  return loop.every((entry) => shape.facesUsingEdge(Math.abs(entry)).length >= SOLID_FACE_COUNT);
}

// The loop of a closed line on its own, when it is flat and bounds an area.
function closedLineLoops(shape, edgeId) {
  const path = entryPath(shape, edgeId);
  const plane = planeThrough(path);
  if (!plane || !isOnPlane(path, plane) || !isSimpleLoop(shape, [edgeId])) return [];
  return [[edgeId]];
}

function flatLoopsAround(shape, edgeId) {
  const loops = [];
  for (const plane of candidatePlanes(shape, edgeId)) {
    const frame = planeFrame(plane.normal, plane.origin);
    const onPlane = rememberEach((id) => isOnPlane(entryPath(shape, id), plane));
    for (const startEntry of [edgeId, -edgeId]) {
      const loop = walkLeft(shape, startEntry, frame, onPlane);
      if (loop) loops.push(loop);
    }
  }
  return loops;
}

// The planes that hold the whole new line and one of the lines at its ends
// (or the line's own curve). A flat new face around the line lies in one of them.
function candidatePlanes(shape, edgeId) {
  const edge = shape.edge(edgeId);
  const path = entryPath(shape, edgeId);
  const start = new Vector3(...path[0]);
  const chord = new Vector3(...path[path.length - 1]).sub(start);
  if (chord.length() < NEAR_ZERO) return [];
  const neighbors = [...new Set([...shape.edgesAt(edge.a), ...shape.edgesAt(edge.b)])].filter((id) => id !== edgeId);
  const planes = [];
  for (const points of [path, ...neighbors.map((id) => entryPath(shape, id))]) {
    const farthest = farthestFromLine(points, start, chord);
    if (!farthest || planes.some((plane) => isOnPlane([farthest], plane))) continue;
    const normal = new Vector3().crossVectors(chord, new Vector3(...farthest).sub(start)).normalize();
    const plane = { normal: normal.toArray(), origin: path[0] };
    if (isOnPlane(path, plane)) planes.push(plane);
  }
  return planes;
}

// The point farthest from the straight line, or null when all of them are on it.
function farthestFromLine(points, start, chord) {
  const direction = chord.clone().normalize();
  let best = null;
  let bestDistance = ON_SURFACE_TOLERANCE;
  for (const point of points) {
    const offset = new Vector3(...point).sub(start);
    const distance = offset.addScaledVector(direction, -offset.dot(direction)).length();
    if (distance > bestDistance) {
      best = point;
      bestDistance = distance;
    }
  }
  return best;
}

// Walks the area to the left of a loop entry, in one plane: at each point it
// turns onto the line that turns most to the left. Lines off the plane do not
// count. Dead ends turn back, and those back-and-forth runs drop out after,
// so a loose line inside an area does not stop it from becoming a face.
// Returns the loop when it goes counterclockwise around an area, else null.
function walkLeft(shape, startEntry, frame, onPlane) {
  const limit = 2 * shape.edges().length;
  const walked = [];
  let entry = startEntry;
  do {
    walked.push(entry);
    if (walked.length > limit) return null;
    entry = nextEntryLeft(shape, entry, frame, onPlane);
  } while (entry !== startEntry);
  const loop = withoutBackAndForth(walked);
  if (!loop.includes(startEntry) || !isSimpleLoop(shape, loop)) return null;
  return signedArea(flatPath(shape, loop, frame)) > NEAR_ZERO ? loop : null;
}

function nextEntryLeft(shape, entry, frame, onPlane) {
  const { end } = shape.entryEnds(entry);
  const back = -entry;
  const backAngle = leavingAngle(shape, back, frame);
  let best = back;
  let bestTurn = FULL_TURN;
  for (const edgeId of shape.edgesAt(end)) {
    const edge = shape.edge(edgeId);
    if (edge.a === edge.b || !onPlane(edgeId)) continue;
    const leaving = edge.a === end ? edgeId : -edgeId;
    if (leaving === back) continue;
    // How far clockwise from the way back this line leaves. The smallest
    // turn keeps the area on the left.
    let turn = positiveModulo(backAngle - leavingAngle(shape, leaving, frame), FULL_TURN);
    if (turn < SAME_DIRECTION_ANGLE) turn = FULL_TURN;
    if (turn < bestTurn) {
      best = leaving;
      bestTurn = turn;
    }
  }
  return best;
}

// The flat direction in which an entry leaves its start point.
function leavingAngle(shape, entry, frame) {
  const path = flatEntry(shape, entry, frame);
  const start = path[0];
  const next = path.find((point) => flatDistance(point, start) > NEAR_ZERO) ?? path[path.length - 1];
  return Math.atan2(next[1] - start[1], next[0] - start[0]);
}

// The loop without each entry that runs along a line and straight back along
// it, over and over, around the loop.
export function withoutBackAndForth(entries) {
  const kept = [];
  for (const entry of entries) {
    if (kept.length && kept[kept.length - 1] === -entry) kept.pop();
    else kept.push(entry);
  }
  while (kept.length > 1 && kept[0] === -kept[kept.length - 1]) {
    kept.shift();
    kept.pop();
  }
  return kept;
}

// Loops of 3 or 4 lines through the new line that are not flat. A flat loop
// is the walk's job, which also knows about lines inside it. A bent 4-line
// loop with a diagonal is two triangles, not one patch.
function bentLoopsAround(shape, edgeId) {
  const edge = shape.edge(edgeId);
  const loops = [];
  // The loop starts at point a, runs the new line to point b, then on.
  for (const secondEntry of entriesLeaving(shape, edge.b, edgeId)) {
    const thirdPoint = shape.entryEnds(secondEntry).end;
    if (thirdPoint === edge.a) continue;
    for (const thirdEntry of entriesLeaving(shape, thirdPoint, Math.abs(secondEntry))) {
      const fourthPoint = shape.entryEnds(thirdEntry).end;
      if (fourthPoint === edge.a) loops.push([edgeId, secondEntry, thirdEntry]);
      if (fourthPoint === edge.a || fourthPoint === edge.b) continue;
      for (const fourthEntry of entriesLeaving(shape, fourthPoint, Math.abs(thirdEntry))) {
        if (shape.entryEnds(fourthEntry).end === edge.a) loops.push([edgeId, secondEntry, thirdEntry, fourthEntry]);
      }
    }
  }
  return loops.filter((loop) => isSimpleLoop(shape, loop) && isBent(shape, loop) && !hasDiagonal(shape, loop));
}

// Entries that leave a point, along every line there except `exceptEdgeId`.
// Closed lines do not count. They are in the order of their line ids.
function entriesLeaving(shape, pointId, exceptEdgeId = null) {
  return shape
    .edgesAt(pointId)
    .filter((edgeId) => edgeId !== exceptEdgeId)
    .map((edgeId) => shape.edge(edgeId))
    .filter((edge) => edge.a !== edge.b)
    .map((edge) => (edge.a === pointId ? edge.id : -edge.id));
}

function isBent(shape, loop) {
  const path = loopPath(shape, loop);
  const plane = planeThrough(path);
  return plane !== null && !isOnPlane(path, plane);
}

function hasDiagonal(shape, loop) {
  if (loop.length !== PATCH_LOOP_LENGTH) return false;
  const [first, second, third, fourth] = shape.loopPoints(loop);
  return shape.edgesBetween(first, third).length > 0 || shape.edgesBetween(second, fourth).length > 0;
}

// ---------------------------------------------------------------------------
// Holes.

// If the loop lies inside a face, the face gets it as a hole, and a new face
// with the same fields and the same front fills the hole. Holes of the face
// that the loop goes round move to the new face. Returns the id of the new
// face, or null when the loop lies inside no face.
function fillAsHole(shape, loop) {
  const face = faceAround(shape, loop);
  if (!face) return null;
  const frame = faceFrame(shape, face);
  const filling = facingFrame(shape, [loop], frame)[0];
  const [outline, ...holes] = face.loops;
  const loopsOfEach = assignHoles(shape, [outline, filling], holes, frame);
  if (!loopsOfEach) return null;
  const [outerLoops, fillingLoops] = loopsOfEach;
  shape.updateFace(face.id, { loops: [...outerLoops, reversedLoop(filling)] });
  return shape.addFace({ ...faceFields(face), loops: fillingLoops });
}

// The flat face that a loop lies inside, or null. The whole loop must be on
// the face's plane, inside its outline and outside its holes, and must touch
// none of its lines. Of faces on top of each other, the smallest one counts.
function faceAround(shape, loop) {
  const path = loopPath(shape, loop);
  let best = null;
  let bestArea = Infinity;
  for (const face of shape.faces()) {
    const frame = faceFrame(shape, face);
    if (!frame || !isOnPlane([path, ...face.loops.map((other) => loopPath(shape, other))].flat(), frame)) continue;
    const flatLoop = flatPath(shape, loop, frame);
    const flatLoops = face.loops.map((other) => flatPath(shape, other, frame));
    const area = signedArea(flatLoops[0]);
    if (area >= bestArea || !runsInside([...flatLoop, flatLoop[0]], flatLoops)) continue;
    if (flatLoops.some((other) => loopsTouch(flatLoop, other))) continue;
    best = face;
    bestArea = area;
  }
  return best;
}

// Whether two flat loops that do not cross come within ON_SURFACE_TOLERANCE
// of each other. The closest spot is always at a point of one of them.
function loopsTouch(first, second) {
  const comesNear = (points, loop) =>
    points.some((point) => loop.some((start, index) => closestOnSegment(point, start, loop[(index + 1) % loop.length]).distance <= ON_SURFACE_TOLERANCE));
  return comesNear(first, second) || comesNear(second, first);
}

// Closes each hole that the line bounds, so the face around the hole no
// longer uses the line and keeps its id and fields. The face that fills the
// hole joins the face around it, and hands over its own holes. If several
// faces fill the hole, only the one at the line joins, and the hole shrinks
// to the others. With no face in the hole at the line, the whole hole goes.
export function closeHolesAlong(shape, edgeId) {
  for (const faceId of shape.facesUsingEdge(edgeId)) {
    if (!shape.hasFace(faceId)) continue;
    const { loops } = shape.face(faceId);
    const hole = loops.slice(1).find((loop) => loop.some((entry) => Math.abs(entry) === edgeId));
    if (!hole) continue;
    const entry = hole.find((other) => Math.abs(other) === edgeId);
    let joined = loops.filter((loop) => loop !== hole);
    for (const otherId of shape.facesUsingEdge(edgeId)) {
      const loopsTogether = otherId === faceId ? null : loopsWithFilling(shape, faceId, otherId, entry);
      if (!loopsTogether) continue;
      shape.removeFace(otherId);
      joined = loopsTogether;
      break;
    }
    shape.updateFace(faceId, { loops: joined });
  }
}

// The loops of a face joined with a face in its hole, where `entry` is an
// entry of that hole that both use. Null when the other face is not flat in
// the hole, such as a wall that stands on the line.
function loopsWithFilling(shape, faceId, fillingId, entry) {
  const outer = shape.face(faceId).loops;
  const frame = faceFrame(shape, shape.face(faceId));
  if (!frame || !isOnPlane(shape.face(fillingId).loops.flatMap((loop) => loopPath(shape, loop)), frame)) return null;
  // With the same front, faces on the two sides of a line use it in opposite directions.
  const inner = facingFrame(shape, shape.face(fillingId).loops, frame);
  if (!inner.flat().includes(-entry)) return null;
  // Lines that both faces use end up inside the joined face, so they leave
  // its loops. What is left of the loops that used them closes into new holes.
  const isShared = (others) => (other) => others.flat().includes(-other);
  if (outer[0].some(isShared(inner))) return null;
  const untouched = (loops, others) => loops.filter((loop) => !loop.some(isShared(others)));
  const leftOver = (loops, others) => loops.filter((loop) => loop.some(isShared(others))).flat().filter((other) => !isShared(others)(other));
  const holes = chainLoops(shape, [...leftOver(outer, inner), ...leftOver(inner, outer)]);
  return holes && [...untouched(outer, inner), ...untouched(inner, outer), ...holes];
}

// The closed loops that the entries make, or null when two of them start at
// one point, so that the way on is not clear.
function chainLoops(shape, entries) {
  const nextAt = new Map(entries.map((entry) => [shape.entryEnds(entry).start, entry]));
  if (nextAt.size !== entries.length) return null;
  const loops = [];
  while (nextAt.size) {
    const loop = [];
    let [pointId] = nextAt.keys();
    while (nextAt.has(pointId)) {
      const entry = nextAt.get(pointId);
      nextAt.delete(pointId);
      loop.push(entry);
      pointId = shape.entryEnds(entry).end;
    }
    loops.push(loop);
  }
  return loops;
}

// Whether the face fills a hole: its outline is a hole of another face.
export function fillsHole(shape, faceId) {
  const [outline] = shape.face(faceId).loops;
  const key = loopKey(outline);
  return shape
    .facesUsingEdge(Math.abs(outline[0]))
    .some((otherId) => otherId !== faceId && shape.face(otherId).loops.slice(1).some((hole) => loopKey(hole) === key));
}

// The loops of a face, turned so that its outline runs counterclockwise in
// the frame. The face then has the same front as the frame.
function facingFrame(shape, loops, frame) {
  return signedArea(flatPath(shape, loops[0], frame)) > 0 ? loops : loops.map(reversedLoop);
}

// ---------------------------------------------------------------------------
// Front and back.

// A new face uses each line in the opposite direction to the face already
// on it. With no face next to it, it fronts the way of the axis its normal
// is closest to, so a floor faces up and a wall faces +X or +Z.
function orientLikeNeighbors(shape, loop) {
  for (const entry of loop) {
    for (const faceId of shape.facesUsingEdge(Math.abs(entry))) {
      const uses = shape.face(faceId).loops.flat();
      if (uses.includes(entry)) return reversedLoop(loop);
      if (uses.includes(-entry)) return loop;
    }
  }
  const normal = newellNormal(loopPath(shape, loop));
  if (!normal) return loop;
  const largest = normal.reduce((best, value) => (Math.abs(value) > Math.abs(best) ? value : best));
  return largest < 0 ? reversedLoop(loop) : loop;
}

// For each closed surface that holds one of the faces, turns faces so that
// all of them agree, then turns the whole surface if it points inward. A
// surface is closed when each of its lines is used by exactly two faces.
// Faces with a loose side do not count, so a box that stands on an open
// sheet still points outward, and the sheet stays as it is.
export function orientClosedSurfaces(shape, faceIds) {
  const seen = new Set();
  for (const faceId of faceIds) {
    if (seen.has(faceId) || !shape.hasFace(faceId)) continue;
    const surface = surfaceOf(shape, faceId);
    surface.forEach((id) => seen.add(id));
    const waiting = withoutLooseFaces(shape, surface);
    while (waiting.size) {
      const [first] = waiting;
      const part = surfaceOf(shape, first, waiting);
      part.forEach((id) => waiting.delete(id));
      if (isClosed(shape, part)) orientOutward(shape, part);
    }
  }
}

// The faces that can be part of a closed surface, as a set in the order of
// `faceIds`. A face goes when one of its lines has no other face among those
// left. That can leave another face with such a line, so it repeats until no
// face goes. A face that runs along a line out and back closes that line itself.
function withoutLooseFaces(shape, faceIds) {
  const kept = new Set(faceIds);
  let removedOne = true;
  while (removedOne) {
    removedOne = false;
    const uses = faceUses([...kept].map((faceId) => shape.face(faceId)));
    for (const faceId of kept) {
      if (!edgeIdsOf(shape.face(faceId)).some((edgeId) => uses.get(edgeId) < SOLID_FACE_COUNT)) continue;
      kept.delete(faceId);
      removedOne = true;
    }
  }
  return kept;
}

// The part of the piece that makes a closed surface, as a piece, or null
// when no part does. Faces that cannot be part of one are stray. Lines and
// points that only stray faces use stay out too.
export function closedPart(shape, piece) {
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

// The faces joined to this one through shared lines, in id order. With
// `among`, only faces in that set count.
function surfaceOf(shape, faceId, among = null) {
  const found = new Set([faceId]);
  const waiting = [faceId];
  while (waiting.length) {
    for (const edgeId of edgeIdsOf(shape.face(waiting.pop()))) {
      for (const neighbor of shape.facesUsingEdge(edgeId)) {
        if (!found.has(neighbor) && (!among || among.has(neighbor))) {
          found.add(neighbor);
          waiting.push(neighbor);
        }
      }
    }
  }
  return [...found].sort(byNumber);
}

// Whether the faces make a closed surface: every line they use has two uses.
// This counts each use of a line, so a face that runs out and back along a
// line closes it by itself.
function isClosed(shape, surface) {
  const uses = faceUses(surface.map((faceId) => shape.face(faceId)));
  return [...uses.values()].every((count) => count === SOLID_FACE_COUNT);
}

// Picks which faces to turn: each face uses its shared lines opposite to its
// neighbor, starting from the face with the lowest id. If that leaves the
// surface pointing inward, every choice flips. A surface that cannot agree
// (like a Möbius strip) is left as it is.
function orientOutward(shape, surface) {
  const inSurface = new Set(surface);
  const flips = new Map([[surface[0], false]]);
  const waiting = [surface[0]];
  while (waiting.length) {
    const faceId = waiting.pop();
    const sign = flips.get(faceId) ? -1 : 1;
    for (const entry of shape.face(faceId).loops.flat()) {
      for (const neighbor of shape.facesUsingEdge(Math.abs(entry))) {
        if (neighbor === faceId || !inSurface.has(neighbor)) continue;
        const neighborUses = shape.face(neighbor).loops.flat().includes(entry) ? 1 : -1;
        const neighborFlip = neighborUses === sign;
        if (!flips.has(neighbor)) {
          flips.set(neighbor, neighborFlip);
          waiting.push(neighbor);
        } else if (flips.get(neighbor) !== neighborFlip) return;
      }
    }
  }
  const volume = surface.reduce((sum, faceId) => sum + (flips.get(faceId) ? -1 : 1) * faceVolume(shape, faceId), 0);
  for (const faceId of surface) {
    if (flips.get(faceId) !== volume < 0) turnFaceAround(shape, faceId);
  }
}

// The face's share of the volume inside a closed surface, from a fan of
// triangles over each sampled loop.
function faceVolume(shape, faceId) {
  let volume = 0;
  for (const loop of shape.face(faceId).loops) {
    const path = loopPath(shape, loop).map((point) => new Vector3(...point));
    for (let index = 1; index < path.length - 1; index++) {
      volume += path[0].dot(new Vector3().crossVectors(path[index], path[index + 1])) / TRIPLE_PRODUCT_PER_VOLUME;
    }
  }
  return volume;
}

// Reverses each loop and negates each entry, so the patch (0, 0) corner stays
// in place (see "Front and back" in docs/format-v3.md).
export function reversedLoop(loop) {
  return loop.map((entry) => -entry).reverse();
}

function turnFaceAround(shape, faceId) {
  shape.updateFace(faceId, { loops: shape.face(faceId).loops.map(reversedLoop) });
}

// ---------------------------------------------------------------------------
// Planes and loops.

// The plane of a face's outline: its average facing direction through the
// middle of its points. Null when the outline has no area.
export function facePlane(shape, faceId) {
  return planeThrough(loopPath(shape, shape.face(faceId).loops[0]));
}

// Whether every point is within ON_SURFACE_TOLERANCE of the plane.
export function isOnPlane(points, plane) {
  return points.every((point) => Math.abs(heightAbove(point, plane)) <= ON_SURFACE_TOLERANCE);
}

// A loop that can bound a face: enough entries to hold an area, no line
// twice and no point twice. A loop with a curved line must also not cross
// itself, judged on its best-fit plane. A loop of straight lines that meet
// only at their ends cannot cross itself in a way the walk would find.
export function isSimpleLoop(shape, loop) {
  if (!holdsArea(shape, loop)) return false;
  const edgeIds = new Set(loop.map(Math.abs));
  const points = new Set(shape.loopPoints(loop));
  if (edgeIds.size !== loop.length || points.size !== loop.length) return false;
  return !hasCurvedLine(shape, loop) || !crossesItself(shape, loop);
}

// Whether a loop has enough entries to hold an area.
export function holdsArea(shape, loop) {
  return loop.length >= (hasCurvedLine(shape, loop) ? MIN_CURVED_LOOP_LENGTH : MIN_LOOP_LENGTH);
}

function hasCurvedLine(shape, loop) {
  return loop.some((entry) => shape.edge(Math.abs(entry)).curve.type !== STRAIGHT_TYPE);
}

function crossesItself(shape, loop) {
  const path = loopPath(shape, loop);
  const plane = planeThrough(path);
  if (!plane) return true;
  const frame = planeFrame(plane.normal, plane.origin);
  return loopCrossesItself(path.map((point) => toFlat(point, frame)));
}

// The same set of lines, whatever the start or direction.
export function loopKey(loop) {
  return loop
    .map(Math.abs)
    .sort(byNumber)
    .join(',');
}

function planeThrough(path) {
  const normal = newellNormal(path);
  if (!normal) return null;
  const middle = path.reduce((sum, point) => sum.add(new Vector3(...point)), new Vector3()).divideScalar(path.length);
  return { normal, origin: middle.toArray() };
}

function faceFrame(shape, face) {
  const plane = facePlane(shape, face.id);
  return plane && planeFrame(plane.normal, plane.origin);
}

function flatEntry(shape, entry, frame) {
  return entryPath(shape, entry).map((point) => toFlat(point, frame));
}

function flatPath(shape, loop, frame) {
  return loopPath(shape, loop).map((point) => toFlat(point, frame));
}

// Entries of a loop from one place up to, not including, another, going
// round past the end.
function cyclicSlice(loop, from, to) {
  const entries = [];
  for (let index = from; index !== to; index = (index + 1) % loop.length) entries.push(loop[index]);
  return entries;
}

// Remembers each answer, so a walk tests each line against the plane once.
function rememberEach(answer) {
  const answers = new Map();
  return (key) => {
    if (!answers.has(key)) answers.set(key, answer(key));
    return answers.get(key);
  };
}

function midpoint(first, second) {
  return [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2];
}
