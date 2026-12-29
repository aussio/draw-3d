// Every change to the scene, as a function (scene, args). Each edit returns
// only what its caller needs. Edits never read settings: values such as
// `segments` and `detail` come in as arguments. Positions are in object space.
import { Quaternion, Vector3 } from 'three';
import { STRAIGHT_CURVE, curveInSpace, curvePoints, curves, isClosedPath, isGoodClosedCurve } from '../core/curves.js';
import { byNumber, closestOnSegment, distance, isOnPlane } from '../core/planar.js';
import { DETAIL_LIMIT, SEGMENTS_LIMIT } from '../core/settings.js';
import { ON_SURFACE_TOLERANCE, POINT_JOIN_DISTANCE, roundPosition } from '../core/tolerances.js';
import { linePoints, loopPath } from '../doc/linePath.js';
import { idNumber } from '../doc/scene.js';
import { EDGE_DEFAULTS, FACE_DEFAULTS, faceFields, facesAtPoint, otherEnd, removeUnused } from '../doc/shape.js';
import {
  closeHolesAlong,
  facesForNewEdge,
  fillFacesAround,
  fillsHole,
  holdsArea,
  isSimpleLoop,
  loopKey,
  orientClosedSurfaces,
  reversedLoop,
  withoutBackAndForth,
} from './faceFinding.js';
import { facePlane } from './facePlane.js';
import { closedInByDrawing, closedInByJoin, openLines, removeInsideFaces } from './insideFaces.js';
import { SOLID_FACE_COUNT } from './openings.js';

const NO_OFFSET = Object.freeze([0, 0, 0]);

// Box from three lines starts at a point with exactly this many lines that no
// face uses.
const BOX_LINE_COUNT = 3;
// Three unit directions whose triple product is below this are too flat to
// make a box. The old app used the same value.
const BOX_FLATNESS_LIMIT = 0.2;

// The file allows `segments` and `detail` from 1 up to their limit.
const LOWEST_COUNT = 1;

// ---------------------------------------------------------------------------
// Draw line.

// Draws one line. `start` and `end` are each { pointId } or { position }. A
// position reuses a point closer than POINT_JOIN_DISTANCE. A position that
// close to a line of the same object splits that line, and the two join there.
// With no objectId, the line goes into a new object with a new shape. A line
// over a line that already joins the same two points gives that line the new
// curve and keeps its id and faces. If an end has just split a line, or
// `replaces` is false, only a line that runs along the piece counts as over
// it, so an arc from a side back to that side is a new line. A line whose two ends are one point is closed, which
// only a closed path can be, such as a drawn circle. A closed line never
// replaces another; a flat one that does not cross itself becomes a face.
// A loop inside a face becomes a hole in it with a new face in the hole.
// Returns { objectId, edgeId }, or null for a line with no length or a
// closed line that is not a good closed path, which changes nothing.
export function drawLine(scene, args) {
  const { objectId = null, start, end, curve = EDGE_DEFAULTS.curve, segments = EDGE_DEFAULTS.segments, smooth = EDGE_DEFAULTS.smooth, detail = FACE_DEFAULTS.detail, replaces = true } = args;
  checkCount('segments', segments, SEGMENTS_LIMIT);
  checkCount('detail', detail, DETAIL_LIMIT);
  if (!curves[curve.type]) throw new Error(`curve type ${curve.type} does not exist`);
  const shape = objectId === null ? null : scene.shapeOfObject(objectId);
  const startEnd = resolveEnd(shape, start);
  const endEnd = resolveEnd(shape, end);
  const closed = isZeroLength(startEnd, endEnd);
  if (closed && !isGoodClosedCurve(curves[curve.type].round(curve), startEnd.position)) return null;
  const target = objectId === null ? newObject(scene) : { objectId, shape };
  const [a, b] = placeEnds(target.shape, startEnd, closed ? startEnd : endEnd);
  const positions = [a, b].map(target.shape.pointPosition);
  const drawnCurve = workingCurve(curves[curve.type].round(curve), ...positions);
  const hasSplitLine = startEnd.landing !== null || endEnd.landing !== null;
  const isOver = (edgeId) => (replaces && !hasSplitLine) || runsAlong(target.shape, edgeId, { curve: drawnCurve, positions, segments });
  const existing = closed ? [] : target.shape.edgesBetween(a, b).filter(isOver);
  if (existing.length) {
    const edgeId = existing[0];
    const runsBackward = target.shape.edge(edgeId).a !== a;
    target.shape.updateEdge(edgeId, { curve: runsBackward ? curves[drawnCurve.type].reversed(drawnCurve) : drawnCurve, segments });
    return { objectId: target.objectId, edgeId };
  }
  const edgeId = target.shape.addEdge({ a, b, curve: drawnCurve, segments, smooth });
  const openBefore = openLines(target.shape);
  const madeFaceIds = facesForNewEdge(target.shape, edgeId, { detail });
  if (madeFaceIds.length) removeFacesClosedInByDrawing(target.shape, madeFaceIds, openBefore);
  return { objectId: target.objectId, edgeId };
}

