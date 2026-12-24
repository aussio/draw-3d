// Turns one piece of a shape into a Manifold solid, and a Manifold result
// back into points, lines and faces of that shape. `cutEdit` gives the doc/
// edit that writes a cut plan into the scene.
import { Vector3 } from 'three';
import { curves } from '../core/curves.js';
import { newellNormal, planeFrame, pointInLoops, signedArea, toFlat, triangulateFlat, closestOnSegment } from '../core/planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE, POINT_DECIMALS, POINT_JOIN_DISTANCE, roundToDecimals } from '../core/tolerances.js';
import { faceFields } from '../doc/shape.js';
import { sampleLines } from '../mesh/meshing.js';

// The Manifold face id of every triangle that the cutter adds. Face ids in a
// shape start at 1, so 0 never names one of them.
const WALL_FACE_ID = 0;
// Manifold's status for a good solid.
export const SOLID_OK = 'NoError';
// Two wall triangles lie in one plane when their normals agree this closely.
const SAME_PLANE_COSINE = 0.999;
// A face loop needs at least this many points.
const MIN_LOOP_POINTS = 3;
// A point is a corner where this many faces meet. Where only two faces meet,
// the point sits in the middle of the line between them.
const CORNER_FACE_COUNT = 3;
// A new straight line has only its two ends.
const STRAIGHT_SEGMENTS = 1;
// A piece of a line shorter than this share of the line counts as no piece.
const MIN_PIECE_SHARE = 1e-6;
// A tetrahedron's volume is its triple product over 6.
const TRIPLE_PRODUCT_PER_VOLUME = 6;
// The positions in a Manifold mesh have three numbers per point.
const POSITION_PROPERTIES = 3;

export const FAILED_MESSAGE = 'Sorry, that cut did not work.';

// --- shape to solid ---------------------------------------------------------

// The faces as one closed Manifold solid in shape space, or null when the
// faces cannot make one. Each triangle carries its face id. Every face is
// filled flat from the sampled lines, so two faces that share a line share
// every point along it, which Manifold needs. The caller deletes the solid.
export function pieceSolid(manifold, shape, faceIds) {
  const mesh = closedMesh(shape, faceIds);
  if (!mesh) return null;
  const solid = new manifold.Manifold(new manifold.Mesh(mesh));
  if (solid.status() === SOLID_OK) return solid;
  solid.delete();
  return null;
}

function closedMesh(shape, faceIds) {
  const lineSamples = sampleLines(shape);
  const positions = [];
  const indexOfKey = new Map();
  const pointIndex = (position) => {
    const key = position.join(',');
    if (!indexOfKey.has(key)) {
      indexOfKey.set(key, positions.length / POSITION_PROPERTIES);
      positions.push(...position);
    }
    return indexOfKey.get(key);
  };
  const triangles = [];
  const triangleFaces = [];
  for (const faceId of faceIds) {
    const faceTriangles = flatTriangles(shape.face(faceId), lineSamples);
    if (!faceTriangles) return null;
    for (const corners of faceTriangles) {
      triangles.push(...corners.map(pointIndex));
      triangleFaces.push(faceId);
    }
  }
  if (meshVolume(positions, triangles) < 0) turnTriangles(triangles);
  return {
    numProp: POSITION_PROPERTIES,
    vertProperties: new Float32Array(positions),
    triVerts: new Uint32Array(triangles),
    faceID: new Uint32Array(triangleFaces),
  };
}

// The face's triangles as corner positions, counterclockwise from the front,
// or null for a face with no area.
function flatTriangles(face, lineSamples) {
  const paths = face.loops.map((loop) => loop.flatMap((entry) => entrySamples(lineSamples, entry).slice(0, -1)));
  const normal = newellNormal(paths[0]);
  if (!normal) return null;
  const frame = planeFrame(normal, paths[0][0]);
  const flat = paths.map((path) => path.map((position) => toFlat(position, frame)));
  const all = paths.flat();
  return triangulateFlat(flat[0], flat.slice(1)).map((triangle) => triangle.map((index) => all[index]));
}

function entrySamples(lineSamples, entry) {
  const samples = lineSamples.get(Math.abs(entry));
  return entry > 0 ? samples : [...samples].reverse();
}

