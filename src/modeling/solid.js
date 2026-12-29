// A piece of a shape as a Manifold solid, and a Manifold solid as plain data.
// Every triangle carries a face id through all of the solid math, so the result
// says where each part of its surface came from.
import { Vector3 } from 'three';
import { isStraight } from '../core/paths.js';
import { MIN_LOOP_POINTS, TRIPLE_PRODUCT_PER_VOLUME, distance } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { loopPath } from '../doc/linePath.js';
import { bentMesh, flatMesh, isPatch, sampleLines, spreadOnPieces } from '../mesh/meshing.js';
import { faceBend } from './facePlane.js';
import { sheetOfFace } from './sheets.js';

// The face id of every new flat wall. Face ids in a shape start at 1, so 0
// never names one of them.
export const FLAT_WALL_ID = 0;
// Manifold's status for a good solid.
export const SOLID_OK = 'NoError';
// The positions in a Manifold mesh have three numbers per point.
const POSITION_PROPERTIES = 3;

// The faces as one closed Manifold solid in shape space, or null when the
// faces cannot make one. Each triangle carries its face id. A bent face takes
// the surface that the screen shows. Two faces that share a line share every
// point along it, which Manifold needs. The caller deletes the solid.
export function pieceSolid(manifold, shape, faceIds) {
  const mesh = closedMesh(shape, faceIds);
  if (!mesh) return null;
  const solid = new manifold.Manifold(new manifold.Mesh(mesh));
  if (solid.status() === SOLID_OK) return solid;
  solid.delete();
  return null;
}

function closedMesh(shape, faceIds) {
  const samples = sampleLines(shape);
  const faces = faceIds.map((faceId) => solidFace(shape, shape.face(faceId)));
  matchOppositeLines(faces, samples);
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
  for (const { face, flat } of faces) {
    const corners = flat ? flatTriangles(face.loops.map((loop) => loopPath(shape, loop, samples))) : meshTriangles(bentMesh(shape, face, samples));
    if (!corners.length) return null;
    triangles.push(...corners.flat().map(pointIndex));
    triangleFaces.push(...corners.map(() => face.id));
  }
  if (meshVolume(positions, triangles) < 0) turnTriangles(triangles);
  return {
    numProp: POSITION_PROPERTIES,
    vertProperties: new Float32Array(positions),
    triVerts: new Uint32Array(triangles),
    faceID: new Uint32Array(triangleFaces),
  };
}

// The face with the grid size it needs in the solid, and whether it is flat.
// A sheet runs straight one way, so its lines alone give its whole surface,
// and it needs no finer grid.
function solidFace(shape, face) {
  if (!faceBend(shape, face.id)?.bend) return { face, flat: true };
  return { face: sheetOfFace(shape, face.id) ? { ...face, detail: 1 } : face, flat: false };
}

// A mesh as triangles, each as its three positions.
function meshTriangles({ positions, indices }) {
  const points = Array.from({ length: positions.length / 3 }, (_, index) => positions.slice(index * 3, index * 3 + 3));
  return trianglesOf(points, indices);
}

function trianglesOf(points, indices) {
  return Array.from({ length: indices.length / 3 }, (_, index) => indices.slice(index * 3, index * 3 + 3).map((point) => points[point]));
}

// A flat face as triangles that keep every point of its loops. The flat fill
// can leave out a point in the middle of a straight run, but the face on the
// other side of that line still has it. So the fill gets only the points
// where the loops turn, and the triangle beside each straight run is then
// split at the points in between.
function flatTriangles(loops) {
  const runs = loops.map(straightRuns);
  const turns = runs.map((loopRuns) => loopRuns.map(([start]) => start));
  const triangles = trianglesOf(turns.flat(), flatMesh(turns).indices);
  for (const run of runs.flat().filter(({ length }) => length > 2)) {
    const [start, end] = [run[0], run[run.length - 1]];
    const beside = triangles.findIndex((triangle) => triangle.includes(start) && triangle.includes(end));
    if (beside < 0) continue;
    const triangle = triangles[beside];
    const startAt = triangle.indexOf(start);
    const points = triangle[(startAt + 1) % 3] === end ? run : [...run].reverse();
    const third = triangle.find((point) => point !== start && point !== end);
    triangles.splice(beside, 1, ...points.slice(1).map((point, index) => [points[index], point, third]));
  }
  return triangles;
}

