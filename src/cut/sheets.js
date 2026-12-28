// Bent faces that run straight in one direction, such as half of a tube: a
// drawn line pushed straight along. Such a face is a sheet, { points,
// direction }: the line, and the direction it is pushed in. Rolled out flat,
// a spot on it is [along, height]: how far along the line, and how high in
// the direction.
//
// The screen draws a bent face right only when it has 4 sides, so this file
// also splits a sheet into such parts after a cut.
import { Vector3 } from 'three';
import { closestOnSegment, flatDistance, mix, planeFrame, pointInLoops, toFlat } from '../core/planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE, POINT_JOIN_DISTANCE, SAME_DIRECTION_COSINE, roundPosition } from '../core/tolerances.js';
import { entryPath } from '../doc/linePath.js';
import { byNumber } from '../doc/shape.js';
import { isPatch } from '../mesh/meshing.js';
import { distanceToLine, loopSides, pathSides, samePath, walkAreas } from './areas.js';

// The two bent lines of a sheet can each sit this far off the line that made
// them, so their shadows can be twice that apart.
const SHADOW_TOLERANCE = 2 * ON_SURFACE_TOLERANCE;

// The sheet that a face of a shape is, or null. It has 4 sides. Two opposite
// ones are straight and run side by side, and the other two look the same
// seen along them. Two sides that a hand drew wobble each in their own way, so
// a face between them is no sheet.
export function sheetOfFace(shape, faceId) {
  const face = shape.face(faceId);
  if (!isPatch(face)) return null;
  const paths = face.loops[0].map((entry) => entryPath(shape, entry));
  return sheetBetween(paths[0], paths[1], paths[2], paths[3]) ?? sheetBetween(paths[1], paths[2], paths[3], paths[0]);
}

function sheetBetween(firstSide, firstLine, secondSide, secondLine) {
  const [first, second] = [chordOf(firstSide), chordOf(secondSide)];
  if (!first || !second || first.dot(second) > -SAME_DIRECTION_COSINE) return null;
  const direction = first.sub(second).normalize().toArray();
  const frame = planeFrame(direction);
  const [shadow, otherShadow] = [firstLine, secondLine].map((path) => path.map((point) => toFlat(point, frame)));
  if (isStraight(shadow)) return null;
  if (!samePath(shadow, otherShadow, SHADOW_TOLERANCE)) return null;
  return { points: firstLine.length < secondLine.length ? secondLine : firstLine, direction };
}

// The direction of a straight side, or null when the side bends.
function chordOf(path) {
  const chord = new Vector3(...path[path.length - 1]).sub(new Vector3(...path[0]));
  return chord.length() > NEAR_ZERO && isStraight(path) ? chord.normalize() : null;
}

// Whether a path runs within the tolerance of the straight line between its
// ends.
export function isStraight(path, tolerance = ON_SURFACE_TOLERANCE) {
  const ends = [path[0], path[path.length - 1]];
  return path.every((point) => distanceToLine(point, ends) < tolerance);
}

// --- rolling out --------------------------------------------------------------

// A sheet rolled out: `spotOf(position)` gives [along, height], and `bends`
// are the places along it where it turns. With `turned`, along runs the other
// way, so that triangles that face out run counterclockwise.
export function rollOut({ points, direction }, turned = false) {
  const frame = planeFrame(direction);
  const flat = points.map((point) => toFlat(point, frame));
  const places = [0];
  for (const [start, end] of pathSides(flat)) places.push(places[places.length - 1] + flatDistance(start, end));
  const sign = turned ? -1 : 1;
  // Spots on one straight line up the sheet get exactly the same place.
  const known = places.map((place) => sign * place);
  const same = (place) => {
    const found = known.find((other) => Math.abs(other - place) < POINT_JOIN_DISTANCE);
    if (found === undefined) known.push(place);
    return found ?? place;
  };
  return {
    bends: places.slice(1, -1).map((place) => sign * place).sort(byNumber),
    spotOf(position) {
      const spot = toFlat(position, frame);
      let best = { distance: Infinity, place: 0 };
      pathSides(flat).forEach(([start, end], index) => {
        const hit = closestOnSegment(spot, start, end);
        if (hit.distance < best.distance) best = { distance: hit.distance, place: places[index] + hit.t * (places[index + 1] - places[index]) };
      });
      return [same(sign * best.place), new Vector3(...position).dot(new Vector3(...direction))];
    },
  };
}

// --- splitting ------------------------------------------------------------------

// Splits a bent face with straight lines up the sheet, so every part is
// flat or has exactly 4 sides: two of those lines, and one line between them
// at each end. Returns the parts as loops of vertices. It adds the new
// corners to `corners`, and a new vertex where a line lands between two
// others.
//   face     { vertexLoops, sheet }, with `sheet` rolled out
//   corners  the Set of vertices where the lines of the result end
//   mesh     has `vertices` and `splitSide(from, to, position)`, which puts a
//            new vertex between two, in every face, and returns it
export function splitSheet(mesh, face, corners) {
  const at = (vertex) => spotOfVertex(mesh, face, vertex);
  while (true) {
    const before = corners.size;
    for (const vertex of turnsBack(face, at)) corners.add(vertex);
    const uprights = uprightLines(mesh, face, corners, at);
    if (corners.size > before) continue;
    const parts = partsBetween(face, uprights, at);
    for (const part of parts) addMissingCorner(mesh, face, part, corners, at);
    if (corners.size === before) return parts;
  }
}

