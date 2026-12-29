// The line that new faces get between two of their corners: a whole old line, a
// part of an old line, a straight line, or a bent line through the points.
import { Vector3 } from 'three';
import { STRAIGHT_CURVE, STROKE_POINT_LIMIT, curvePoints, curves, isClosedPath } from '../core/curves.js';
import { follows, isStraight, pathLength, placeOnPath, stretch } from '../core/paths.js';
import { byNumber, distance, mix, positiveModulo } from '../core/planar.js';
import { SEGMENTS_LIMIT } from '../core/settings.js';
import { pathFromWorldPoints } from '../core/strokeFit.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE, POINT_JOIN_DISTANCE } from '../core/tolerances.js';
import { linePoints } from '../doc/linePath.js';
import { EDGE_DEFAULTS } from '../doc/shape.js';
import { boxAround } from './measure.js';

// A piece of a line shorter than this share of the line counts as no piece.
const MIN_PIECE_SHARE = 1e-6;
// Rounded points can make a part of a line this much of one straight piece
// longer than it is. That adds no piece, so half of 32 pieces stays 16.
const PIECE_COUNT_SLACK = 0.01;
// Beside a face that bends a little, a line can stray from its own path by up
// to this many times the bend.
export const BEND_SLACK_FACTOR = 2;

// What lineOfChain needs of each old line, worked out once for all chains:
// the edge, its path, and the box that holds every spot on the path.
export function oldLines(shape, edges) {
  return edges.map((edge) => {
    const path = linePoints(shape, edge);
    const box = boxAround(path).expandByScalar(ON_SURFACE_TOLERANCE);
    return { edge, path, box };
  });
}

// The line that runs through a chain of positions, as { edgeId, forward } for
// an old line that stays, or as { fields } for a new one. `forward` says
// whether the chain runs from the old line's `a` to its `b`. Null when no one
// line does, because a line lies in one plane. The caller then splits the
// chain. A chain that ends where it starts can only be an old closed line.
//   lines  the old lines that the chain can follow, from oldLines
//   chain  { positions, pointIds, faces }: the old point at each end or null,
//          and the faces on its two sides (see resultFaces in faces.js)
export function lineOfChain(shape, lines, { positions, pointIds, faces }) {
  const slack = BEND_SLACK_FACTOR * Math.max(...faces.map((face) => face.bend));
  const whole = lines.find((line) => coversWholeEdge(line, pointIds, positions, slack));
  if (whole) return { edgeId: whole.edge.id, forward: runsForward(whole.edge, pointIds[0], positions, whole.path) };
  if (distance(positions[0], positions[positions.length - 1]) === 0) return null;
  const oldPiece = oldEdgePiece(shape, lines, positions, slack);
  if (oldPiece) return oldPiece;
  if (isStraight(positions)) return newLine(STRAIGHT_CURVE, EDGE_DEFAULTS.segments);
  return lineOnBentFace(positions, faces, slack) ?? bentLine(positions);
}

// Across a face that bends a little, such as one with hand-drawn sides, the
// solid has a line that follows each small bend. A flat wall then takes a
// straight line, and a bent wall takes its own line on a flat slope. Null
// when no such face is there, or the line bends more than the face.
function lineOnBentFace(positions, faces, slack) {
  if (!slack) return null;
  const wall = faces.find((face) => face.sheet);
  if (!wall) return isStraight(positions, slack) ? newLine(STRAIGHT_CURVE, EDGE_DEFAULTS.segments) : null;
  const sloped = onSlope(positions, new Vector3(...wall.direction));
  return sloped.every((position, index) => distance(position, positions[index]) < slack) ? bentLine(sloped) : null;
}

// The positions moved along `direction` onto the slope that holds the
// straight line between the two ends and runs level across it.
function onSlope(positions, direction) {
  const start = new Vector3(...positions[0]);
  const chord = new Vector3(...positions[positions.length - 1]).sub(start);
  const rise = chord.dot(direction);
  const level = chord.clone().addScaledVector(direction, -rise);
  if (level.lengthSq() < NEAR_ZERO) return positions;
  return positions.map((position) => {
    const offset = new Vector3(...position).sub(start);
    const wanted = (rise * offset.dot(level)) / level.lengthSq();
    return new Vector3(...position).addScaledVector(direction, wanted - offset.dot(direction)).toArray();
  });
}