// Where one end of a new line goes, as { pointId, position, landing }: an
// existing point, or else a new point with pointId null. `landing` is where
// that new point splits a line, as { edgeId, t }, or null. This only looks,
// so a line that drawLine refuses changes nothing.
function resolveEnd(shape, end) {
  if (end.pointId !== undefined) {
    if (!shape) throw new Error('a line in a new object must start and end at positions, not points');
    shape.point(end.pointId);
    return { pointId: end.pointId, position: shape.pointPosition(end.pointId), landing: null };
  }
  const position = roundPosition(end.position);
  const near = shape ? closestWithin(shape.points(), position) : null;
  if (near !== null) return { pointId: near, position: shape.pointPosition(near), landing: null };
  const landing = shape ? closestLanding(shape, shape.edges(), position) : null;
  return { pointId: null, position: landing ? landing.position : position, landing };
}

// The points for the two resolved ends of a new line. It adds the new points
// and splits the lines that they land on. The same end twice gives one point.
function placeEnds(shape, startEnd, endEnd) {
  const place = ({ pointId, position, landing }) => {
    if (pointId !== null) return pointId;
    return landing ? splitEdge(shape, landing.edgeId, landing.t).pointId : shape.addPoint(position);
  };
  if (startEnd === endEnd) {
    const pointId = place(startEnd);
    return [pointId, pointId];
  }
  const onOneLine = startEnd.landing && startEnd.landing.edgeId === endEnd.landing?.edgeId;
  if (!onOneLine) return [place(startEnd), place(endEnd)];
  // The far end splits first. The first half keeps the line's id, so the near
  // end is on that half, at its share of the shorter length.
  const startIsNear = startEnd.landing.t < endEnd.landing.t;
  const [near, far] = startIsNear ? [startEnd, endEnd] : [endEnd, startEnd];
  const farId = place(far);
  const nearId = place({ ...near, landing: { ...near.landing, t: near.landing.t / far.landing.t } });
  return startIsNear ? [nearId, farId] : [farId, nearId];
}

// Whether a new line between the two ends of a line runs along that line all
// the way. The new line is { curve, positions, segments }.
function runsAlong(shape, edgeId, { curve, positions, segments }) {
  const edge = shape.edge(edgeId);
  const isOn = (points, onto, a, b) => {
    const table = curves[onto.type];
    return points.every((point) => distance(point, table.pointAt(onto, a, b, table.closestT(onto, a, b, point))) <= ON_SURFACE_TOLERANCE);
  };
  // A straight line has no points between its ends, so each is held against the other.
  return isOn(curvePoints(curve, ...positions, segments), edge.curve, shape.pointPosition(edge.a), shape.pointPosition(edge.b)) && isOn(linePoints(shape, edge), curve, ...positions);
}

function isZeroLength(first, second) {
  if (first.pointId !== null && first.pointId === second.pointId) return true;
  return distance(first.position, second.position) < POINT_JOIN_DISTANCE;
}

// After drawing makes faces, faces that the new faces close inside a solid
// go, in the same edit (see insideFaces.js). A new face that fills a hole goes
// too when the edit also built walls on the hole's lines: a box drawn on a
// face of a solid is part of that solid, with nothing between them.
function removeFacesClosedInByDrawing(shape, madeFaceIds, openBefore) {
  const filling = new Set(madeFaceIds.filter((faceId) => fillsHole(shape, faceId)));
  const closedIn = closedInByDrawing(shape, openBefore);
  removeInsideFaces(shape, {
    madeFaceIds: madeFaceIds.filter((faceId) => !filling.has(faceId)),
    closedIn: (faceId) => filling.has(faceId) || closedIn(faceId),
  });
}

// A new object for the first line: its shape takes an id first, then the object.
function newObject(scene) {
  const shape = scene.addShape();
  const objectId = scene.addObject({ shape: shape.id });
  return { objectId, shape };
}

// ---------------------------------------------------------------------------
// Erase.

// Erases faces, lines and points. A face goes alone, and its lines stay.
// Faces go first, so a line erased with them goes on to the faces left. A
// line between two faces on one plane joins the faces into one; any other
// face that uses an erased line goes with it. A face never goes with a line
// or a point of its hole: the hole closes, and the face is whole there again
// (see closeHolesAlong). Erasing any other point erases its lines and their
// faces with no join. Points that an erase leaves with no
// lines go too. An object left empty is removed, with its shape if no other
// object uses it. Erasing never splits an object; see `separate`.
export function erase(scene, { objectId, pointIds = [], edgeIds = [], faceIds = [] }) {
  const shape = scene.shapeOfObject(objectId);
  pointIds.forEach((pointId) => shape.point(pointId));
  edgeIds.forEach((edgeId) => shape.edge(edgeId));
  faceIds.forEach((faceId) => shape.face(faceId));
  new Set(faceIds).forEach((faceId) => shape.removeFace(faceId));
  const leftAlone = new Set();
  for (const edgeId of edgeIds) {
    if (shape.hasEdge(edgeId)) eraseEdge(shape, edgeId, leftAlone);
  }
  for (const pointId of pointIds) {
    if (shape.hasPoint(pointId)) erasePoint(shape, pointId, leftAlone);
  }
  removeUnused(shape, [], leftAlone);
  if (shape.isEmpty()) removeEmptyObject(scene, objectId, shape.id);
}

// Removes one line. `leftAlone` collects its end points, which may now have no lines.
function eraseEdge(shape, edgeId, leftAlone) {
  const edge = shape.edge(edgeId);
  closeHolesAlong(shape, edgeId);
  const faceIds = shape.facesUsingEdge(edgeId);
  const merged = faceIds.length === 2 ? mergedLoops(shape, edgeId, faceIds) : null;
  if (merged) {
    // The merged face keeps the lower id and its fields.
    shape.removeFace(faceIds[1]);
    shape.updateFace(faceIds[0], { loops: merged });
  } else {
    faceIds.forEach((faceId) => shape.removeFace(faceId));
  }
  shape.removeEdge(edgeId);
  leftAlone.add(edge.a);
  leftAlone.add(edge.b);
}

