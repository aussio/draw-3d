// Helpers for the cut/ tests: the Manifold library as Node loads it, boxes
// built through the document, a cut done the way the Cut tool does it, and
// checks on the shape that is left.
import { Quaternion, Vector3 } from 'three';
import { expect } from 'vitest';
import { createBackgroundEdits } from '../../src/app/backgroundEdits.js';
import { createDocument } from '../../src/app/document.js';
import { CLOSED_LINE_SEGMENTS, curves } from '../../src/core/curves.js';
import { cutEdit } from '../../src/cut/apply.js';
import { applyingJobs, findingJobs } from '../../src/cut/cutJobs.js';
import { createCutPlans } from '../../src/cut/cutPlans.js';
import { pieceSolid } from '../../src/modeling/solid.js';
import { isClosedSurface, sharedLineSigns } from '../doc/shapeChecks.js';
import { loadManifold } from './loadManifold.js';

export { loadManifold };

// The segment count for new lines that copy a stroke cut line, and for the
// wobbly lines of a test box.
export const STROKE_SEGMENTS = 16;
const STRAIGHT_SEGMENTS = 1;
// The corners of a box: bit 0 is x, bit 1 is y, bit 2 is z.
const BOX_CORNERS = 8;
const AXIS_BITS = [1, 2, 4];
// A face's corners in (p, q) order, counterclockwise around p × q.
const FACE_CORNERS = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
// Where along a wobbly line its stroke points sit, and the sign of their side.
const STROKE_POINTS = [
  [0.3, 1],
  [0.5, -1],
  [0.7, 1],
];

// Runs jobs with no worker, on copies, as a worker gets and gives them. Its
// jobs are the ones a worker runs, so a test with it checks the real code.
export function directJobs(handlers) {
  return {
    run: (name, input) => ({
      result: Promise.resolve(structuredClone(input))
        .then(handlers[name])
        .then((value) => ({ value: structuredClone(value) }))
        .catch((error) => ({ stopped: 'failed', error })),
      cancel: () => {},
    }),
  };
}

export function directEdits(document) {
  return createBackgroundEdits({ document, jobs: directJobs(applyingJobs) });
}

// A document with one object holding a box from `min` to `max`. With
// `wobble`, every line is a stroke whose side offsets are that share of its
// length. With `turn`, a quaternion, the box turns about the shape's origin.
// `faceFields` go on every face.
export function boxDocument({ min = [0, 0, 0], max = [1, 1, 1], wobble = 0, turn = null, faceFields = {} } = {}) {
  const document = createDocument();
  document.edit('Box', (scene) => {
    const shape = scene.addShape();
    addBox(shape, { min, max, wobble, turn, faceFields });
    scene.addObject({ name: 'Box', shape: shape.id });
  });
  return document;
}

function addBox(shape, { min, max, wobble, turn, faceFields }) {
  const corners = [];
  for (let corner = 0; corner < BOX_CORNERS; corner++) {
    const position = [0, 1, 2].map((axis) => (corner & AXIS_BITS[axis] ? max[axis] : min[axis]));
    corners.push(shape.addPoint(turn ? turned(position, turn) : position));
  }
  const edgeOf = new Map();
  for (let corner = 0; corner < BOX_CORNERS; corner++) {
    AXIS_BITS.forEach((bit, axis) => {
      if (corner & bit) return;
      const curve = wobble ? strokeCurve(axis, wobble) : { type: 'line' };
      const segments = wobble ? STROKE_SEGMENTS : STRAIGHT_SEGMENTS;
      edgeOf.set(`${corner},${corner | bit}`, shape.addEdge({ a: corners[corner], b: corners[corner | bit], curve, segments }));
    });
  }
  const entry = (from, to) => edgeOf.get(`${from},${to}`) ?? -edgeOf.get(`${to},${from}`);
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [0, 1]) {
      const [p, q] = [(axis + 1) % 3, (axis + 2) % 3];
      let loop = FACE_CORNERS.map(([pBit, qBit]) => (side ? AXIS_BITS[axis] : 0) | (pBit ? AXIS_BITS[p] : 0) | (qBit ? AXIS_BITS[q] : 0));
      if (!side) loop = loop.reverse();
      shape.addFace({ ...structuredClone(faceFields), loops: [loop.map((corner, index) => entry(corner, loop[(index + 1) % loop.length]))] });
    }
  }
}