function spotOfVertex(mesh, face, vertex) {
  face.spots ??= new Map();
  if (!face.spots.has(vertex)) face.spots.set(vertex, face.sheet.spotOf(mesh.vertices[vertex].position));
  return face.spots.get(vertex);
}

// The vertices where the loops turn back along the sheet, and the ends of
// each straight run up it.
function turnsBack({ vertexLoops }, at) {
  return vertexLoops.flatMap((loop) =>
    loop.filter((vertex, index) => {
      const before = Math.sign(at(vertex)[0] - at(loop.at(index - 1))[0]);
      const after = Math.sign(at(loop[(index + 1) % loop.length])[0] - at(vertex)[0]);
      return before !== after;
    }),
  );
}

// The straight lines that run up and down the sheet from each corner to the
// other side of the face, each as two vertices.
function uprightLines(mesh, face, corners, at) {
  const lines = new Map();
  for (const vertex of face.vertexLoops.flat().filter((candidate) => corners.has(candidate))) {
    for (const up of [1, -1]) {
      const end = uprightEnd(mesh, face, vertex, up, at);
      if (end === null) continue;
      corners.add(end);
      lines.set([vertex, end].sort(byNumber).join(','), [vertex, end]);
    }
  }
  return [...lines.values()];
}

// The vertex that an upright line from `vertex` lands on, or null when it
// leaves the face right away or runs along its side.
function uprightEnd(mesh, { vertexLoops }, vertex, up, at) {
  const [place, height] = at(vertex);
  const above = (spot) => (spot[1] - height) * up;
  let hit = null;
  const take = (found) => {
    if (above(found.spot) > NEAR_ZERO && (!hit || above(found.spot) < above(hit.spot))) hit = found;
  };
  for (const [from, to] of vertexLoops.flatMap(loopSides)) {
    const [start, end] = [at(from), at(to)];
    if ((start[0] - place) * (end[0] - place) > 0) continue;
    for (const [other, spot] of [[from, start], [to, end]]) if (other !== vertex && spot[0] === place) take({ spot, vertex: other });
    if (from === vertex || to === vertex || start[0] === place || end[0] === place) continue;
    const share = (place - start[0]) / (end[0] - start[0]);
    const spot = mix(start, end, share);
    const near = [[from, start], [to, end]].find(([, endSpot]) => flatDistance(endSpot, spot) < ON_SURFACE_TOLERANCE);
    take(near ? { spot, vertex: near[0] } : { spot, side: [from, to], share });
  }
  if (!hit) return null;
  if (hit.vertex !== undefined && (hit.vertex === vertex || areNeighbors(vertexLoops, vertex, hit.vertex))) return null;
  if (!pointInLoops([place, (height + hit.spot[1]) / 2], vertexLoops.map((loop) => loop.map(at)))) return null;
  return hit.vertex ?? splitSideAt(mesh, hit.side, hit.share);
}

function splitSideAt(mesh, [from, to], share) {
  return mesh.splitSide(from, to, roundPosition(mix(mesh.vertices[from].position, mesh.vertices[to].position, share)));
}

function areNeighbors(vertexLoops, first, second) {
  return vertexLoops.flatMap(loopSides).some(([from, to]) => (from === first && to === second) || (from === second && to === first));
}

// The parts that the uprights make of a face. The face's own sides run with
// the face on their left, so a walk that runs one the other way is outside.
function partsBetween({ vertexLoops }, uprights, at) {
  const points = [];
  for (const vertex of vertexLoops.flat()) points[vertex] = at(vertex);
  const sides = vertexLoops.flatMap(loopSides);
  const outside = new Set(sides.map(([from, to]) => `${to}>${from}`));
  return walkAreas({ points, pieces: [...sides, ...uprights] })
    .map(({ ids }) => ids)
    .filter((ids) => loopSides(ids).every(([from, to]) => !outside.has(`${from}>${to}`)));
}

// A part that bends needs one straight line up the sheet at each end. Where
// an end comes to a point, or has a corner in the middle of its line, the
// strip up to the next bend is flat and takes any number of sides. So that
// bend gets a corner, which splits the strip off.
function addMissingCorner(mesh, { sheet }, part, corners, at) {
  const spots = part.map(at);
  const places = spots.map(([place]) => place);
  const [left, right] = [Math.min(...places), Math.max(...places)];
  const inside = sheet.bends.filter((bend) => bend > left + ON_SURFACE_TOLERANCE && bend < right - ON_SURFACE_TOLERANCE);
  if (!inside.length) return;
  for (const [end, bend] of [[left, inside[0]], [right, inside.at(-1)]]) {
    if (isOneUpright(part, end, corners, at)) continue;
    const near = part.find((vertex) => Math.abs(at(vertex)[0] - bend) < ON_SURFACE_TOLERANCE);
    if (near !== undefined) corners.add(near);
    else {
      const side = loopSides(part).find(([from, to]) => (at(from)[0] - bend) * (at(to)[0] - bend) < 0);
      corners.add(splitSideAt(mesh, side, (bend - at(side[0])[0]) / (at(side[1])[0] - at(side[0])[0])));
    }
    return;
  }
}

// Whether a part ends at `place` in one straight line with corners only at
// its two ends.
function isOneUpright(part, place, corners, at) {
  const onEnd = part.filter((vertex) => corners.has(vertex) && Math.abs(at(vertex)[0] - place) < ON_SURFACE_TOLERANCE);
  return onEnd.length === 2;
}
