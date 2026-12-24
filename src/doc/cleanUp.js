// Clean up: tidies one object after cuts. It welds points that sit almost on
// top of each other, joins two lines that run on in one straight line, and
// folds away spikes and faces with no area, and removes walls left inside a
// closed solid. It never merges two faces, never removes a line that a face
// still needs, and never joins curved lines.
import { Vector3 } from 'three';
import { curves } from '../core/curves.js';
import { closestOnSegment } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE, POINT_JOIN_DISTANCE } from '../core/tolerances.js';
import { loopKey, loopPath } from './faceFinding.js';
import { removeInsideFaces } from './insideFaces.js';

// Two straight lines run on in one direction, or turn straight back, when
// the cosine of the angle between them is above this, or below its negative.
// It is a turn of about 2.5 degrees.
const SAME_DIRECTION_COSINE = 0.999;
// A loop needs at least this many lines to hold an area.
const MIN_LOOP_LENGTH = 3;
// A spare point has exactly this many lines.
const SPARE_POINT_LINES = 2;
// Every line of a closed solid has exactly this many faces.
const SOLID_LINE_FACES = 2;
// Each round of steps either changes the shape or ends the clean up. The cap
// stops a loop if two steps ever undo each other's work.
const MAX_ROUNDS = 100;
// A point is on a line, for folding a spike or removing a spare point, when
// it is closer than the weld distance plus this, and never less than
// ON_SURFACE_TOLERANCE. Cuts leave slivers a hair wider than the weld
// distance, because the solid math and the 6-decimal rounding each add a
// little. Half a millimeter more catches those, so the Clean up button's
// limit at 1 mm is 1.5 mm. The extra stays the same at large weld
// distances, so a point never moves much farther than the user chose. With
// Cut's own small weld distance the limit stays at ON_SURFACE_TOLERANCE, so
// Cut stays strict.
const ON_LINE_SLACK = ON_SURFACE_TOLERANCE / 2;

// Cleans up one object, as one edit. Points closer than `weldDistance` weld
// into the older point. With `pointIds`, only those points and the lines and
// faces between them take part. Cut uses this for the piece it just cut.
// `onWeld(from, into)`, if given, hears each weld, for the preview.
// Returns how many points, lines and faces went, and whether anything changed.
export function cleanUp(scene, { objectId, weldDistance = POINT_JOIN_DISTANCE, pointIds = null, onWeld = null }) {
  if (!(weldDistance >= 0)) throw new Error(`the weld distance must be 0 or more, not ${weldDistance}`);
  const shape = scene.shapeOfObject(objectId);
  if (pointIds) pointIds.forEach((pointId) => shape.point(pointId));
  const scope = pointIds ? new Set(pointIds) : null;
  const inScope = (pointId) => !scope || scope.has(pointId);
  // A point this close to a line is on it.
  const onLineDistance = Math.max(weldDistance + ON_LINE_SLACK, ON_SURFACE_TOLERANCE);
  // A face this thin has no area. Each step moves points by up to the weld
  // distance, or by up to onLineDistance onto a line.
  const work = {
    shape,
    weldDistance,
    inScope,
    onWeld,
    onLineDistance,
    flatWidth: Math.max(weldDistance, onLineDistance),
    linesWithFaces: new Set(shape.edges().filter((edge) => shape.facesUsingEdge(edge.id).length).map((edge) => edge.id)),
    pointsWithLines: new Set(shape.points().filter((point) => shape.edgesAt(point.id).length).map((point) => point.id)),
  };
  const before = countsOf(shape);
  let changed = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let changedThisRound = false;
    for (const step of STEPS) changedThisRound = step(work) || changedThisRound;
    if (!changedThisRound) break;
    changed = true;
  }
  const after = countsOf(shape);
  return { points: before.points - after.points, lines: before.lines - after.lines, faces: before.faces - after.faces, changed };
}

function countsOf(shape) {
  return { points: shape.points().length, lines: shape.edges().length, faces: shape.faces().length };
}

// ---------------------------------------------------------------------------
// Weld points.

