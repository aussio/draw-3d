// Meshing: each face of a shape as plain triangles in shape space. Every line
// is sampled once, and each face that uses it builds its edge from those exact
// samples, so two faces that share a line meet with no crack.
import { curves } from '../core/curves.js';
import { newellNormal, planeFrame, toFlat, triangulateFlat } from '../core/planar.js';

// The fill of a face follows "Fill and detail" in docs/format-v3.md: an
// outline of 4 entries is a patch, 3 entries a fan, and anything else, or any
// face with holes, fills flat on its best-fit plane.
const PATCH_ENTRY_COUNT = 4;
const FAN_ENTRY_COUNT = 3;

// The fan's triangles all start at the first point of the outline, which
// is the start of the first outline entry.
const FAN_CORNER = 0;

// --- lines ------------------------------------------------------------------

// The sampled points of every line in the shape, from its point `a` to its
// point `b`, keyed by line id. Each line becomes `segments` pieces of equal
// length along its curve. Faces read their edges from this one table.
export function sampleLines(shape) {
  return new Map(shape.edges().map((edge) => [edge.id, sampleLine(shape, edge)]));
}

function sampleLine(shape, edge) {
  const a = shape.pointPosition(edge.a);
  const b = shape.pointPosition(edge.b);
  return curves[edge.curve.type].sample(edge.curve, a, b, edge.segments).map((sample) => sample.point);
}

// The samples of one loop entry, in the direction the loop runs it.
function entrySamples(lineSamples, entry) {
  const samples = lineSamples.get(Math.abs(entry));
  return entry > 0 ? samples : [...samples].reverse();
}

// The points around a loop, each entry's samples without its last point,
// because that point starts the next entry.
function loopPath(lineSamples, loop) {
  return loop.flatMap((entry) => entrySamples(lineSamples, entry).slice(0, -1));
}

// --- faces ------------------------------------------------------------------

// One face as { positions, indices }: positions is a flat list x, y, z for
// each mesh point, and indices three positions per triangle, counterclockwise
// seen from the front of the face. Texture coordinates can join later as a
// third list with one u, v pair per mesh point. Pass the shape's
// `sampleLines` when meshing several faces, so each line is sampled once.
export function meshFace(shape, face, lineSamples = sampleLines(shape)) {
  const [outline, ...holes] = face.loops;
  if (!holes.length && outline.length === PATCH_ENTRY_COUNT) {
    return patchMesh(outline.map((entry) => entrySamples(lineSamples, entry)), face.detail);
  }
  if (!holes.length && outline.length === FAN_ENTRY_COUNT) return fanMesh(loopPath(lineSamples, outline));
  return flatMesh(face.loops.map((loop) => loopPath(lineSamples, loop)));
}

// Every face of the shape, keyed by face id.
export function meshShape(shape) {
  const lineSamples = sampleLines(shape);
  return new Map(shape.faces().map((face) => [face.id, meshFace(shape, face, lineSamples)]));
}

// --- patch ------------------------------------------------------------------

// A grid stretched between the 4 sides of the outline (a Coons patch). Corner
// (0, 0) is the start of the first entry. u runs along the first entry and v
// runs back along the last entry, so u × v points out of the front.
function patchMesh(entries, detail) {
  const [first, second, third, fourth] = entries;
  const columns = Math.max(detail, pieceCount(first), pieceCount(third));
  const rows = Math.max(detail, pieceCount(second), pieceCount(fourth));
  const sides = {
    bottom: spreadOnPieces(first, columns),
    right: spreadOnPieces(second, rows),
    top: spreadOnPieces([...third].reverse(), columns),
    left: spreadOnPieces([...fourth].reverse(), rows),
  };
  const points = [];
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) points.push(patchPoint(sides, column, row, columns, rows));
  }
  return toMesh(points, gridTriangles(columns, rows));
}

function pieceCount(samples) {
  return samples.length - 1;
}