function erasePoint(shape, pointId, leftAlone) {
  for (const edgeId of shape.edgesAt(pointId)) {
    const edge = shape.edge(edgeId);
    closeHolesAlong(shape, edgeId);
    shape.facesUsingEdge(edgeId).forEach((faceId) => shape.removeFace(faceId));
    shape.removeEdge(edgeId);
    leftAlone.add(otherEnd(edge, pointId));
  }
  shape.removePoint(pointId);
}

// The loops of the face that two faces make without the line between them,
// or null when they must not join. They join only when each uses the line
// once in its outline, every point of both lies on the plane of the lower-id
// face, and the joined outline is a simple loop.
function mergedLoops(shape, edgeId, [lowerId, higherId]) {
  const lower = shape.face(lowerId);
  let higherLoops = shape.face(higherId).loops;
  if (!usesOnceInOutline(lower.loops, edgeId) || !usesOnceInOutline(higherLoops, edgeId)) return null;
  const plane = facePlane(shape, lowerId);
  if (!plane) return null;
  const allPoints = [...lower.loops, ...higherLoops].flatMap((loop) => loopPath(shape, loop));
  if (!isOnPlane(allPoints, plane)) return null;
  const lowerEntry = lower.loops[0].find((entry) => Math.abs(entry) === edgeId);
  // Faces that front opposite ways use the line in the same direction. The
  // higher one turns to match the lower one, whose front the merged face keeps.
  if (higherLoops[0].includes(lowerEntry)) higherLoops = higherLoops.map(reversedLoop);
  const lowerRun = rotateToEnd(lower.loops[0], lowerEntry);
  const higherRun = rotateToEnd(higherLoops[0], -lowerEntry);
  const outline = [...lowerRun.slice(0, -1), ...higherRun.slice(0, -1)];
  if (!isSimpleLoop(shape, outline)) return null;
  return [outline, ...lower.loops.slice(1), ...higherLoops.slice(1)];
}

function usesOnceInOutline(loops, edgeId) {
  const uses = loops.flat().filter((entry) => Math.abs(entry) === edgeId);
  return uses.length === 1 && loops[0].includes(uses[0]);
}

// The loop started just after `entry`, so `entry` comes last.
function rotateToEnd(loop, entry) {
  const index = loop.indexOf(entry);
  return [...loop.slice(index + 1), ...loop.slice(0, index + 1)];
}

function removeEmptyObject(scene, objectId, shapeId) {
  scene.removeObject(objectId);
  if (!scene.objectsUsingShape(shapeId).length) scene.removeShape(shapeId);
}

// ---------------------------------------------------------------------------
// Join points.

// Joins point `from` into point `into`. Lines and faces that used `from` use
// `into` instead. A line between the two goes, a line that now doubles
// another goes in favor of the one already at `into`, and a face left with
// too few points, or with the same outline as an older face, goes. New
// loops through `into` then become faces, with `detail` for 4-sided ones,
// except loops inside a closed solid (see fillFacesAround). Faces that the
// join closes inside a solid then go, by the same rule as drawing (see
// insideFaces.js), in the same edit.
export function joinPoints(scene, { objectId, from, into, detail = FACE_DEFAULTS.detail }) {
  checkCount('detail', detail, DETAIL_LIMIT);
  const shape = scene.shapeOfObject(objectId);
  const openBefore = openLines(shape);
  const firstNewId = shape.nextId;
  const replaced = joinPointsInShape(shape, from, into, detail);
  // A doubled line that went hands its place to the line it doubled.
  const openNow = new Set([...openBefore].map((edgeId) => (replaced.has(edgeId) ? replaced.get(edgeId) : edgeId)).filter((edgeId) => edgeId !== null));
  const madeFaceIds = shape
    .faces()
    .filter((face) => face.id >= firstNewId)
    .map((face) => face.id);
  removeFacesClosedInByDrawing(shape, madeFaceIds, openNow);
}

// Returns what replaced each removed id: `from` maps to `into`, a doubled
// line to the line it doubled, and a removed line or face to null.
function joinPointsInShape(shape, from, into, detail) {
  shape.point(from);
  shape.point(into);
  const replaced = new Map();
  if (from === into) return replaced;
  replaced.set(from, into);
  const facesBefore = facesAtPoint(shape, from);
  const doubled = new Map();
  for (const edgeId of shape.edgesAt(from)) {
    const edge = shape.edge(edgeId);
    const other = otherEnd(edge, from);
    // A closed line moves with its point as a whole.
    if (edge.a === edge.b) moveEnd(shape, edgeId, from, into);
    else if (other === into) replaced.set(edgeId, null);
    else {
      const twin = shape.edgesBetween(into, other)[0];
      if (twin !== undefined) {
        doubled.set(edgeId, twin);
        replaced.set(edgeId, twin);
      } else moveEnd(shape, edgeId, from, into);
    }
  }
  const keptFaces = facesBefore.filter((faceId) => rewireFace(shape, faceId, { from, into, replaced, doubled }));
  for (const edgeId of [...replaced.keys()].filter((id) => shape.hasEdge(id))) shape.removeEdge(edgeId);
  shape.removePoint(from);
  const survivors = keptFaces.filter((faceId) => !removeIfOlderTwin(shape, faceId, replaced));
  const added = shape.edgesAt(into).flatMap((edgeId) => fillFacesAround(shape, edgeId, { detail }));
  orientClosedSurfaces(shape, [...survivors, ...added]);
  return replaced;
}