// Welds each point into the closest older point that is closer than the
// weld distance. The older point stays where it is.
function weldPoints(work) {
  const { shape, weldDistance, inScope } = work;
  if (weldDistance <= 0) return false;
  const grid = pointGrid(shape.points().filter((point) => inScope(point.id)), weldDistance);
  let changed = false;
  for (const point of shape.points()) {
    if (!shape.hasPoint(point.id) || !inScope(point.id)) continue;
    const into = closestOlderPoint(shape, grid, point, weldDistance);
    if (into !== null && weld(work, point.id, into)) changed = true;
  }
  return changed;
}

// Points sorted into cubes one weld distance wide, so a search looks only
// at the 27 cubes around a point.
function pointGrid(points, cellSize) {
  const grid = new Map();
  for (const point of points) {
    const key = cellOf(point.position, cellSize).join(',');
    grid.set(key, [...(grid.get(key) ?? []), point.id]);
  }
  return { cells: grid, cellSize };
}

function cellOf(position, cellSize) {
  return position.map((value) => Math.floor(value / cellSize));
}

function closestOlderPoint(shape, grid, point, weldDistance) {
  const [x, y, z] = cellOf(point.position, grid.cellSize);
  let best = null;
  let bestDistance = weldDistance;
  for (const dx of [-1, 0, 1]) {
    for (const dy of [-1, 0, 1]) {
      for (const dz of [-1, 0, 1]) {
        for (const otherId of grid.cells.get(`${x + dx},${y + dy},${z + dz}`) ?? []) {
          if (otherId >= point.id || !shape.hasPoint(otherId)) continue;
          const gap = distance(shape.pointPosition(otherId), point.position);
          if (gap < bestDistance || (gap === bestDistance && best !== null && otherId < best)) {
            best = otherId;
            bestDistance = gap;
          }
        }
      }
    }
  }
  return best;
}

// Welds point `from` into point `into`, or does nothing and returns false
// when the weld is not safe. A line between the two goes. A line that now
// runs beside another line between the same two points joins it, unless
// that would crowd the line (see crowdsLine). Both must be straight. A
// curved line only has its end moved, and the weld stops if its curve no
// longer fits.
function weld(work, from, into) {
  const { shape } = work;
  const between = [];
  const moved = [];
  const doubled = new Map();
  const lineTo = new Map();
  for (const edgeId of shape.edgesAt(into)) {
    const other = otherEnd(shape.edge(edgeId), into);
    if (other !== from && !lineTo.has(other)) lineTo.set(other, edgeId);
  }
  for (const edgeId of shape.edgesAt(from)) {
    const edge = shape.edge(edgeId);
    // A closed line, such as a drawn circle, keeps its point.
    if (edge.a === edge.b) return false;
    const other = otherEnd(edge, from);
    const twin = lineTo.get(other);
    if (other === into) {
      if (!isStraight(edge)) return false;
      between.push(edgeId);
    } else if (twin !== undefined) {
      if (!isStraight(edge) || !isStraight(shape.edge(twin))) return false;
      doubled.set(edgeId, twin);
    } else {
      if (!curveFits(shape, edge, from, into)) return false;
      moved.push(edgeId);
      lineTo.set(other, edgeId);
    }
  }
  const atInto = (pointId) => (pointId === from ? into : pointId);
  const endsAfter = (edgeId) => {
    const edge = shape.edge(edgeId);
    return { a: atInto(edge.a), b: atInto(edge.b) };
  };
  const rewrite = (entry) => {
    const edgeId = Math.abs(entry);
    if (between.includes(edgeId)) return [];
    if (!doubled.has(edgeId)) return [entry];
    const twin = doubled.get(edgeId);
    return [signedEntry(endsAfter(twin), twin, atInto(shape.entryEnds(entry).start))];
  };
  const faceIds = facesAtPoint(shape, from);
  let plan = planFaces(work, faceIds, rewrite, endsAfter);
  // Two lines that would crowd one line with faces stay two lines, and the
  // newer one only has its end moved. Then the faces are planned again.
  let crowded = plan ? crowdedTwins(shape, doubled, plan) : [];
  while (crowded.length) {
    crowded.forEach((edgeId) => {
      doubled.delete(edgeId);
      moved.push(edgeId);
    });
    plan = planFaces(work, faceIds, rewrite, endsAfter);
    crowded = plan ? crowdedTwins(shape, doubled, plan) : [];
  }
  if (!plan) return false;
  for (const edgeId of moved) shape.updateEdge(edgeId, shape.edge(edgeId).a === from ? { a: into } : { b: into });
  applyFaces(shape, plan);
  [...between, ...doubled.keys()].forEach((edgeId) => shape.removeEdge(edgeId));
  shape.removePoint(from);
  work.onWeld?.(from, into);
  return true;
}