// The new line through positions on the plane with this normal, as { fields },
// or null when no line has enough pieces. Positions that end where they start
// make a closed line.
export function lineThrough(positions, normal) {
  return isStraight(positions) ? newLine(STRAIGHT_CURVE, EDGE_DEFAULTS.segments) : bentLine(positions, normal);
}

// A drawn line through the positions, with the fewest pieces that keep every
// position on it, or null when they do not lie in one plane.
function bentLine(positions, normal = planeNormal(positions)) {
  const [a, b] = [positions[0], positions[positions.length - 1]];
  if (!normal) return null;
  const inside = positions.slice(1, -1);
  // A closed line has no distance between its ends, so it keeps every bend.
  const tolerance = POINT_JOIN_DISTANCE / (distance(a, b) || Infinity);
  const curve = pathFromWorldPoints(inside, a, b, { normal, tolerance, maximumPoints: STROKE_POINT_LIMIT });
  if (curve.type === STRAIGHT_CURVE.type) return null;
  const segments = segmentsThrough(curve, positions, curve.points.length + 1);
  return segments && newLine(curve, segments);
}

// The fewest pieces, from `fewest` up, that take the curve through every
// position, or null when no number does. The bends of a curve are not at
// equal lengths, so too few pieces cut them off.
function segmentsThrough(curve, positions, fewest) {
  const [a, b] = [positions[0], positions[positions.length - 1]];
  for (let segments = fewest; segments <= SEGMENTS_LIMIT; segments++) if (follows(positions, curvePoints(curve, a, b, segments))) return segments;
  return null;
}

// The direction out of the plane that holds both ends and the position
// farthest from the straight line between them, or null when the ends are
// one spot. `bentLine` finds out whether the others lie in it.
function planeNormal(positions) {
  const start = new Vector3(...positions[0]);
  const chord = new Vector3(...positions[positions.length - 1]).sub(start);
  if (chord.length() < POINT_JOIN_DISTANCE) return null;
  const crosses = positions.map((position) => new Vector3(...position).sub(start).cross(chord));
  return crosses.reduce((best, cross) => (cross.lengthSq() > best.lengthSq() ? cross : best)).toArray();
}

function newLine(curve, segments) {
  return { fields: { curve, segments, smooth: false } };
}

// --- old lines ------------------------------------------------------------------

function coversWholeEdge({ edge, path }, [startPoint, endPoint], positions, slack) {
  const sameEnds = (edge.a === startPoint && edge.b === endPoint) || (edge.a === endPoint && edge.b === startPoint);
  return sameEnds && runsAlongPath(positions, path, slack);
}

// Whether positions that cover a whole old line run it from `a` to `b`. A
// closed line starts and ends at one point, so there the first position after
// it says which way: it is nearer to the start of the path than the last one.
function runsForward(edge, startPoint, positions, path) {
  if (edge.a !== edge.b) return edge.a === startPoint;
  return placeOnPath(positions[1], path) < placeOnPath(positions[positions.length - 2], path);
}

// The box rules out almost every old line. Without it, a cut on a shape with
// hundreds of lines can take a minute.
function oldEdgePiece(shape, lines, positions, slack) {
  const ends = [positions[0], positions[positions.length - 1]].map((position) => new Vector3(...position));
  for (const { edge, path, box } of lines) {
    if (!ends.every((end) => box.containsPoint(end))) continue;
    if (!runsAlongPart(positions, path, edge.a === edge.b, slack)) continue;
    const a = shape.pointPosition(edge.a);
    const b = shape.pointPosition(edge.b);
    const curve = edge.a === edge.b ? closedCurvePiece(edge.curve, a, positions) : curvePiece(edge.curve, a, b, positions[0], positions[positions.length - 1]);
    if (curve) return { fields: { curve, segments: pieceSegments(curve, positions, { edge, path }), smooth: edge.smooth } };
  }
  return null;
}