// Moves one end of a line from one point to another. A curve that no longer
// fits its new ends becomes straight.
function moveEnd(shape, edgeId, from, into) {
  const edge = shape.edge(edgeId);
  const ends = edge.a === edge.b ? { a: into, b: into } : edge.a === from ? { a: into } : { b: into };
  shape.updateEdge(edgeId, ends);
  straightenIfBroken(shape, edgeId);
}

// Rewrites a face's loops after a join. A hole that no longer bounds an area
// goes, and so does the face when its outline no longer does, or when a loop
// touches itself. Returns whether the face stays.
function rewireFace(shape, faceId, { from, into, replaced, doubled }) {
  const atInto = (pointId) => (pointId === from ? into : pointId);
  const rewire = (entry) => {
    const edgeId = Math.abs(entry);
    if (replaced.get(edgeId) === null) return [];
    if (!doubled.has(edgeId)) return [entry];
    const twin = doubled.get(edgeId);
    const start = atInto(shape.entryEnds(entry).start);
    return [shape.edge(twin).a === start ? twin : -twin];
  };
  const loops = shape
    .face(faceId)
    .loops.map((loop) => loop.flatMap(rewire))
    .filter((loop, index) => index === 0 || holdsArea(shape, withoutBackAndForth(loop)));
  if (!loops.every((loop) => isSimpleLoop(shape, loop) && connects(shape, loop))) {
    shape.removeFace(faceId);
    replaced.set(faceId, null);
    return false;
  }
  shape.updateFace(faceId, { loops });
  return true;
}

function connects(shape, loop) {
  return loop.every((entry, index) => shape.entryEnds(entry).end === shape.entryEnds(loop[(index + 1) % loop.length]).start);
}

// A face whose outline now matches an older face's outline goes, so the
// older face wins. Returns whether it went.
function removeIfOlderTwin(shape, faceId, replaced) {
  const key = loopKey(shape.face(faceId).loops[0]);
  const older = shape.faces().some((face) => face.id < faceId && loopKey(face.loops[0]) === key);
  if (!older) return false;
  shape.removeFace(faceId);
  replaced.set(faceId, null);
  return true;
}

// ---------------------------------------------------------------------------
// Move points.

// Moves points to new positions, each rounded to the file's 6 decimals. An
// open path stretches with its moved ends, and a closed path moves with its
// point. A path that no longer fits its moved ends becomes straight. `moves` is a
// list of { pointId, position }.
export function movePoints(scene, { objectId, moves }) {
  const shape = scene.shapeOfObject(objectId);
  moves.forEach(({ pointId }) => shape.point(pointId));
  for (const { pointId, position } of moves) shape.movePoint(pointId, position);
  const edgeIds = new Set(moves.flatMap(({ pointId }) => shape.edgesAt(pointId)));
  [...edgeIds].sort(byNumber).forEach((edgeId) => straightenIfBroken(shape, edgeId));
}

// Moves points to `offset` from the places in `points`, a list of
// { pointId, position }. Both are in world space. Repeated calls with the same
// `points` do not add up.
export function offsetPoints(scene, { objectId, points, offset }) {
  const space = scene.space(objectId);
  const moves = points.map(({ pointId, position }) => ({ pointId, position: space.toObject(position.map((value, axis) => value + offset[axis])) }));
  movePoints(scene, { objectId, moves });
}

// Turns points about `center` by `angle` radians round `axis`, a unit
// direction, and moves them to `scale` times as far from it. The lines between
// them turn and scale too, so a flat face stays flat. `start` is from
// `pointsWithCurves`, and every call works from it, so repeated calls with the
// same `start` do not add up. All of it is in object space.
export function turnAndScalePoints(scene, { objectId, start, center, axis, angle = 0, scale = 1 }) {
  if (!(scale > 0)) throw new Error(`the scale must be above 0, not ${scale}`);
  const shape = scene.shapeOfObject(objectId);
  const rotation = angle ? new Quaternion().setFromAxisAngle(new Vector3(...axis), angle) : new Quaternion();
  const middle = new Vector3(...center);
  const turnedSpot = (position) => new Vector3(...position).sub(middle).applyQuaternion(rotation).multiplyScalar(scale).add(middle).toArray();
  const turn = (direction) => new Vector3(...direction).applyQuaternion(rotation).toArray();
  movePoints(scene, { objectId, moves: start.points.map(({ pointId, position }) => ({ pointId, position: turnedSpot(position) })) });
  for (const { edgeId, curve } of start.curves) {
    shape.updateEdge(edgeId, { curve: curveInSpace(curve, turn, scale) });
    straightenIfBroken(shape, edgeId);
  }
}

// ---------------------------------------------------------------------------
// Split line.

// Splits a line in two at t (0 < t < 1) along its curve. The first half
// keeps the line's id and the second half gets a new one. Both keep the
// curve, `segments`, `smooth` and extras, and faces that used the
// line use both halves. A closed line splits into two lines between its
// point and the new one. Returns { pointId } for the new point.
export function splitLine(scene, { objectId, edgeId, t }) {
  if (!(t > 0 && t < 1)) throw new Error(`a line splits at a t above 0 and below 1, not at ${t}`);
  const { pointId } = splitEdge(scene.shapeOfObject(objectId), edgeId, t);
  return { pointId };
}

