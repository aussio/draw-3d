// A solid from Manifold back as faces and lines: which triangles make one face,
// where its corners are, and which line runs between two corners.
import { Vector3 } from 'three';
import { loopSides, samePath } from '../core/paths.js';
import { MIN_LOOP_POINTS, heightAbove, planeFrame, pointInLoops, signedArea, toFlat } from '../core/planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE, POINT_JOIN_DISTANCE, SAME_DIRECTION_COSINE, roundPosition } from '../core/tolerances.js';
import { lineOfChain, oldLines } from './chainLines.js';
import { faceBend } from './facePlane.js';
import { rollOut, sheetOfFace, splitSheet } from './sheets.js';
import { FLAT_WALL_ID } from './solid.js';

// A face loop needs at least this many corners.
const MIN_LOOP_CORNERS = 3;
// A loop beside a bent wall can do with this many, such as the two half
// circles around a round hole.
const MIN_BENT_LOOP_CORNERS = 2;
// A point is a corner where this many faces meet. Where only two faces meet,
// the point sits in the middle of the line between them.
const CORNER_FACE_COUNT = 3;
// Each round of splitting adds at least one corner. A solid that needs more
// rounds than this does not settle, so it fails and changes nothing.
const MAX_SPLIT_ROUNDS = 1000;

// The faces of a solid that came from a piece of the shape, by solid math on
// `pieceSolid` (see solid.js):
//   solid      the solid as plain data, from solidData
//   piece      the old piece, as { pointIds, edgeIds, faceIds }
//   walls      the new bent walls, each as { id, points, direction }. Its
//              triangles carry the id. Other new walls are flat.
//   joinWalls  whether a flat wall can join an old flat face (see
//              triangleGroups)
// Returns { vertices, faces, chains }, which writePiece takes. Each face is:
//   from       the old face it is, or is a part of, or null for a new wall
//   sheet      how a bent wall rolls out flat (see sheets.js), or null
//   direction  the direction that a bent wall runs straight in
//   bend       how far another bent old face strays from its plane, else 0
//   loops      its outline and holes. Each is a list of { chain, forward }: a
//              chain, and whether the loop runs it from its first vertex.
// A chain is { vertices, line }, shared by the two faces beside it, and its
// line comes from lineOfChain in chainLines.js.
export function resultFaces(shape, { solid, piece, walls: newWalls, joinWalls }) {
  const mesh = mergedMesh(solid, shape, piece.pointIds);
  const walls = new Map(newWalls.map((wall) => [wall.id, wall]));
  const oldFaces = new Map(piece.faceIds.map((faceId) => [faceId, oldFace(shape, faceId)]));
  const joinable = new Set(joinWalls ? piece.faceIds.filter((faceId) => takesWalls(shape.face(faceId), oldFaces.get(faceId))) : []);
  const faces = triangleGroups(mesh, joinable).flatMap((group) => groupFaces(mesh, group, walls.has(group.faceId) ? newWall(walls.get(group.faceId)) : (oldFaces.get(group.faceId) ?? NEW_FLAT_WALL)));
  const lines = oldLines(shape, piece.edgeIds.filter((edgeId) => shape.hasEdge(edgeId)).map((edgeId) => shape.edge(edgeId)));
  mesh.splitSide = (from, to, position) => splitSide(mesh, faces, from, to, position);
  const result = splitIntoLines(mesh, faces, (chain) => lineOfChain(shape, lines, chain));
  if (!isClosedResult(result.faces)) throw new Error('the new faces do not close the solid');
  return { vertices: mesh.vertices, ...result };
}

// Whether every line has two faces that run it in opposite directions. Two
// parts with a line in common have four faces there, two each way.
function isClosedResult(faces) {
  const balance = new Map();
  for (const { chain, forward } of faces.flatMap((face) => face.loops.flat())) balance.set(chain, (balance.get(chain) ?? 0) + (forward ? 1 : -1));
  return [...balance.values()].every((sum) => sum === 0);
}

const NEW_FLAT_WALL = Object.freeze({ from: null, sheet: null, direction: null, bend: 0 });

function newWall(sheet) {
  return { from: null, sheet, direction: sheet.direction, bend: 0 };
}

