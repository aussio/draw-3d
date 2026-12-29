// Extrude: pulls a face straight out of its shape and builds a wall behind each
// of its lines. A face that bends a little keeps its bend. A face that stands
// alone becomes a closed solid.
import { Vector3 } from 'three';
import { isClosedPath } from '../core/curves.js';
import { edgeIdsOf, faceFields, pointIdsOf } from '../doc/shape.js';
import { splitLine } from './edits.js';
import { reversedLoop, turnFaceAround } from './faceFinding.js';
import { faceBend } from './facePlane.js';
import { isLoneFace } from './measure.js';

const NO_AREA_TEXT = 'This face has no area, so it cannot be pulled out.';
const ROUND_TEXT = 'This side is too round to pull out. Pick a side that is flat or bends only a little.';

const HALFWAY = 0.5;
const HALVES = 2;

// Pulls the face `distance` meters, in object space, along the normal of its
// average plane. A distance below 0 pulls it the other way, and 0 is not
// allowed. The face keeps its id and moves to the new end. New walls join it to
// its old lines. A face that shares no line with another face also leaves a
// copy of itself at the start, so the result is a closed solid that looks
// outward, whichever way it went. On any other face, the new faces keep the directions that fit their
// neighbors, so an open shape stays consistent and turns outward as a whole
// when a later line closes it.
// Returns { pointIds }, the points of the face at its new end.
export function extrudeFace(scene, { objectId, faceId, distance }) {
  const shape = scene.shapeOfObject(objectId);
  const measured = faceBend(shape, faceId);
  if (!measured) throw new Error(NO_AREA_TEXT);
  if (!measured.slight) throw new Error(ROUND_TEXT);
  const offset = new Vector3(...measured.plane.normal).multiplyScalar(distance);
  const alone = isLoneFace(shape, faceId);
  if (alone && distance < 0) turnFaceAround(shape, faceId);
  for (const edgeId of edgeIdsOf(shape.face(faceId))) halveClosedLine(scene, objectId, edgeId);

  const face = shape.face(faceId);
  const copy = copyLines(shape, face, offset);
  shape.updateFace(faceId, { loops: face.loops.map((loop) => loop.map(copy.entry)) });
  for (const entry of face.loops.flat()) {
    const { start, end } = shape.entryEnds(entry);
    shape.addFace({ loops: [[entry, copy.sides.get(end), -copy.entry(entry), -copy.sides.get(start)]] });
  }
  if (alone) shape.addFace({ ...faceFields(face), loops: face.loops.map(reversedLoop) });
  return { pointIds: [...copy.pointIds] };
}

// Splits a closed line in two, because the wall of a closed line would meet
// itself, and `pieceSolid` cannot use such a wall. The halves share the
// pieces of the whole line, so the line gets no finer.
function halveClosedLine(scene, objectId, edgeId) {
  const shape = scene.shapeOfObject(objectId);
  const { curve, segments } = shape.edge(edgeId);
  if (!isClosedPath(curve)) return;
  const { pointId } = splitLine(scene, { objectId, edgeId, t: HALFWAY });
  for (const halfId of shape.edgesAt(pointId)) shape.updateEdge(halfId, { segments: Math.ceil(segments / HALVES) });
}

// Copies the points and lines of a face to `offset` from them, and joins each
// point to its copy with a straight line. Returns:
//   pointIds  the new points
//   sides     the line from each old point to its copy, by old point id
//   entry     gives the copy of a signed loop entry
function copyLines(shape, face, offset) {
  const points = new Map();
  const sides = new Map();
  for (const pointId of pointIdsOf(shape, face)) {
    const copyId = shape.addPoint(new Vector3(...shape.pointPosition(pointId)).add(offset).toArray());
    points.set(pointId, copyId);
    sides.set(pointId, shape.addEdge({ a: pointId, b: copyId }));
  }
  const lines = new Map();
  for (const edgeId of edgeIdsOf(face)) {
    const { id, a, b, ...fields } = shape.edge(edgeId);
    lines.set(edgeId, shape.addEdge({ ...fields, a: points.get(a), b: points.get(b) }));
  }
  return { pointIds: points.values(), sides, entry: (entry) => Math.sign(entry) * lines.get(Math.abs(entry)) };
}