// Splits a line of a shape at t. Returns { pointId, secondId }: the new
// point and the line that runs from it to the old end b.
function splitEdge(shape, edgeId, t) {
  const edge = shape.edge(edgeId);
  const a = shape.pointPosition(edge.a);
  const b = shape.pointPosition(edge.b);
  const table = curves[edge.curve.type];
  const pointId = shape.addPoint(table.pointAt(edge.curve, a, b, t));
  const middle = shape.pointPosition(pointId);
  const firstCurve = workingCurve(table.piece(edge.curve, a, b, 0, t), a, middle);
  const secondCurve = workingCurve(table.piece(edge.curve, a, b, t, 1), middle, b);
  shape.updateEdge(edgeId, { b: pointId, curve: firstCurve });
  const secondId = shape.addEdge({ a: pointId, b: edge.b, curve: secondCurve, segments: edge.segments, smooth: edge.smooth, extras: edge.extras });
  const halves = (entry) => {
    if (entry === edgeId) return [edgeId, secondId];
    if (entry === -edgeId) return [-secondId, -edgeId];
    return [entry];
  };
  for (const faceId of shape.facesUsingEdge(edgeId)) {
    shape.updateFace(faceId, { loops: shape.face(faceId).loops.map((loop) => loop.flatMap(halves)) });
  }
  return { pointId, secondId };
}

// ---------------------------------------------------------------------------
// Box from three lines.

// If the point is the corner of three lines that each end at a point with no
// other line, and the lines point in three clearly different directions,
// adds the other 9 lines of the box and its faces. Each new line copies the
// drawn line it runs alongside, wobble included. Lines of a face do not count,
// so the corner can be on a side or a corner of a solid. Returns whether it
// made a box.
export function boxFromThreeLines(scene, { objectId, pointId, detail = FACE_DEFAULTS.detail }) {
  checkCount('detail', detail, DETAIL_LIMIT);
  const shape = scene.shapeOfObject(objectId);
  const edgeIds = shape.edgesAt(pointId).filter((edgeId) => !shape.facesUsingEdge(edgeId).length);
  if (edgeIds.length !== BOX_LINE_COUNT) return false;
  const ends = edgeIds.map((edgeId) => otherEnd(shape.edge(edgeId), pointId));
  if (ends.some((end) => shape.edgesAt(end).length !== 1)) return false;
  const corner = new Vector3(...shape.pointPosition(pointId));
  const directions = ends.map((end) => new Vector3(...shape.pointPosition(end)).sub(corner).normalize());
  if (Math.abs(directions[0].dot(new Vector3().crossVectors(directions[1], directions[2]))) < BOX_FLATNESS_LIMIT) return false;
  // Each drawn line as it runs away from the corner.
  const styles = new Map(edgeIds.map((edgeId, index) => [ends[index], styleFrom(shape.edge(edgeId), pointId)]));
  const [a, b, c] = ends;
  const [atA, atB, atC] = ends.map((end) => new Vector3(...shape.pointPosition(end)).sub(corner));
  const cornerAt = (...offsets) => shape.addPoint(offsets.reduce((sum, offset) => sum.add(offset), corner.clone()).toArray());
  const ab = cornerAt(atA, atB);
  const ac = cornerAt(atA, atC);
  const bc = cornerAt(atB, atC);
  const abc = cornerAt(atA, atB, atC);
  const copies = [[a, ab, b], [b, ab, a], [a, ac, c], [c, ac, a], [b, bc, c], [c, bc, b], [ab, abc, c], [ac, abc, b], [bc, abc, a]];
  const added = copies.map(([start, end, like]) => {
    const style = styles.get(like);
    const curve = workingCurve(style.curve, shape.pointPosition(start), shape.pointPosition(end));
    return shape.addEdge({ a: start, b: end, curve, segments: style.segments, smooth: style.smooth });
  });
  // Faces wait until every line exists, so each face finds all four sides.
  const openBefore = openLines(shape);
  const madeFaceIds = added.flatMap((edgeId) => facesForNewEdge(shape, edgeId, { detail }));
  const sides = [[pointId, a, ab, b], [pointId, a, ac, c], [pointId, b, bc, c], [a, ab, abc, ac], [b, ab, abc, bc], [c, ac, abc, bc]];
  madeFaceIds.push(...fillMissingSides(shape, sides, detail));
  const leftFaceIds = madeFaceIds.filter((faceId) => shape.hasFace(faceId));
  if (leftFaceIds.length) removeFacesClosedInByDrawing(shape, leftFaceIds, openBefore);
  return true;
}

// boxFromThreeLines at the end of the line where it can make a box. Returns
// whether it made one.
export function boxFromLine(scene, { objectId, edgeId, detail }) {
  const edge = scene.shapeOfObject(objectId).edge(edgeId);
  return boxFromThreeLines(scene, { objectId, pointId: edge.a, detail }) || boxFromThreeLines(scene, { objectId, pointId: edge.b, detail });
}