function meshVolume(positions, triangles) {
  let volume = 0;
  for (let index = 0; index < triangles.length; index += 3) {
    const [first, second, third] = [0, 1, 2].map((corner) => positionAt(positions, triangles[index + corner]));
    volume += first.dot(new Vector3().crossVectors(second, third)) / TRIPLE_PRODUCT_PER_VOLUME;
  }
  return volume;
}

function turnTriangles(triangles) {
  for (let index = 0; index < triangles.length; index += 3) {
    [triangles[index + 1], triangles[index + 2]] = [triangles[index + 2], triangles[index + 1]];
  }
}

function positionAt(positions, index) {
  return new Vector3().fromArray(positions, index * POSITION_PROPERTIES);
}

// A solid with every triangle marked as a wall, so the result tells the
// cutter's triangles from the shape's. The caller deletes both solids.
export function asWalls(manifold, solid) {
  const mesh = solid.getMesh();
  const triangleCount = mesh.triVerts.length / 3;
  return new manifold.Manifold(
    new manifold.Mesh({
      numProp: mesh.numProp,
      vertProperties: mesh.vertProperties,
      triVerts: mesh.triVerts,
      faceID: new Uint32Array(triangleCount).fill(WALL_FACE_ID),
    }),
  );
}

// A solid as plain data: positions (x, y, z per point), triangles (three
// point numbers each) and the face id of each triangle.
export function solidData(solid) {
  const mesh = solid.getMesh();
  const positions = [];
  for (let index = 0; index < mesh.vertProperties.length; index += mesh.numProp) {
    positions.push(mesh.vertProperties[index], mesh.vertProperties[index + 1], mesh.vertProperties[index + 2]);
  }
  return { positions, triangles: [...mesh.triVerts], faceIds: [...mesh.faceID] };
}

// --- the edit ---------------------------------------------------------------

// The doc/ edit that does the cut: `(scene, cuts) => void` for doc.edit. It
// swaps the piece's faces for the faces of the result and removes the cut
// lines the plan used. `strokeSegments` is the segment count for new lines
// that copy a drawn cut line.
export function cutEdit(plan, { strokeSegments }) {
  return (scene, cuts) => {
    try {
      rebuildPiece(scene.shape(plan.shapeId), plan, strokeSegments);
    } catch (error) {
      throw new Error(FAILED_MESSAGE, { cause: error });
    }
    const used = new Set(plan.cutLineIndexes);
    const kept = cuts.filter((_, index) => !used.has(index));
    cuts.splice(0, cuts.length, ...kept);
  };
}

// Writes the result solid into the shape in place of the piece.
function rebuildPiece(shape, plan, strokeSegments) {
  const mesh = mergedMesh(plan.result, shape, plan.pointIds);
  const faces = faceGroups(mesh).flatMap((group) => groupFaces(mesh, group));
  const corners = cornerVertices(mesh, faces);
  const chains = faceChains(faces, corners);
  const lineSpecs = new Map([...chains.values()].map((chain) => [chain.key, chainLine(shape, plan, mesh, chain.vertices, strokeSegments)]));
  writePiece(shape, plan, { mesh, faces, chains, lineSpecs });
}

// --- solid to faces: points and triangles -------------------------------------