function oldFace(shape, faceId) {
  const sheet = sheetOfFace(shape, faceId);
  return { from: faceId, sheet, direction: sheet?.direction ?? null, bend: sheet ? 0 : (faceBend(shape, faceId)?.bend ?? 0) };
}

// Puts a new vertex between two that follow each other, in the loop of each
// face that has them, and returns it.
function splitSide(mesh, faces, from, to, position) {
  const vertex = mesh.vertices.length;
  mesh.vertices.push({ position, pointId: null });
  for (const face of faces) {
    face.vertexLoops = face.vertexLoops.map((loop) =>
      loopSides(loop).flatMap(([start, end]) => ((start === from && end === to) || (start === to && end === from) ? [start, vertex] : [start])),
    );
  }
  return vertex;
}

// Splits the faces until every bent wall has parts that the screen can draw
// and every chain between two corners is one line.
function splitIntoLines(mesh, wholeFaces, lineFor) {
  const lineOf = (chain) => {
    const ends = [chain.vertices[0], chain.vertices[chain.vertices.length - 1]];
    return lineFor({
      positions: chain.vertices.map((vertex) => mesh.vertices[vertex].position),
      pointIds: ends.map((vertex) => mesh.vertices[vertex].pointId),
      faces: chain.faces,
    });
  };
  const corners = cornerVertices(mesh, wholeFaces, lineOf);
  for (let round = 0; round < MAX_SPLIT_ROUNDS; round++) {
    const before = corners.size;
    const faces = wholeFaces.flatMap((face) => {
      if (!face.sheet) return [face];
      return splitSheet(mesh, face, corners).map((loop) => ({ ...face, vertexLoops: [loop] }));
    });
    if (corners.size > before) continue;
    const chains = faceChains(faces, corners);
    for (const chain of chains) {
      chain.line = lineOf(chain);
      if (!chain.line) corners.add(chain.vertices[Math.floor(chain.vertices.length / 2)]);
    }
    if (corners.size === before) return withoutSlivers(mesh, faces, chains);
  }
  throw new Error('the new faces do not split into lines');
}

// The faces without the ones that lie between two lines on one path. Such a
// face is thinner than the tolerance. The faces on its two sides then share
// one of the two lines, so the result stays closed.
function withoutSlivers(mesh, faces, chains) {
  const path = (chain) => chain.vertices.map((vertex) => mesh.vertices[vertex].position);
  const isSliver = ({ loops }) => {
    if (loops.length !== 1 || loops[0].length !== MIN_BENT_LOOP_CORNERS) return false;
    const [first, second] = loops[0].map(({ chain }) => chain);
    return first !== second && samePath(path(first), path(second));
  };
  const sliver = faces.find(isSliver);
  if (!sliver) return { faces, chains };
  const [first, second] = sliver.loops[0].map(({ chain }) => chain);
  const [kept, dropped] = second.line.edgeId ? [second, first] : [first, second];
  const others = faces.filter((face) => face !== sliver);
  const sameWay = kept.vertices[0] === dropped.vertices[0];
  for (const entry of others.flatMap((face) => face.loops.flat())) {
    if (entry.chain === dropped) Object.assign(entry, { chain: kept, forward: entry.forward === sameWay });
  }
  return withoutSlivers(mesh, others, chains.filter((chain) => chain !== dropped));
}

// --- solid to faces: points and triangles -------------------------------------

// The result's points, joined where Manifold gives one spot twice, with each
// old point back at its exact position. Triangles keep their face id, or
// null for a flat wall.
function mergedMesh(result, shape, pointIds) {
  const vertices = [];
  const vertexOfKey = new Map();
  const vertexOfIndex = [];
  for (let index = 0; index < result.positions.length; index += 3) {
    const position = result.positions.slice(index, index + 3);
    const key = joinKey(position);
    if (!vertexOfKey.has(key)) {
      vertexOfKey.set(key, vertices.length);
      vertices.push({ position: roundPosition(position), pointId: null });
    }
    vertexOfIndex.push(vertexOfKey.get(key));
  }
  for (const pointId of pointIds) {
    const position = shape.pointPosition(pointId);
    const vertex = vertexOfKey.get(joinKey(position));
    if (vertex !== undefined) vertices[vertex] = { position: [...position], pointId };
  }
  const triangles = [];
  for (let index = 0; index < result.triangles.length; index += 3) {
    const corners = result.triangles.slice(index, index + 3).map((point) => vertexOfIndex[point]);
    if (new Set(corners).size < 3) continue;
    const faceId = result.faceIds[index / 3];
    triangles.push({ corners, faceId: faceId === FLAT_WALL_ID ? null : faceId, ...triangleMeasures(vertices, corners) });
  }
  return { vertices, triangles };
}