// A side of the box gets no face from the search around its lines when an
// older line runs from the corner into that side, as when the box stands half
// on a face and half past it. This adds those faces. `sides` holds the four
// points of each side, in order around it. Returns the ids of the new faces.
function fillMissingSides(shape, sides, detail) {
  const missing = sides
    .map((points) => points.map((start, index) => {
      const [edgeId] = shape.edgesBetween(start, points[(index + 1) % points.length]);
      return shape.edge(edgeId).a === start ? edgeId : -edgeId;
    }))
    .filter((loop) => {
      const facesOnLines = loop.map((entry) => shape.facesUsingEdge(Math.abs(entry)));
      const isFilled = facesOnLines[0].some((faceId) => facesOnLines.every((faceIds) => faceIds.includes(faceId)));
      return !isFilled && facesOnLines.every((faceIds) => faceIds.length < SOLID_FACE_COUNT);
    });
  const faceIds = missing.map((loop) => shape.addFace({ loops: [loop], detail }));
  orientClosedSurfaces(shape, faceIds);
  return faceIds;
}

function styleFrom(edge, pointId) {
  const curve = edge.a === pointId ? edge.curve : curves[edge.curve.type].reversed(edge.curve);
  return { curve, segments: edge.segments, smooth: edge.smooth };
}

// ---------------------------------------------------------------------------
// Insert scene data.

// Adds the objects and shapes of plain model data, such as a library tile or
// a dropped file. An incoming id whose number the scene has already handed
// out gets a new one; other ids stay. Point, line and face ids stay, because
// they are local to their shape. `offset` moves every incoming object.
// Returns { objectIds } in the order the data lists the objects.
export function insertSceneData(scene, { model, offset = NO_OFFSET }) {
  const shapes = model.shapes ?? [];
  const objects = model.objects ?? [];
  const renamed = newIdsForClashes(scene, [...shapes, ...objects].map((item) => item.id));
  // Materials are not supported yet, so there are none to merge. When they
  // land, an incoming material that matches one in the scene maps to it here.
  for (const shape of shapes) scene.addShape({ ...structuredClone(shape), id: renamed.get(shape.id) });
  const objectIds = objects.map((object) => {
    const transform = { ...object.transform, translation: addOffset(object.transform?.translation ?? NO_OFFSET, offset) };
    const shape = object.shape === undefined || object.shape === null ? null : renamed.get(object.shape);
    return scene.addObject({ ...structuredClone(object), id: renamed.get(object.id), shape, transform });
  });
  return { objectIds };
}

// The id each incoming id gets. An id clashes when its number is below the
// scene's nextId, because ids are never used again, even after an erase.
// Kept ids raise the counter first; clashing ids then take new numbers in the
// order of their old numbers, so the same insert always gives the same ids.
function newIdsForClashes(scene, ids) {
  const clashes = (id) => idNumber(id) < scene.nextId;
  const kept = ids.filter((id) => !clashes(id));
  let next = Math.max(scene.nextId, ...kept.map((id) => idNumber(id) + 1));
  const renamed = new Map(kept.map((id) => [id, id]));
  const clashing = ids.filter(clashes).sort((first, second) => idNumber(first) - idNumber(second));
  for (const id of clashing) renamed.set(id, `${id[0]}${next++}`);
  return renamed;
}

function addOffset(translation, offset) {
  return roundPosition(translation.map((value, axis) => value + offset[axis]));
}

// ---------------------------------------------------------------------------
// Join objects.

// Joins objects into the first one listed. Each other object's points, lines
// and faces move into its shape, through world space, with new ids. Points
// that land within POINT_JOIN_DISTANCE of an older point join it. A point
// of one object that lands that close to the middle of another object's
// line splits the line there, and the faces that use the line take the
// point into their loops. Faces that the join closes inside a solid then go
// (see insideFaces.js). The other objects and their shapes go. Returns
// { objectId, moved }: for each old object, a map from its old ids to
// { objectId, id }, or to null for an item that the join removed.
export function joinObjects(scene, { objectIds, detail = FACE_DEFAULTS.detail }) {
  checkCount('detail', detail, DETAIL_LIMIT);
  const [objectId, ...others] = [...new Set(objectIds)];
  checkOwnShapes(scene, [objectId, ...others]);
  const shape = scene.shapeOfObject(objectId);
  const join = createJoinRecord(shape, objectId);
  const copied = new Map();
  for (const otherId of others) {
    const ids = copyInto(scene, otherId, objectId);
    copied.set(otherId, ids);
    for (const newId of ids.values()) join.owners.set(newId, new Set([otherId]));
    const otherShapeId = scene.object(otherId).shape;
    scene.removeObject(otherId);
    scene.removeShape(otherShapeId);
  }
  weldNewPoints(shape, join, detail);
  splitLinesAtPoints(shape, join, detail);
  removeFacesClosedInByJoin(shape, join);
  const moved = new Map();
  for (const [otherId, ids] of copied) {
    const follow = (id) => {
      while (join.replaced.has(id)) {
        id = join.replaced.get(id);
        if (id === null) return null;
      }
      return { objectId, id };
    };
    moved.set(otherId, new Map([...ids].map(([oldId, newId]) => [oldId, follow(newId)])));
  }
  return { objectId, moved };
}