// Whether a line's curve still fits once its end moves from one point to another.
function curveFits(shape, edge, from, into) {
  if (isStraight(edge)) return true;
  const position = (pointId) => shape.pointPosition(pointId === from ? into : pointId);
  return !curves[edge.curve.type].check(edge.curve, position(edge.a), position(edge.b));
}

// The lines in `doubled` (each newer line and the older line it would join)
// whose join would crowd the older line. See crowdsLine.
function crowdedTwins(shape, doubled, plan) {
  return [...doubled].filter(([edgeId, twin]) => crowdsLine(shape, edgeId, twin, plan)).map(([edgeId]) => edgeId);
}

// Whether joining line `edgeId` into line `twin`, with the faces as `plan`
// leaves them, would give `twin` more than 2 faces, and more than either
// line has now. Two lines with 2 faces each that run between the same two
// points belong to two parts of the surface that only touch there. As one
// line with 4 faces, they would no longer bound a closed solid, and the
// walls around them could not go.
function crowdsLine(shape, edgeId, twin, plan) {
  const most = Math.max(SOLID_LINE_FACES, shape.facesUsingEdge(edgeId).length, shape.facesUsingEdge(twin).length);
  return facesUsingAfter(shape, twin, plan) > most;
}

// How many faces use a line once `plan` is applied.
function facesUsingAfter(shape, edgeId, { removals, updates }) {
  const loopsAfter = new Map(updates.map(({ faceId, loops }) => [faceId, loops]));
  const faceIds = new Set([...shape.facesUsingEdge(edgeId), ...loopsAfter.keys()]);
  return [...faceIds].filter(
    (faceId) => !removals.includes(faceId) && (loopsAfter.get(faceId) ?? shape.face(faceId).loops).flat().some((entry) => Math.abs(entry) === edgeId),
  ).length;
}

// ---------------------------------------------------------------------------
// Join doubled lines.

// Two straight lines between the same two points are one line. The newer
// one joins the older one, and faces use the older one in its place, unless
// that would crowd the older one (see crowdsLine).
function joinDoubledLines(work) {
  const { shape, inScope } = work;
  let changed = false;
  for (const edge of shape.edges()) {
    if (!shape.hasEdge(edge.id) || !isStraight(edge) || edge.a === edge.b || !inScope(edge.a) || !inScope(edge.b)) continue;
    const older = shape.edgesBetween(edge.a, edge.b).find((edgeId) => edgeId < edge.id && isStraight(shape.edge(edgeId)));
    if (older === undefined) continue;
    // A loose line that runs beside another line stays, because the user drew it.
    const faceIds = shape.facesUsingEdge(edge.id);
    if (!faceIds.length) continue;
    const keep = shape.edge(older);
    const rewrite = (entry) => (Math.abs(entry) === edge.id ? [signedEntry(keep, older, shape.entryEnds(entry).start)] : [entry]);
    const plan = planFaces(work, faceIds, rewrite, (edgeId) => shape.edge(edgeId));
    if (!plan || crowdsLine(shape, edge.id, older, plan)) continue;
    applyFaces(shape, plan);
    shape.removeEdge(edge.id);
    changed = true;
  }
  return changed;
}

// ---------------------------------------------------------------------------
// Remove spare points.

// A point with only two straight lines, which run on in one straight line,
// and which every face uses both of, is spare. The two lines become one: the
// older line keeps its id and reaches to the far end of the newer one.
function removeSparePoints(work) {
  const { shape, inScope } = work;
  let changed = false;
  for (const point of shape.points()) {
    if (!shape.hasPoint(point.id) || !inScope(point.id)) continue;
    if (removeSparePoint(work, point.id)) changed = true;
  }
  return changed;
}