// A loop as straight runs of points, each from one turn of the loop to the
// next. A loop with too few turns to have an inside keeps every point.
function straightRuns(loop) {
  const farthest = loop.reduce((best, point, index) => (distance(point, loop[0]) > distance(loop[best], loop[0]) ? index : best), 0);
  const points = [...loop.slice(farthest), ...loop.slice(0, farthest), loop[farthest]];
  const runs = [];
  for (let start = 0, end = 1; start < points.length - 1; end++) {
    if (end < points.length - 1 && isStraight(points.slice(start, end + 2))) continue;
    runs.push(points.slice(start, end + 1));
    start = end;
  }
  return runs.length < MIN_LOOP_POINTS ? points.slice(1).map((point, index) => [points[index], point]) : runs;
}

// Gives the two lines on opposite sides of each bent 4-sided face the same
// number of points, at least the face's own grid size. The face then adds no
// points of its own along a line, which its neighbor would not have. A line
// that gets more points can ask the same of the next face, so this repeats
// until every face has what it needs.
function matchOppositeLines(faces, samples) {
  const patches = faces.filter(({ face, flat }) => !flat && isPatch(face));
  const countOf = (edgeId) => samples.get(edgeId).length - 1;
  let changed = true;
  while (changed) {
    changed = false;
    for (const { face } of patches) {
      const [first, second, third, fourth] = face.loops[0].map(Math.abs);
      for (const pair of [[first, third], [second, fourth]]) {
        const wanted = Math.max(face.detail, ...pair.map(countOf));
        for (const edgeId of pair) {
          if (countOf(edgeId) === wanted) continue;
          samples.set(edgeId, spreadOnPieces(samples.get(edgeId), wanted));
          changed = true;
        }
      }
    }
  }
}

function meshVolume(positions, triangles) {
  let volume = 0;
  for (let index = 0; index < triangles.length; index += 3) {
    const [first, second, third] = [0, 1, 2].map((corner) => new Vector3().fromArray(positions, triangles[index + corner] * POSITION_PROPERTIES));
    volume += first.dot(new Vector3().crossVectors(second, third)) / TRIPLE_PRODUCT_PER_VOLUME;
  }
  return volume;
}

function turnTriangles(triangles) {
  for (let index = 0; index < triangles.length; index += 3) {
    [triangles[index + 1], triangles[index + 2]] = [triangles[index + 2], triangles[index + 1]];
  }
}

// A copy of a solid with a face id of its own for each triangle.
// `markOf(corners)` gives the id from the triangle's three positions. The
// caller deletes both solids.
export function markedSolid(manifold, solid, markOf) {
  const { numProp, vertProperties, triVerts } = solid.getMesh();
  const position = (point) => Array.from(vertProperties.subarray(point * numProp, point * numProp + POSITION_PROPERTIES));
  const faceID = new Uint32Array(triVerts.length / 3);
  for (let index = 0; index < faceID.length; index++) faceID[index] = markOf([0, 1, 2].map((corner) => position(triVerts[index * 3 + corner])));
  return new manifold.Manifold(new manifold.Mesh({ numProp, vertProperties, triVerts, faceID }));
}

// Solids that lie apart, together as plain data: positions (x, y, z per
// point), triangles (three point numbers each) and the face id of each
// triangle.
export function solidData(solids) {
  const data = { positions: [], triangles: [], faceIds: [] };
  for (const mesh of solids.map((solid) => solid.getMesh())) {
    const firstPoint = data.positions.length / POSITION_PROPERTIES;
    for (let index = 0; index < mesh.vertProperties.length; index += mesh.numProp) data.positions.push(...mesh.vertProperties.subarray(index, index + POSITION_PROPERTIES));
    for (const point of mesh.triVerts) data.triangles.push(firstPoint + point);
    for (const faceId of mesh.faceID) data.faceIds.push(faceId);
  }
  return data;
}

// Whether a loose solid is thinner than the tolerance. A plate has half its thickness in volume for each bit of surface.
export function isCrumb(part) {
  return Math.abs(part.volume()) < (part.surfaceArea() * ON_SURFACE_TOLERANCE) / 2;
}