// What a join keeps track of. `owners` maps each point, line and face id to
// the objects it came from: a point that a weld joins stands for both.
// `replaced` maps each removed id to the id that took its place, or to null.
// Ids from `firstNewId` up are new in the first object's shape.
function createJoinRecord(shape, objectId) {
  const owners = new Map();
  for (const item of [...shape.points(), ...shape.edges(), ...shape.faces()]) owners.set(item.id, new Set([objectId]));
  const replaced = new Map();
  const record = (changes) => {
    changes.forEach((value, key) => {
      replaced.set(key, value);
      if (value === null || !owners.has(key)) return;
      owners.set(value, new Set([...(owners.get(value) ?? []), ...owners.get(key)]));
    });
  };
  return { owners, replaced, record, firstNewId: shape.nextId };
}

// joinObjects and separate move items between shapes, which is only safe when each
// object has a shape of its own.
function checkOwnShapes(scene, objectIds) {
  for (const objectId of objectIds) {
    const shapeId = scene.shapeOfObject(objectId).id;
    const users = scene.objectsUsingShape(shapeId);
    if (users.length > 1) throw new Error(`object ${objectId} shares shape ${shapeId} with ${users.filter((id) => id !== objectId).join(', ')}`);
  }
}

// Copies every item of one object's shape into another's, in id order.
// Returns a map from old ids to new ids.
function copyInto(scene, fromObjectId, intoObjectId) {
  const source = scene.shapeOfObject(fromObjectId);
  const target = scene.shapeOfObject(intoObjectId);
  const fromSpace = scene.space(fromObjectId);
  const intoSpace = scene.space(intoObjectId);
  const position = (point) => intoSpace.toObject(fromSpace.toWorld(point));
  const direction = (vector) => intoSpace.directionToObject(fromSpace.directionToWorld(vector));
  // Scale is the same on every axis, so one number gives the length change.
  const scale = scene.object(fromObjectId).transform.scale[0] / scene.object(intoObjectId).transform.scale[0];
  const ids = new Map();
  for (const point of source.points()) ids.set(point.id, target.addPoint(position(point.position)));
  for (const edge of source.edges()) {
    const { id, a, b, curve, ...fields } = edge;
    ids.set(id, target.addEdge({ ...structuredClone(fields), a: ids.get(a), b: ids.get(b), curve: curveInSpace(curve, direction, scale) }));
  }
  for (const face of source.faces()) {
    const loops = face.loops.map((loop) => loop.map((entry) => Math.sign(entry) * ids.get(Math.abs(entry))));
    ids.set(face.id, target.addFace({ ...faceFields(face), loops }));
  }
  return ids;
}

// Joins each point with an id from `firstNewId` up into the closest older
// point within POINT_JOIN_DISTANCE.
function weldNewPoints(shape, join, detail) {
  const newPoints = shape.points().filter((point) => point.id >= join.firstNewId);
  for (const point of newPoints) {
    if (!shape.hasPoint(point.id)) continue;
    const older = shape.points().filter((other) => other.id < point.id);
    const into = closestWithin(older, point.position);
    if (into !== null) join.record(joinPointsInShape(shape, point.id, into, detail));
  }
}

// Splits each line where a point of another object lands in its middle,
// closer than POINT_JOIN_DISTANCE. joinObjects treats a point that close to a line
// the same way as a point that close to another point: as touching. Snapping
// puts a point on a line to within the 6-decimal rounding, far inside this
// distance, while a point that the user set apart from a line by eye sits
// much farther away. The split point and the landed point then join. An
// older point stays where it is, so the first object's points never move.
function splitLinesAtPoints(shape, join, detail) {
  for (const point of shape.points()) {
    let pointId = point.id;
    if (!shape.hasPoint(pointId)) continue;
    for (let hit = lineThrough(shape, pointId, join); hit; hit = lineThrough(shape, pointId, join)) {
      pointId = splitAtPoint(shape, pointId, hit, join, detail);
    }
  }
}

// The closest line from another object that runs within POINT_JOIN_DISTANCE
// of the point, away from both its ends, as { edgeId, t }. Null when none.
function lineThrough(shape, pointId, join) {
  const pointOwners = join.owners.get(pointId) ?? new Set();
  const candidates = shape.edges().filter((edge) => {
    if (edge.a === pointId || edge.b === pointId) return false;
    const lineOwners = join.owners.get(edge.id) ?? new Set();
    return [...pointOwners].some((owner) => !lineOwners.has(owner));
  });
  return closestLanding(shape, candidates, shape.pointPosition(pointId));
}

// Where a position lands on the closest of these lines, as { edgeId, t,
// distance, position }, or null when it lands on none (see landingOn). On a
// tie the first line in the list wins.
function closestLanding(shape, edges, position) {
  let best = null;
  for (const edge of edges) {
    const hit = landingOn(shape, edge, position);
    if (hit && (!best || hit.distance < best.distance)) best = { edgeId: edge.id, ...hit };
  }
  return best;
}

// Where a position lands on a line's curve, as { t, distance, position }, when
// it is within POINT_JOIN_DISTANCE of the curve and of neither end. Else null.
// The position in the answer is the spot on the curve, where a new point goes.
function landingOn(shape, edge, position) {
  const a = shape.pointPosition(edge.a);
  const b = shape.pointPosition(edge.b);
  if (distance(position, a) < POINT_JOIN_DISTANCE || distance(position, b) < POINT_JOIN_DISTANCE) return null;
  // A curve stays within its reach of the straight line, so a point
  // farther than that cannot be on it.
  if (closestOnSegment(position, a, b).distance >= reachOf(edge.curve, a, b) + POINT_JOIN_DISTANCE) return null;
  const table = curves[edge.curve.type];
  const t = table.closestT(edge.curve, a, b, position);
  if (!(t > 0 && t < 1)) return null;
  const spot = table.pointAt(edge.curve, a, b, t);
  const gap = distance(position, spot);
  return gap < POINT_JOIN_DISTANCE ? { t, distance: gap, position: roundPosition(spot) } : null;
}