function removeSparePoint(work, pointId) {
  const { shape } = work;
  const edgeIds = shape.edgesAt(pointId);
  if (edgeIds.length !== SPARE_POINT_LINES) return false;
  const [keep, drop] = edgeIds.map((edgeId) => shape.edge(edgeId));
  if (!isStraight(keep) || !isStraight(drop) || keep.smooth !== drop.smooth) return false;
  const near = otherEnd(keep, pointId);
  const far = otherEnd(drop, pointId);
  if (near === far || !inScope(work, near) || !inScope(work, far)) return false;
  if (!runsOnInOneLine(shape.pointPosition(near), shape.pointPosition(pointId), shape.pointPosition(far), work.onLineDistance)) return false;
  const faceIds = shape.facesUsingEdge(keep.id);
  if (!faceIds.length || faceIds.join() !== shape.facesUsingEdge(drop.id).join()) return false;
  if (!faceIds.every((faceId) => usesOnce(shape.face(faceId), keep.id) && usesOnce(shape.face(faceId), drop.id))) return false;
  const keptEnds = keep.a === pointId ? { a: far, b: keep.b } : { a: keep.a, b: far };
  const endsAfter = (edgeId) => (edgeId === keep.id ? keptEnds : shape.edge(edgeId));
  // The two entries sit side by side, so the joined entry replaces the
  // first of them and the second goes.
  const rewrite = (entry) => {
    if (Math.abs(entry) === drop.id) return [];
    if (Math.abs(entry) !== keep.id) return [entry];
    const runStart = shape.entryEnds(entry).start === pointId ? far : near;
    return [signedEntry(keptEnds, keep.id, runStart)];
  };
  const plan = planFaces(work, faceIds, rewrite, endsAfter);
  if (!plan) return false;
  shape.updateEdge(keep.id, keptEnds);
  applyFaces(shape, plan);
  shape.removeEdge(drop.id);
  shape.removePoint(pointId);
  return true;
}

// Whether the middle point sits on the straight line between the other two,
// within `onLineDistance`, between them, with the line not bending there.
function runsOnInOneLine(start, middle, end, onLineDistance) {
  const closest = closestOnSegment(middle, start, end);
  if (!(closest.t > 0 && closest.t < 1) || closest.distance > onLineDistance) return false;
  return directionCosine(start, middle, end) >= SAME_DIRECTION_COSINE;
}

// ---------------------------------------------------------------------------
// Fold away spikes.

// A spike is a place where a face's loop runs out along a straight line and
// straight back. A loop that runs out and back along the same line loses
// both entries. A loop that runs out along a long line and back along a
// shorter one, so the shorter one ends on the long one, folds: the long line
// is cut short at that end, and the shorter line takes over the rest of its
// run in every face. The loop then runs out and back along the same line,
// and loses both entries. A face that is all spike has no area and goes.
function foldSpikes(work) {
  const { shape, inScope } = work;
  let changed = false;
  for (const face of shape.faces()) {
    if (!shape.hasFace(face.id) || !face.loops.flat().every((entry) => inScope(shape.entryEnds(entry).start))) continue;
    const same = planFaces(work, [face.id], (entry) => [entry], (edgeId) => shape.edge(edgeId));
    if (same?.removals.length || same?.updates.length) {
      applyFaces(shape, same);
      changed = true;
      continue;
    }
    if (foldOneSpike(work, face.id)) changed = true;
  }
  return changed;
}

function foldOneSpike(work, faceId) {
  const { shape } = work;
  for (const loop of shape.face(faceId).loops) {
    for (let index = 0; index < loop.length; index++) {
      const incoming = loop[index];
      const outgoing = loop[(index + 1) % loop.length];
      if (foldAt(work, faceId, incoming, outgoing)) return true;
    }
  }
  return false;
}

// The loop runs from `start` along `incoming` to the tip, then along
// `outgoing` to `end`. The longer of the two lines folds at the far end of
// the shorter one.
function foldAt(work, faceId, incoming, outgoing) {
  const { shape } = work;
  const inLine = shape.edge(Math.abs(incoming));
  const outLine = shape.edge(Math.abs(outgoing));
  if (inLine.id === outLine.id || !isStraight(inLine) || !isStraight(outLine)) return false;
  const start = shape.entryEnds(incoming).start;
  const tip = shape.entryEnds(incoming).end;
  const end = shape.entryEnds(outgoing).end;
  if (start === end) return false;
  const [startPosition, tipPosition, endPosition] = [start, tip, end].map((pointId) => shape.pointPosition(pointId));
  if (directionCosine(startPosition, tipPosition, endPosition) > -SAME_DIRECTION_COSINE) return false;
  const inLength = distance(startPosition, tipPosition);
  const outLength = distance(tipPosition, endPosition);
  if (inLength > outLength) return foldLine(work, faceId, inLine, tip, end, outLine);
  return foldLine(work, faceId, outLine, tip, start, inLine);
}

