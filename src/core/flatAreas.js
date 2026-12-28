// Flat areas: the areas that a drawing of flat lines closes off, a spot inside
// each one, and their middle.
import { Vector2 } from 'three';
import { crossings, loopSides, pathSides } from './paths.js';
import { byNumber, flatDistance, mix, pointInLoops, signedArea, triangulateFlat } from './planar.js';
import { ON_SURFACE_TOLERANCE } from './tolerances.js';

// Flat areas smaller than this, in square meters, are not areas.
const MIN_AREA = 1e-9;
// The middle of an area is the sum over its sides of the side's two ends
// added up, times its cross product, over this many times the area.
const CENTER_SUM_PER_AREA = 6;

// Every area of a drawing, given as its straight pieces: its loop, its size
// and a spot well inside it. A group of lines that sits free inside an area is
// a hole in it. The size counts the area with its holes filled.
export function walkedAreas(lines) {
  const drawing = splitDrawing(lines);
  const walks = walkAreas(drawing);
  const areas = walks.filter(({ area }) => area > MIN_AREA).sort((first, second) => first.area - second.area);
  const holesOf = new Map(areas.map((area) => [area, []]));
  for (const hole of walks.filter(({ area }) => area < -MIN_AREA)) {
    const around = areas.find((area) => !area.ids.includes(hole.ids[0]) && pointInLoops(hole.loop[0], [area.loop]));
    if (around) holesOf.get(around).push(hole.loop);
  }
  return areas.map(({ loop, area }, index) => ({ loop, area, inside: spotInside(loop, holesOf.get(areas[index])) }));
}

// The loops of the areas that lines close off by themselves, with no other edge
// around them: the inside of a closed line, or of several lines that meet.
export function ringsOf(lines) {
  return walkedAreas(lines.flatMap(pathSides)).map(({ loop }) => loop);
}

export function smallestAround(point, areas) {
  return areas.filter(({ loop }) => pointInLoops(point, [loop])).reduce((best, area) => (!best || area.area < best.area ? area : best), null);
}

// The middle of the area's biggest triangle, which sits well clear of its
// lines.
export function spotInside(loop, holes) {
  const points = [loop, ...holes].flat();
  const triangles = triangulateFlat(loop, holes).map((corners) => corners.map((index) => points[index]));
  if (!triangles.length) return loop[0];
  const [a, b, c] = triangles.reduce((best, triangle) => (signedArea(triangle) > signedArea(best) ? triangle : best));
  return new Vector2(...a).add(new Vector2(...b)).add(new Vector2(...c)).divideScalar(3).toArray();
}

// The middle of flat areas: the spot where they would balance.
export function centerOf(loops) {
  const sum = [0, 0];
  for (const [first, second] of loops.flatMap(loopSides)) {
    const cross = first[0] * second[1] - second[0] * first[1];
    sum.forEach((value, axis) => (sum[axis] = value + (first[axis] + second[axis]) * cross));
  }
  const area = loops.reduce((total, loop) => total + signedArea(loop), 0);
  return sum.map((value) => value / (CENTER_SUM_PER_AREA * area));
}

// The drawing's points, joined when close, and its lines in pieces that meet
// only at their ends, as pairs of point numbers.
function splitDrawing(lines) {
  const points = [];
  const pointId = (point) => {
    const found = points.findIndex((other) => Math.abs(other[0] - point[0]) < ON_SURFACE_TOLERANCE && flatDistance(other, point) < ON_SURFACE_TOLERANCE);
    if (found >= 0) return found;
    points.push(point);
    return points.length - 1;
  };
  const pieces = new Set();
  lines.forEach(([a, b], index) => {
    const ts = [0, 1, ...lines.flatMap((other, otherIndex) => (otherIndex === index ? [] : crossings(a, b, other[0], other[1])))].sort(byNumber);
    let previous = pointId(a);
    for (const t of ts) {
      const id = pointId(mix(a, b, t));
      if (id !== previous) pieces.add(previous < id ? `${previous},${id}` : `${id},${previous}`);
      previous = id;
    }
  });
  return { points, pieces: [...pieces].map((piece) => piece.split(',').map(Number)) };
}

// Each area walked with its inside on the left, with its signed area. The
// outside of a group of lines walks clockwise and has a negative area.
// `points` are flat, and `pieces` are pairs of point numbers that meet only
// at their ends.
export function walkAreas({ points, pieces }) {
  const neighbors = neighborsByAngle(points, pieces);
  const walked = new Set();
  const areas = [];
  for (const [start, list] of neighbors) {
    for (const first of list) {
      if (walked.has(`${start}>${first}`)) continue;
      const ids = [];
      let [from, to] = [start, first];
      while (!walked.has(`${from}>${to}`)) {
        walked.add(`${from}>${to}`);
        ids.push(from);
        const around = neighbors.get(to);
        const next = around[(around.indexOf(from) - 1 + around.length) % around.length];
        [from, to] = [to, next];
      }
      const loop = ids.map((id) => points[id]);
      areas.push({ ids, loop, area: signedArea(loop) });
    }
  }
  return areas;
}

// For each point the points it has a line to, sorted by angle.
function neighborsByAngle(points, pieces) {
  const neighbors = new Map();
  for (const [first, second] of pieces) {
    neighbors.set(first, [...(neighbors.get(first) ?? []), second]);
    neighbors.set(second, [...(neighbors.get(second) ?? []), first]);
  }
  const angle = (from, to) => Math.atan2(points[to][1] - points[from][1], points[to][0] - points[from][0]);
  for (const [point, list] of neighbors) list.sort((first, second) => angle(point, first) - angle(point, second));
  return neighbors;
}