// The farthest a curve gets from the straight line between its ends: 0 for
// a straight line. Open path points are fractions of the line's length;
// closed path points are meters from its point.
function reachOf(curve, a, b) {
  if (!curve.points) return 0;
  if (isClosedPath(curve)) return Math.max(0, ...curve.points.map(([x, y]) => Math.hypot(x, y)));
  const outside = (along) => Math.max(0, -along, along - 1);
  return Math.max(0, ...curve.points.map(([along, side]) => Math.hypot(outside(along), side))) * distance(a, b);
}

// Splits the line and joins the split point with the landed point. Returns
// the id of the point that stays.
function splitAtPoint(shape, pointId, { edgeId, t }, join, detail) {
  const lineOwners = join.owners.get(edgeId) ?? new Set();
  const { pointId: splitId, secondId } = splitEdge(shape, edgeId, t);
  join.owners.set(splitId, new Set(lineOwners));
  join.owners.set(secondId, new Set(lineOwners));
  const keepLanded = pointId < join.firstNewId;
  const [from, into] = keepLanded ? [splitId, pointId] : [pointId, splitId];
  join.record(joinPointsInShape(shape, from, into, detail));
  return into;
}

// Faces that the join closed inside a solid go. A face the join made, by
// closing a loop at a weld, has no owner, and it stays.
function removeFacesClosedInByJoin(shape, join) {
  const ownerOf = (faceId) => (join.owners.has(faceId) ? [...join.owners.get(faceId)][0] : null);
  const madeFaceIds = shape
    .faces()
    .filter((face) => !join.owners.has(face.id))
    .map((face) => face.id);
  const removed = removeInsideFaces(shape, { madeFaceIds, closedIn: closedInByJoin(shape, ownerOf) });
  removed.forEach((faceId) => join.replaced.set(faceId, null));
}

// The id of the closest point within POINT_JOIN_DISTANCE, or null. On a tie
// the first point in the list wins.
function closestWithin(points, position) {
  let best = null;
  let bestDistance = POINT_JOIN_DISTANCE;
  for (const point of points) {
    const gap = distance(point.position, position);
    if (gap < bestDistance) {
      best = point.id;
      bestDistance = gap;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Separate.

// Moves each loose piece of an object into an object of its own. The piece
// with the lowest point id stays. Each other piece gets a new shape that
// keeps its point, line and face ids, and a new object with the same name,
// transform and extras. With `edgeId`, only the piece that holds that line
// moves, and only when the object has another piece ("Make new object").
// Returns { objectIds }, the old object first, and `moved`, a map from each
// moved id to { objectId, id }.
export function separate(scene, { objectId, edgeId = null }) {
  checkOwnShapes(scene, [objectId]);
  const shape = scene.shapeOfObject(objectId);
  if (edgeId !== null) shape.edge(edgeId);
  const object = scene.object(objectId);
  const objectIds = [objectId];
  const moved = new Map();
  for (const piece of piecesToMove(shape.connectedPieces(), edgeId)) {
    const data = takePiece(shape, piece);
    const pieceShape = scene.addShape({ name: shape.name, extras: shape.toData().extras, ...data });
    const pieceObjectId = scene.addObject({ name: object.name, shape: pieceShape.id, transform: object.transform, extras: structuredClone(object.extras) });
    objectIds.push(pieceObjectId);
    for (const id of [...piece.pointIds, ...piece.edgeIds, ...piece.faceIds]) moved.set(id, { objectId: pieceObjectId, id });
  }
  return { objectIds, moved };
}

function piecesToMove(pieces, edgeId) {
  if (edgeId === null) return pieces.slice(1);
  if (pieces.length < 2) return [];
  return pieces.filter((piece) => piece.edgeIds.includes(edgeId));
}

// Removes a piece from the shape and returns its items as plain shape data.
function takePiece(shape, piece) {
  const data = {
    points: piece.pointIds.map((id) => structuredClone(shape.point(id))),
    edges: piece.edgeIds.map((id) => structuredClone(shape.edge(id))),
    faces: piece.faceIds.map((id) => structuredClone(shape.face(id))),
  };
  piece.faceIds.forEach((id) => shape.removeFace(id));
  piece.edgeIds.forEach((id) => shape.removeEdge(id));
  piece.pointIds.forEach((id) => shape.removePoint(id));
  return data;
}

// ---------------------------------------------------------------------------
// Shared helpers.

// The curve, or a straight line when the curve breaks a rule for these ends
// (for example, an open path whose ends have come together).
function workingCurve(curve, a, b) {
  return curves[curve.type].check(curve, a, b) ? STRAIGHT_CURVE : curve;
}

function straightenIfBroken(shape, edgeId) {
  const edge = shape.edge(edgeId);
  const curve = workingCurve(edge.curve, shape.pointPosition(edge.a), shape.pointPosition(edge.b));
  if (curve !== edge.curve) shape.updateEdge(edgeId, { curve });
}

function checkCount(name, value, limit) {
  if (!Number.isInteger(value) || value < LOWEST_COUNT || value > limit) {
    throw new Error(`${name} must be a whole number from ${LOWEST_COUNT} to ${limit}, not ${value}`);
  }
}