// The result's points, joined where Manifold gives one spot twice, with each
// old point back at its exact position. Triangles keep their face id, or
// null for a wall.
function mergedMesh(result, shape, pointIds) {
  const vertices = [];
  const vertexOfKey = new Map();
  const vertexOfIndex = [];
  for (let index = 0; index < result.positions.length; index += 3) {
    const position = result.positions.slice(index, index + 3);
    const key = joinKey(position);
    if (!vertexOfKey.has(key)) {
      vertexOfKey.set(key, vertices.length);
      vertices.push({ position: position.map((value) => roundToDecimals(value, POINT_DECIMALS)), pointId: null });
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
    triangles.push({ corners, faceId: faceId === WALL_FACE_ID ? null : faceId, ...triangleMeasures(vertices, corners) });
  }
  return { vertices, triangles };
}

function joinKey(position) {
  return position.map((value) => Math.round(value / POINT_JOIN_DISTANCE)).join(',');
}

// The triangle's area times its normal, its unit normal (null for a sliver
// with no area) and its longest side.
function triangleMeasures(vertices, corners) {
  const [first, second, third] = corners.map((vertex) => new Vector3(...vertices[vertex].position));
  const areaNormal = new Vector3().crossVectors(second.clone().sub(first), third.clone().sub(first));
  const normal = areaNormal.length() < NEAR_ZERO ? null : areaNormal.clone().normalize();
  const lengths = [0, 1, 2].map((side) => [first, second, third][side].distanceTo([first, second, third][(side + 1) % 3]));
  return { areaNormal, normal, offset: normal ? normal.dot(first) : 0, longestSide: lengths.indexOf(Math.max(...lengths)) };
}

// --- solid to faces: grouping triangles ---------------------------------------

// Triangles joined into faces. Triangles from one old face stay together.
// Wall triangles join when they share a side and lie in one plane. A sliver
// joins the triangle across its longest side.
function faceGroups(mesh) {
  const leaders = mesh.triangles.map((_, index) => index);
  const leaderOf = (index) => {
    while (leaders[index] !== index) index = leaders[index] = leaders[leaders[index]];
    return index;
  };
  for (const [first, second, side] of neighborPairs(mesh)) {
    if (belongTogether(mesh.triangles[first], mesh.triangles[second], side)) leaders[leaderOf(first)] = leaderOf(second);
  }
  const groups = new Map();
  mesh.triangles.forEach((triangle, index) => {
    const leader = leaderOf(index);
    if (!groups.has(leader)) groups.set(leader, { faceId: triangle.faceId, triangles: [] });
    groups.get(leader).triangles.push(index);
  });
  return [...groups.values()];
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

function belongTogether(first, second, side) {
  if (first.faceId !== second.faceId) return false;
  if (first.faceId !== null) return true;
  if (!first.normal) return side === first.longestSide;
  if (!second.normal) return false;
  return first.normal.dot(second.normal) > SAME_PLANE_COSINE && Math.abs(first.offset - second.offset) < ON_SURFACE_TOLERANCE;
}

// The faces of one group: each outline with the holes inside it, as loops of
// vertices. The triangles face outward, so outlines run counterclockwise
// seen from outside and holes clockwise.
function groupFaces(mesh, group) {
  const loops = boundaryLoops(mesh, group.triangles);
  const normal = group.triangles.reduce((sum, index) => sum.add(mesh.triangles[index].areaNormal), new Vector3());
  if (normal.length() < NEAR_ZERO || !loops.length) return [];
  const frame = planeFrame(normal.normalize().toArray(), mesh.vertices[loops[0][0]].position);
  const flat = (loop) => loop.map((vertex) => toFlat(mesh.vertices[vertex].position, frame));
  const outlines = loops.filter((loop) => signedArea(flat(loop)) > 0);
  const holes = loops.filter((loop) => signedArea(flat(loop)) < 0);
  return outlines.map((outline) => {
    const inside = outlines.length === 1 ? holes : holes.filter((hole) => pointInLoops(flat(hole)[0], [flat(outline)]));
    return { from: group.faceId, vertexLoops: [outline, ...inside] };
  });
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

// --- solid to faces: corners and lines ----------------------------------------

// The vertices that become points: old points, and spots where three or more
// faces meet. A loop with too few corners gets its sharpest turns as well.
function cornerVertices(mesh, faces) {
  const facesAt = new Map();
  faces.forEach((face, faceIndex) => {
    for (const vertex of face.vertexLoops.flat()) facesAt.set(vertex, new Set([...(facesAt.get(vertex) ?? []), faceIndex]));
  });
  const corners = new Set();
  for (const [vertex, faceSet] of facesAt) {
    if (faceSet.size >= CORNER_FACE_COUNT || mesh.vertices[vertex].pointId !== null) corners.add(vertex);
  }
  for (const loop of faces.flatMap((face) => face.vertexLoops)) addSharpestTurns(mesh, loop, corners);
  return corners;
}

function addSharpestTurns(mesh, loop, corners) {
  const missing = MIN_LOOP_POINTS - loop.filter((vertex) => corners.has(vertex)).length;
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

// Every face loop cut into chains from corner to corner. Each chain is one
// line, shared by the two faces on its sides. Returns the chains by key, and
// sets `chains` on each face: per loop, the keys and directions in order.
function faceChains(faces, corners) {
  const chains = new Map();
  for (const face of faces) {
    face.chains = face.vertexLoops.map((loop) => {
      const start = loop.findIndex((vertex) => corners.has(vertex));
      const turned = [...loop.slice(start), ...loop.slice(0, start)];
      const loopChains = [];
      let chain = [turned[0]];
      for (const vertex of [...turned.slice(1), turned[0]]) {
        chain.push(vertex);
        if (!corners.has(vertex)) continue;
        loopChains.push(chainEntry(chains, chain));
        chain = [vertex];
      }
      return loopChains;
    });
  }
  return chains;
}

// The chain's key is the same whichever way a face runs it.
function chainEntry(chains, vertices) {
  const forward = vertices.join(',');
  const backward = [...vertices].reverse().join(',');
  const key = forward < backward ? forward : backward;
  if (!chains.has(key)) chains.set(key, { key, vertices: forward < backward ? vertices : [...vertices].reverse() });
  return { key, start: vertices[0] };
}

// What line a chain becomes: an old line it runs the whole length of, a
// piece of an old line, a piece of a cut line, a piece of a cut line moved
// along the cut's direction (the far side of a cut straight through), or a
// straight line.
function chainLine(shape, plan, mesh, vertices, strokeSegments) {
  const positions = vertices.map((vertex) => mesh.vertices[vertex].position);
  const [startVertex, endVertex] = [vertices[0], vertices[vertices.length - 1]].map((vertex) => mesh.vertices[vertex]);
  const oldEdges = plan.edgeIds.filter((edgeId) => shape.hasEdge(edgeId)).map((edgeId) => shape.edge(edgeId));
  const whole = oldEdges.find((edge) => coversWholeEdge(shape, edge, startVertex.pointId, endVertex.pointId, positions));
  if (whole) return { edgeId: whole.id };
  return (
    oldEdgePiece(shape, oldEdges, positions) ??
    cutLinePiece(plan.cutLines, positions, strokeSegments) ??
    movedCutLinePiece(plan, positions, strokeSegments) ?? { curve: { type: 'line' }, segments: STRAIGHT_SEGMENTS, smooth: false }
  );
}

function coversWholeEdge(shape, edge, startPoint, endPoint, positions) {
  const sameEnds = (edge.a === startPoint && edge.b === endPoint) || (edge.a === endPoint && edge.b === startPoint);
  return sameEnds && positions.every((position) => distanceToPath(position, edgePath(shape, edge)) <= ON_SURFACE_TOLERANCE);
}

function oldEdgePiece(shape, edges, positions) {
  for (const edge of edges) {
    const path = edgePath(shape, edge);
    if (!positions.every((position) => distanceToPath(position, path) <= ON_SURFACE_TOLERANCE)) continue;
    const a = shape.pointPosition(edge.a);
    const b = shape.pointPosition(edge.b);
    const curve = curvePiece(edge.curve, a, b, positions[0], positions[positions.length - 1]);
    if (curve) return { curve, segments: edge.segments, smooth: edge.smooth };
  }
  return null;
}

function cutLinePiece(cutLines, positions, strokeSegments) {
  for (const cutLine of cutLines) {
    if (!positions.every((position) => closestOnSegment(position, cutLine.a, cutLine.b).distance <= ON_SURFACE_TOLERANCE)) continue;
    const curve = curvePiece(cutLine.curve, cutLine.a, cutLine.b, positions[0], positions[positions.length - 1]);
    if (curve) return newLine(curve, strokeSegments);
  }
  return null;
}

// A straight chain that runs beside a cut line, moved from it along the
// cut's direction, takes the same piece of the cut line's curve.
function movedCutLinePiece(plan, positions, strokeSegments) {
  const start = new Vector3(...positions[0]);
  const end = new Vector3(...positions[positions.length - 1]);
  const direction = new Vector3(...plan.direction);
  for (const cutLine of plan.cutLines) {
    const shift = shiftFromLine(start, cutLine);
    if (!shift || shift.distanceTo(shiftFromLine(end, cutLine)) > ON_SURFACE_TOLERANCE) continue;
    if (shift.length() > ON_SURFACE_TOLERANCE && shift.clone().normalize().cross(direction).length() > ON_SURFACE_TOLERANCE) continue;
    const moved = (position) => new Vector3(...position).sub(shift).toArray();
    const curve = curvePiece(cutLine.curve, cutLine.a, cutLine.b, moved(positions[0]), moved(positions[positions.length - 1]));
    if (curve) return newLine(curve, strokeSegments);
  }
  return null;
}

// How far a spot sits from the cut line's straight line, as a vector from
// the line to the spot, or null for a cut line with no length.
function shiftFromLine(spot, cutLine) {
  const a = new Vector3(...cutLine.a);
  const along = new Vector3(...cutLine.b).sub(a);
  if (along.lengthSq() < NEAR_ZERO) return null;
  const onLine = a.clone().addScaledVector(along, spot.clone().sub(a).dot(along) / along.lengthSq());
  return spot.clone().sub(onLine);
}

function newLine(curve, strokeSegments) {
  return { curve, segments: curve.type === 'line' ? STRAIGHT_SEGMENTS : strokeSegments, smooth: false };
}

// The part of a curve from a to b that runs from `from` to `to`, as a curve
// from `from` to `to`, or null when the two spots are one. A piece of a
// stroke with none of its bend points inside comes back as a straight line,
// so the piece turns around through its own curve type.
function curvePiece(curve = { type: 'line' }, a, b, from, to) {
  const table = curves[curve.type];
  const startT = table.closestT(curve, a, b, from);
  const endT = table.closestT(curve, a, b, to);
  if (Math.abs(endT - startT) < MIN_PIECE_SHARE) return null;
  const forward = table.piece(curve, a, b, Math.min(startT, endT), Math.max(startT, endT));
  const piece = startT < endT ? forward : curves[forward.type].reversed(forward);
  return curves[piece.type].check(piece, from, to) ? { type: 'line' } : piece;
}

function edgePath(shape, edge) {
  const a = shape.pointPosition(edge.a);
  const b = shape.pointPosition(edge.b);
  return curves[edge.curve.type].sample(edge.curve, a, b, edge.segments).map((sample) => sample.point);
}

function distanceToPath(position, path) {
  let best = Infinity;
  for (let index = 1; index < path.length; index++) best = Math.min(best, closestOnSegment(position, path[index - 1], path[index]).distance);
  return best;
}

// --- writing the shape --------------------------------------------------------

function writePiece(shape, plan, { mesh, faces, chains, lineSpecs }) {
  const pointOf = new Map();
  const pointFor = (vertex) => {
    if (!pointOf.has(vertex)) pointOf.set(vertex, mesh.vertices[vertex].pointId ?? shape.addPoint(mesh.vertices[vertex].position));
    return pointOf.get(vertex);
  };
  const lineOf = new Map();
  for (const chain of chains.values()) {
    const spec = lineSpecs.get(chain.key);
    const a = pointFor(chain.vertices[0]);
    const b = pointFor(chain.vertices[chain.vertices.length - 1]);
    lineOf.set(chain.key, spec.edgeId ?? shape.addEdge({ a, b, curve: spec.curve, segments: spec.segments, smooth: spec.smooth }));
  }
  const loopsOf = (face) => face.chains.map((loopChains) => loopChains.map(({ key, start }) => entryFor(shape, lineOf.get(key), pointFor(start))));
  const oldEdgeIds = new Set(plan.faceIds.flatMap((faceId) => shape.face(faceId).loops.flat().map(Math.abs)));
  replaceFaces(shape, plan.faceIds, faces, loopsOf);
  for (const edgeId of oldEdgeIds) if (shape.hasEdge(edgeId) && !shape.facesUsingEdge(edgeId).length) shape.removeEdge(edgeId);
  for (const pointId of plan.pointIds) if (shape.hasPoint(pointId) && !shape.edgesAt(pointId).length) shape.removePoint(pointId);
}

function entryFor(shape, edgeId, startPoint) {
  return shape.edge(edgeId).a === startPoint ? edgeId : -edgeId;
}

// A face that comes back as one piece keeps its id and fields. A face that
// the cut splits is removed, and each piece gets a copy of its fields. Walls
// are new faces.
function replaceFaces(shape, oldFaceIds, faces, loopsOf) {
  const piecesOf = new Map();
  for (const face of faces) piecesOf.set(face.from, [...(piecesOf.get(face.from) ?? []), face]);
  const fieldsOf = new Map(oldFaceIds.map((faceId) => [faceId, faceFields(shape.face(faceId))]));
  for (const faceId of oldFaceIds) if (piecesOf.get(faceId)?.length !== 1) shape.removeFace(faceId);
  for (const face of faces) {
    if (face.from !== null && piecesOf.get(face.from).length === 1) shape.updateFace(face.from, { loops: loopsOf(face) });
    else shape.addFace({ ...(face.from === null ? {} : structuredClone(fieldsOf.get(face.from))), loops: loopsOf(face) });
  }
}

function sideKey(first, second) {
  return first < second ? `${first},${second}` : `${second},${first}`;
}