// Cuts `long` short where it passes the point `at`: its end at `tip` moves
// to `at`, and every face that used it runs along `short` (from `tip` to
// `at`) for the rest. `at` must sit inside `long`, on its straight line.
function foldLine(work, faceId, long, tip, at, short) {
  const { shape } = work;
  const other = otherEnd(long, tip);
  const closest = closestOnSegment(shape.pointPosition(at), shape.pointPosition(other), shape.pointPosition(tip));
  if (!(closest.t > 0 && closest.t < 1) || closest.distance > work.onLineDistance) return false;
  const faceIds = shape.facesUsingEdge(long.id);
  // Another face that already passes through `at` would touch itself there.
  if (faceIds.some((id) => id !== faceId && shape.face(id).loops.some((loop) => shape.loopPoints(loop).includes(at)))) return false;
  const cutEnds = long.a === tip ? { a: at, b: long.b } : { a: long.a, b: at };
  const endsAfter = (edgeId) => (edgeId === long.id ? cutEnds : shape.edge(edgeId));
  const rewrite = (entry) => {
    if (Math.abs(entry) !== long.id) return [entry];
    const { start } = shape.entryEnds(entry);
    const toTip = signedEntry(short, short.id, at);
    const fromTip = signedEntry(short, short.id, tip);
    // A run toward the tip now ends along `short`. A run from the tip now
    // starts along `short`.
    return start === tip ? [fromTip, signedEntry(cutEnds, long.id, at)] : [signedEntry(cutEnds, long.id, other), toTip];
  };
  const plan = planFaces(work, faceIds, rewrite, endsAfter);
  if (!plan) return false;
  shape.updateEdge(long.id, cutEnds);
  applyFaces(shape, plan);
  return true;
}

// ---------------------------------------------------------------------------
// Inside walls.

// Faces left inside a closed solid go, with the same safe rule that Join
// and drawing use (see insideFaces.js): every line of a removed face keeps
// at least 2 faces, and the faces around them must make a closed solid, or
// nothing goes. Unlike Join and drawing, any face can go, whatever edit
// made it, as long as all its points take part in the clean up.
function removeInsideWalls(work) {
  const { shape, inScope } = work;
  const takesPart = (faceId) => shape.face(faceId).loops.every((loop) => shape.loopPoints(loop).every(inScope));
  return removeInsideFaces(shape, { closedIn: takesPart }).length > 0;
}

// ---------------------------------------------------------------------------
// Leftovers.

// Lines that bounded a face before the clean up and bound none now go, and
// then points that had lines and have none. A loose line that the user drew
// never bounded a face, so it stays. This runs in each round, because a
// point with a leftover line has one line too many to be a spare point.
function removeLeftovers(work) {
  const { shape, inScope, linesWithFaces, pointsWithLines } = work;
  let changed = false;
  for (const edge of shape.edges()) {
    if (!linesWithFaces.has(edge.id) || shape.facesUsingEdge(edge.id).length || !inScope(edge.a) || !inScope(edge.b)) continue;
    shape.removeEdge(edge.id);
    changed = true;
  }
  for (const point of shape.points()) {
    if (!pointsWithLines.has(point.id) || shape.edgesAt(point.id).length || !inScope(point.id)) continue;
    shape.removePoint(point.id);
    changed = true;
  }
  return changed;
}

// ---------------------------------------------------------------------------
// Face loops after a change.

// What happens to each face when `rewrite` turns each loop entry into a
// list of entries and lines take the ends that `endsAfter` gives. Spikes
// along one line fold away. A face whose outline has fewer than 3 lines
// left goes, and so does such a hole. Returns { removals, updates }, or
// null when the change is not safe: a face with area would go, a loop would
// touch itself, or two faces would share one outline.
function planFaces(work, faceIds, rewrite, endsAfter) {
  const { shape, flatWidth } = work;
  const removals = [];
  const updates = [];
  for (const faceId of faceIds) {
    const face = shape.face(faceId);
    const loops = [];
    let gone = false;
    for (const [index, loop] of face.loops.entries()) {
      const rewritten = withoutSpikes(loop.flatMap(rewrite));
      if (rewritten.length < MIN_LOOP_LENGTH) {
        if (!hasNoArea(shape, loop, flatWidth)) return null;
        if (index === 0) gone = true;
        continue;
      }
      if (!isSimple(rewritten, endsAfter)) return null;
      loops.push(rewritten);
    }
    if (gone) removals.push(faceId);
    else if (JSON.stringify(loops) !== JSON.stringify(face.loops)) updates.push({ faceId, loops });
  }
  if (makesTwins(shape, removals, updates)) return null;
  return { removals, updates };
}