// The key comes from the rounded position, so two spots that round to one
// position always join. Kept apart, they would need a line with no length.
function joinKey(position) {
  return roundPosition(position).map((value) => Math.round(value / POINT_JOIN_DISTANCE)).join(',');
}

// The triangle's area times its normal, its unit normal (null for a sliver
// with no area) and its longest side.
function triangleMeasures(vertices, corners) {
  const [first, second, third] = corners.map((vertex) => new Vector3(...vertices[vertex].position));
  const areaNormal = new Vector3().crossVectors(second.clone().sub(first), third.clone().sub(first));
  const normal = areaNormal.length() < NEAR_ZERO ? null : areaNormal.clone().normalize();
  const lengths = [0, 1, 2].map((side) => [first, second, third][side].distanceTo([first, second, third][(side + 1) % 3]));
  return { areaNormal, normal, longestSide: lengths.indexOf(Math.max(...lengths)) };
}

// --- solid to faces: grouping triangles ---------------------------------------

// Triangles joined into faces. Triangles from one old face stay together, and
// so do the triangles from one bent wall. Flat wall triangles join when they
// share a side and lie in one plane. A sliver joins the triangle across its
// longest side. A flat wall also joins an old face in `joinable` the same
// way, and the joined face keeps the old face's id. No group ever holds two
// old faces.
function triangleGroups(mesh, joinable) {
  const leaders = mesh.triangles.map((_, index) => index);
  const faceIdOf = mesh.triangles.map((triangle) => triangle.faceId);
  const leaderOf = (index) => {
    while (leaders[index] !== index) index = leaders[index] = leaders[leaders[index]];
    return index;
  };
  for (const [first, second, side] of neighborPairs(mesh)) {
    if (!belongTogether(mesh, mesh.triangles[first], mesh.triangles[second], side, joinable)) continue;
    const [firstLeader, secondLeader] = [leaderOf(first), leaderOf(second)];
    const [firstFace, secondFace] = [faceIdOf[firstLeader], faceIdOf[secondLeader]];
    if (firstLeader === secondLeader || (firstFace !== null && secondFace !== null && firstFace !== secondFace)) continue;
    leaders[firstLeader] = secondLeader;
    faceIdOf[secondLeader] = secondFace ?? firstFace;
  }
  const groups = new Map();
  mesh.triangles.forEach((_, index) => {
    const leader = leaderOf(index);
    if (!groups.has(leader)) groups.set(leader, { faceId: faceIdOf[leader], triangles: [] });
    groups.get(leader).triangles.push(index);
  });
  return [...groups.values()];
}

// An old face that a flat wall can join: a flat one with no material on
// either side, so the wall does not take on a color the user gave one face.
// Materials are not in the file format yet, so today no face has one.
function takesWalls(face, { sheet, bend }) {
  return !sheet && !bend && face.material === undefined && face.backMaterial === undefined;
}

// Pairs of triangles that share a side, with the side number in the first.
function neighborPairs(mesh) {
  const bySide = new Map();
  const pairs = [];
  mesh.triangles.forEach(({ corners }, index) => {
    corners.forEach((corner, side) => {
      const key = sideKey(corner, corners[(side + 1) % 3]);
      for (const [other, otherSide] of bySide.get(key) ?? []) pairs.push([index, other, side], [other, index, otherSide]);
      bySide.set(key, [...(bySide.get(key) ?? []), [index, side]]);
    });
  });
  return pairs;
}