// The grid point at a column and row. Points on the outline come straight
// from the sides, so they match the line samples bit for bit; the blend in
// coonsPoint would only match them up to rounding.
function patchPoint(sides, column, row, columns, rows) {
  if (row === 0) return sides.bottom[column];
  if (row === rows) return sides.top[column];
  if (column === 0) return sides.left[row];
  if (column === columns) return sides.right[row];
  return coonsPoint(sides, column, row, columns, rows);
}

// The two straight blends between opposite sides, minus the straight blend
// of the four corners, which both of them count once.
function coonsPoint({ bottom, right, top, left }, column, row, columns, rows) {
  const u = column / columns;
  const v = row / rows;
  const cornerWeights = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v];
  const corners = [bottom[0], bottom[columns], top[columns], top[0]];
  return [0, 1, 2].map((axis) => {
    const betweenRows = (1 - v) * bottom[column][axis] + v * top[column][axis];
    const betweenColumns = (1 - u) * left[row][axis] + u * right[row][axis];
    const cornerBlend = corners.reduce((sum, corner, index) => sum + cornerWeights[index] * corner[axis], 0);
    return betweenRows + betweenColumns - cornerBlend;
  });
}

// Two triangles per grid cell, counterclockwise when u points right and v up.
function gridTriangles(columns, rows) {
  const triangles = [];
  const rowLength = columns + 1;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const corner = row * rowLength + column;
      const right = corner + 1;
      const above = corner + rowLength;
      const aboveRight = above + 1;
      triangles.push([corner, right, aboveRight], [corner, aboveRight, above]);
    }
  }
  return triangles;
}

// The samples of a side as `count` pieces. Every sample stays, so the side
// still matches the face next to it, and the extra points go on the sampled
// pieces. Each extra point splits the piece whose parts are longest at that
// moment, which spreads them by length. Ties go to the earlier piece.
function spreadOnPieces(samples, count) {
  const lengths = samples.slice(1).map((sample, index) => distance(samples[index], sample));
  const parts = lengths.map(() => 1);
  for (let added = pieceCount(samples); added < count; added++) {
    let longest = 0;
    parts.forEach((partCount, index) => {
      if (lengths[index] / partCount > lengths[longest] / parts[longest]) longest = index;
    });
    parts[longest] += 1;
  }
  const spread = [];
  parts.forEach((partCount, index) => {
    spread.push(samples[index]);
    for (let part = 1; part < partCount; part++) spread.push(mix(samples[index], samples[index + 1], part / partCount));
  });
  spread.push(samples[samples.length - 1]);
  return spread;
}

// --- fan and flat -----------------------------------------------------------

// Triangles from one corner to each piece of the outline. The outline runs
// counterclockwise from the front, so the triangles do too.
function fanMesh(outline) {
  const triangles = [];
  for (let index = FAN_CORNER + 1; index < outline.length - 1; index++) triangles.push([FAN_CORNER, index, index + 1]);
  return toMesh(outline, triangles);
}

// The outline and holes laid flat on the plane of the outline's Newell
// normal and filled. The mesh keeps the real positions, not the flat ones, so
// its edge still runs through the line samples. A loop with no area has no
// plane and gives no triangles.
function flatMesh(paths) {
  const normal = newellNormal(paths[0]);
  if (!normal) return toMesh([], []);
  const frame = planeFrame(normal, paths[0][0]);
  const [outline, ...holes] = paths.map((path) => path.map((point) => toFlat(point, frame)));
  return toMesh(paths.flat(), triangulateFlat(outline, holes));
}

// --- plain arrays -------------------------------------------------------------

// Plain number lists keep the full precision of the shape, so picking and Cut
// work on exact points. The view copies them into its own buffers.
function toMesh(points, triangles) {
  return Object.freeze({ positions: Object.freeze(points.flat()), indices: Object.freeze(triangles.flat()) });
}

function mix(start, end, fraction) {
  return start.map((value, axis) => value + (end[axis] - value) * fraction);
}

function distance(start, end) {
  return Math.hypot(...start.map((value, axis) => end[axis] - value));
}