// How many pieces a part of an old line gets. It starts at one piece for each
// straight side between bends, but at no more than its share of the old line's
// pieces, because a line drawn by hand has more bends than it shows. The count
// goes up when the pieces miss a position. A start at 1 is too low: all the
// bends of a small curve can be within the tolerance, so each cut flattens it.
function pieceSegments(curve, positions, { edge, path }) {
  const sides = (curve.points?.length ?? 0) + 1;
  const share = Math.ceil((edge.segments * pathLength(positions)) / pathLength(path) - PIECE_COUNT_SLACK);
  return segmentsThrough(curve, positions, Math.max(1, Math.min(sides, share))) ?? edge.segments;
}

// Whether the positions lie on a path, and the path runs along them. The
// second part keeps a straight line between two spots on a bent line from
// counting as that bent line. Beside a face that bends a little, Manifold
// leaves out points of the line, so there the path can stray by `slack`.
function runsAlongPath(positions, path, slack) {
  return follows(positions, path) && follows(path, positions, Math.max(ON_SURFACE_TOLERANCE, slack));
}

// Whether the positions follow a path all the way from where they start on it
// to where they end. A closed path goes two ways round between two spots.
function runsAlongPart(positions, path, closed, slack) {
  const [from, to] = [placeOnPath(positions[0], path), placeOnPath(positions[positions.length - 1], path)].sort(byNumber);
  const last = path.length - 1;
  const parts = [stretch(path, from, to)];
  if (closed) parts.push([...stretch(path, to, last), ...stretch(path, 0, from).slice(1)]);
  return parts.some((part) => runsAlongPath(positions, part, slack));
}

// The part of a curve from a to b that runs from `from` to `to`, as a curve
// from `from` to `to`, or null when the two spots are one. A piece of a
// stroke with none of its bend points inside comes back as a straight line,
// so the piece turns around through its own curve type.
function curvePiece(curve = STRAIGHT_CURVE, a, b, from, to) {
  const table = curves[curve.type];
  const startT = table.closestT(curve, a, b, from);
  const endT = table.closestT(curve, a, b, to);
  if (Math.abs(endT - startT) < MIN_PIECE_SHARE) return null;
  const forward = table.piece(curve, a, b, Math.min(startT, endT), Math.max(startT, endT));
  const piece = startT < endT ? forward : curves[forward.type].reversed(forward);
  return curves[piece.type].check(piece, from, to) ? STRAIGHT_CURVE : piece;
}

// The part of a closed line that a chain runs along, as a curve from the
// chain's start to its end, or null when it has no length. A closed line
// goes both ways round from one spot to another, so a spot in the middle of
// the chain says which way. Its start point sits at both t = 0 and t = 1,
// so the turns are counted round the loop.
function closedCurvePiece(curve, a, positions) {
  if (!isClosedPath(curve)) return null;
  const table = curves[curve.type];
  const from = positions[0];
  const to = positions[positions.length - 1];
  const middleIndex = Math.floor(positions.length / 2);
  const middle = positions.length > 2 ? positions[middleIndex] : mix(from, to, 1 / 2);
  const startT = table.closestT(curve, a, a, from);
  const endT = table.closestT(curve, a, a, to);
  const middleT = table.closestT(curve, a, a, middle);
  const roundTrip = (t) => positiveModulo(t - startT, 1);
  if (roundTrip(endT) < MIN_PIECE_SHARE || roundTrip(endT) > 1 - MIN_PIECE_SHARE) return null;
  const forward = roundTrip(middleT) < roundTrip(endT);
  const backward = forward ? null : table.piece(curve, a, a, endT, startT);
  const piece = forward ? table.piece(curve, a, a, startT, endT) : curves[backward.type].reversed(backward);
  return curves[piece.type].check(piece, from, to) ? STRAIGHT_CURVE : piece;
}