function belongTogether(mesh, first, second, side, joinable) {
  if (first.faceId !== null && first.faceId === second.faceId) return true;
  const wallAndJoinable = (wall, old) => wall.faceId === null && (old.faceId === null || joinable.has(old.faceId));
  if (!wallAndJoinable(first, second) && !wallAndJoinable(second, first)) return false;
  if (!first.normal) return first.faceId === null && side === first.longestSide;
  if (!second.normal) return false;
  return first.normal.dot(second.normal) > SAME_DIRECTION_COSINE && onOnePlane(mesh, first, second);
}

// Whether the smaller of two triangles lies on the plane of the bigger one.
// The points are rounded, which tilts a thin triangle a little. Measured from
// the bigger one, that tilt changes nothing.
function onOnePlane({ vertices }, first, second) {
  const [bigger, smaller] = first.areaNormal.lengthSq() > second.areaNormal.lengthSq() ? [first, second] : [second, first];
  const plane = { origin: vertices[bigger.corners[0]].position, normal: bigger.normal.toArray() };
  return smaller.corners.every((vertex) => Math.abs(heightAbove(vertices[vertex].position, plane)) < ON_SURFACE_TOLERANCE);
}

// The faces of one group: each outline with the holes inside it, as loops of
// vertices. The triangles face outward, so outlines run counterclockwise
// seen from outside and holes clockwise. `kind` holds the other fields of
// the faces.
function groupFaces(mesh, group, kind) {
  const loops = boundaryLoops(mesh, group.triangles);
  if (!loops.length) return [];
  const flattened = kind.sheet ? rolledOut(mesh, group, kind.sheet) : flatOnPlane(mesh, group, loops);
  if (!flattened) return [];
  const flat = (loop) => loop.map((vertex) => flattened.spotOf(mesh.vertices[vertex].position));
  const outlines = loops.filter((loop) => signedArea(flat(loop)) > 0);
  const holes = loops.filter((loop) => signedArea(flat(loop)) < 0);
  return outlines.map((outline) => {
    const inside = outlines.length === 1 ? holes : holes.filter((hole) => pointInLoops(flat(hole)[0], [flat(outline)]));
    return { ...kind, sheet: kind.sheet && flattened, vertexLoops: [outline, ...inside] };
  });
}

// Lays a group flat on its average plane, or null when it has no area.
function flatOnPlane(mesh, group, loops) {
  const normal = group.triangles.reduce((sum, index) => sum.add(mesh.triangles[index].areaNormal), new Vector3());
  if (normal.length() < NEAR_ZERO) return null;
  const frame = planeFrame(normal.toArray(), mesh.vertices[loops[0][0]].position);
  return { spotOf: (position) => toFlat(position, frame) };
}

// Rolls a bent wall out, turned so that its triangles run counterclockwise.
function rolledOut(mesh, group, sheet) {
  const rolled = rollOut(sheet);
  const area = group.triangles.reduce((sum, index) => sum + signedArea(mesh.triangles[index].corners.map((vertex) => rolled.spotOf(mesh.vertices[vertex].position))), 0);
  if (Math.abs(area) < NEAR_ZERO) return null;
  return area > 0 ? rolled : rollOut(sheet, true);
}

// The sides used by only one triangle of the group, walked into loops.
function boundaryLoops(mesh, triangleIndexes) {
  const sides = new Set();
  for (const index of triangleIndexes) {
    const { corners } = mesh.triangles[index];
    corners.forEach((corner, side) => sides.add(`${corner}>${corners[(side + 1) % 3]}`));
  }
  const next = new Map();
  for (const side of sides) {
    const [from, to] = side.split('>').map(Number);
    if (sides.has(`${to}>${from}`)) continue;
    next.set(from, [...(next.get(from) ?? []), to]);
  }
  const loops = [];
  for (const start of next.keys()) {
    while (next.get(start).length) {
      const loop = walkLoop(next, start);
      if (loop.length >= MIN_LOOP_POINTS) loops.push(loop);
    }
  }
  return loops;
}

function walkLoop(next, start) {
  const loop = [start];
  let at = next.get(start).pop();
  while (at !== start && at !== undefined) {
    loop.push(at);
    at = next.get(at)?.pop();
  }
  return loop;
}