// A stroke along `axis`, bending in the plane of the next axis.
function strokeCurve(axis, wobble) {
  const normal = [0, 0, 0];
  normal[(axis + 1) % 3] = 1;
  return { type: 'path', n: normal, points: STROKE_POINTS.map(([t, sign]) => [t, sign * wobble]) };
}

export function turned(position, turn) {
  return new Vector3(...position).applyQuaternion(new Quaternion(...turn)).toArray();
}

// The spot `t` along the line from the point at `from` to the point at
// `to`, as the line's own curve runs.
export function spotOnLine(shape, from, to, t) {
  const pointAt = (position) => shape.points().find((point) => point.position.every((value, axis) => value === position[axis])).id;
  const [start, end] = [pointAt(from), pointAt(to)];
  const edge = shape.edge(shape.edgesBetween(start, end)[0]);
  const curveT = edge.a === start ? t : 1 - t;
  return curves[edge.curve.type].pointAt(edge.curve, shape.pointPosition(edge.a), shape.pointPosition(edge.b), curveT);
}

// Adds the cut lines, finds the plans, and applies the first one. Returns
// what `find` gave, so a test can check the plan too. With `cleanUp`, the
// cut cleans up after itself, as the Clean up after cut setting does.
export async function cutWith(document, cutPlans, cutLines, { cleanUp = false } = {}) {
  document.edit('Cut line', (scene, cuts) => cuts.push(...structuredClone(cutLines)));
  const found = await cutPlans.find();
  if (found.plans.length) document.edit('Cut it out. Undo puts it back.', cutEdit(found.plans[0], { cleanUp }));
  return found;
}

export function cutPlansFor(document, strokeSegments = () => STROKE_SEGMENTS) {
  return createCutPlans({ doc: document, jobs: directJobs(findingJobs(loadManifold)), strokeSegments });
}

export function shapeOf(document) {
  return document.scene.shapes()[0];
}

// How many points, lines and faces the shape has.
export function counts(shape) {
  return [shape.points().length, shape.edges().length, shape.faces().length];
}

// Every line has two faces, and those two run it in opposite directions.
export function expectSoundShape(shape) {
  expect(isClosedSurface(shape)).toBe(true);
  for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
}

// The volume of the shape with its lines and faces as they bend. It fails
// when the faces do not make a clean solid.
export async function solidVolume(shape) {
  const solid = pieceSolid(await loadManifold(), shape, shape.faces().map((face) => face.id));
  expect(solid).not.toBeNull();
  const volume = solid.volume();
  solid.delete();
  return volume;
}

// A closed line round `center`, on the plane of `u` and `v`. Its corners are
// the spots where a closed line gets its pieces, so nothing of it is lost.
export function circleLine(center, radius, { u = [1, 0, 0], v = [0, 1, 0] } = {}) {
  const start = center.map((value, axis) => value + radius * u[axis]);
  const points = Array.from({ length: CLOSED_LINE_SEGMENTS - 1 }, (_, index) => {
    const angle = (2 * Math.PI * (index + 1)) / CLOSED_LINE_SEGMENTS;
    return [radius * (Math.cos(angle) - 1), radius * Math.sin(angle)];
  });
  return { a: start, b: start, curve: { type: 'path', n: new Vector3(...u).cross(new Vector3(...v)).toArray(), u, points } };
}

// The area inside `circleLine`.
export function circleArea(radius) {
  return (CLOSED_LINE_SEGMENTS / 2) * radius * radius * Math.sin((2 * Math.PI) / CLOSED_LINE_SEGMENTS);
}