function applyFaces(shape, { removals, updates }) {
  removals.forEach((faceId) => shape.removeFace(faceId));
  updates.forEach(({ faceId, loops }) => shape.updateFace(faceId, { loops }));
}

// The loop without entries that run along a line and straight back along it.
function withoutSpikes(loop) {
  const kept = [];
  for (const entry of loop) {
    if (kept.length && kept[kept.length - 1] === -entry) kept.pop();
    else kept.push(entry);
  }
  while (kept.length > 1 && kept[0] === -kept[kept.length - 1]) {
    kept.shift();
    kept.pop();
  }
  return kept;
}

// A loop that can bound a face: each entry starts where the one before it
// ends, and no line or point comes twice.
function isSimple(loop, endsAfter) {
  const runs = loop.map((entry) => {
    const ends = endsAfter(Math.abs(entry));
    return entry > 0 ? { start: ends.a, end: ends.b } : { start: ends.b, end: ends.a };
  });
  const connects = runs.every((run, index) => run.end === runs[(index + 1) % runs.length].start);
  return connects && new Set(loop.map(Math.abs)).size === loop.length && new Set(runs.map((run) => run.start)).size === loop.length;
}

// Whether a face would end up with the same outline as another face.
function makesTwins(shape, removals, updates) {
  const newOutline = new Map(updates.map(({ faceId, loops }) => [faceId, loops[0]]));
  const keys = new Set();
  for (const face of shape.faces()) {
    if (removals.includes(face.id)) continue;
    const key = loopKey(newOutline.get(face.id) ?? face.loops[0]);
    if (keys.has(key)) return true;
    keys.add(key);
  }
  return false;
}

// A loop has no area when it is thinner than `flatWidth`. Its area is at
// most `flatWidth` times half its length all the way round.
function hasNoArea(shape, loop, flatWidth) {
  const path = loopPath(shape, loop);
  const areaVector = new Vector3();
  let length = 0;
  path.forEach((position, index) => {
    const next = path[(index + 1) % path.length];
    areaVector.add(new Vector3().crossVectors(new Vector3(...position), new Vector3(...next)));
    length += distance(position, next);
  });
  return areaVector.length() / 2 <= (flatWidth * length) / 2;
}

// ---------------------------------------------------------------------------
// Shared helpers.

const STEPS = [weldPoints, joinDoubledLines, foldSpikes, removeInsideWalls, removeLeftovers, removeSparePoints];

function facesAtPoint(shape, pointId) {
  return [...new Set(shape.edgesAt(pointId).flatMap((edgeId) => shape.facesUsingEdge(edgeId)))].sort(byNumber);
}

// The entry that runs along the line with these ends, starting at `start`.
function signedEntry(ends, edgeId, start) {
  return ends.a === start ? edgeId : -edgeId;
}

function usesOnce(face, edgeId) {
  return face.loops.flat().filter((entry) => Math.abs(entry) === edgeId).length === 1;
}

function inScope(work, pointId) {
  return work.inScope(pointId);
}

function isStraight(edge) {
  return edge.curve.type === 'line';
}

function otherEnd(edge, pointId) {
  return edge.a === pointId ? edge.b : edge.a;
}

// The cosine of the turn at `middle`, from the run start-to-middle to the
// run middle-to-end: 1 runs straight on, -1 turns straight back.
function directionCosine(start, middle, end) {
  const incoming = new Vector3(...middle).sub(new Vector3(...start));
  const outgoing = new Vector3(...end).sub(new Vector3(...middle));
  const lengths = incoming.length() * outgoing.length();
  return lengths === 0 ? 0 : incoming.dot(outgoing) / lengths;
}

function distance(first, second) {
  return Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2]);
}

function byNumber(first, second) {
  return first - second;
}