// --- solid to faces: corners and chains ----------------------------------------

// The vertices that become points: old points, and spots where three or more
// faces meet. A loop with too few corners gets its sharpest turns as well,
// unless it is one old closed line that stays whole. A bent wall gets the
// corners that it needs in splitSheet.
function cornerVertices(mesh, faces, lineOf) {
  const facesAt = new Map();
  faces.forEach((face, faceIndex) => {
    for (const vertex of face.vertexLoops.flat()) facesAt.set(vertex, new Set([...(facesAt.get(vertex) ?? []), faceIndex]));
  });
  const corners = new Set();
  for (const [vertex, faceSet] of facesAt) {
    if (faceSet.size >= CORNER_FACE_COUNT || mesh.vertices[vertex].pointId !== null) corners.add(vertex);
  }
  const bentSides = new Set(faces.filter((face) => face.sheet).flatMap((face) => face.vertexLoops.flatMap(loopSides)).map(([from, to]) => sideKey(from, to)));
  const isOneLine = (face, loop) => {
    const inLoop = loop.filter((vertex) => corners.has(vertex));
    return inLoop.length === 1 && lineOf({ vertices: closedAt(loop, inLoop[0]), faces: [face] }) !== null;
  };
  const flatLoops = faces.filter((face) => !face.sheet).flatMap((face) => face.vertexLoops.map((loop) => [face, loop]));
  for (const [face, loop] of flatLoops) {
    if (isOneLine(face, loop)) continue;
    const besideBentWall = loopSides(loop).some(([from, to]) => bentSides.has(sideKey(from, to)));
    addSharpestTurns(mesh, loop, corners, besideBentWall ? MIN_BENT_LOOP_CORNERS : MIN_LOOP_CORNERS);
  }
  return corners;
}

// A loop as a list that starts and ends at one of its vertices.
function closedAt(loop, vertex) {
  const first = loop.indexOf(vertex);
  return [...loop.slice(first), ...loop.slice(0, first + 1)];
}

function addSharpestTurns(mesh, loop, corners, count) {
  const missing = count - loop.filter((vertex) => corners.has(vertex)).length;
  if (missing <= 0) return;
  const turns = loop
    .filter((vertex) => !corners.has(vertex))
    .map((vertex) => ({ vertex, turn: turnAt(mesh, loop, loop.indexOf(vertex)) }))
    .sort((first, second) => second.turn - first.turn);
  turns.slice(0, missing).forEach(({ vertex }) => corners.add(vertex));
}

function turnAt(mesh, loop, index) {
  const at = (offset) => new Vector3(...mesh.vertices[loop[(index + offset + loop.length) % loop.length]].position);
  const incoming = at(0).sub(at(-1)).normalize();
  const outgoing = at(1).sub(at(0)).normalize();
  return 1 - incoming.dot(outgoing);
}

// Cuts every face loop into chains from corner to corner. Sets `loops` on
// each face, and returns the chains, each with the faces beside it.
function faceChains(faces, corners) {
  const chains = new Map();
  for (const face of faces) {
    face.loops = face.vertexLoops.map((loop) => {
      const [first, ...rest] = closedAt(loop, loop.find((vertex) => corners.has(vertex)));
      const entries = [];
      let vertices = [first];
      for (const vertex of rest) {
        vertices.push(vertex);
        if (!corners.has(vertex)) continue;
        const entry = sharedChain(chains, vertices);
        entry.chain.faces.push(face);
        entries.push(entry);
        vertices = [vertex];
      }
      return entries;
    });
  }
  return [...chains.values()];
}

// The chain with these vertices, whichever way a face runs it, as a loop
// entry { chain, forward }.
function sharedChain(chains, vertices) {
  const key = vertices.join(',');
  const turned = chains.get([...vertices].reverse().join(','));
  if (turned) return { chain: turned, forward: false };
  if (!chains.has(key)) chains.set(key, { vertices, line: null, faces: [] });
  return { chain: chains.get(key), forward: true };
}

function sideKey(first, second) {
  return first < second ? `${first},${second}` : `${second},${first}`;
}
