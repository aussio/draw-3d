// Breaks: places where a change broke a closed solid that was fine before.
// Either lines lost a face, which leaves an opening, or walls now go
// through each other. A drawing that was not closed before cannot break.
import { createShape, edgeIdsOf } from '../doc/shape.js';
import { faceCrossings } from './crossings.js';
import { closedPart } from './faceFinding.js';
import { faceUses } from './openings.js';

// What the change broke in each shape: a list of { shapeId, openingLines,
// crossings }, with crossings as in crossings.js. `before` and `after` are
// plain shapes. A shape that is in only one of the lists is new or gone, so it
// did not break.
export function findBreaks({ before, after }) {
  return after.flatMap((data) => {
    const old = before.find(({ id }) => id === data.id);
    if (!old) return [];
    const found = shapeBreaks(createShape(old), createShape(data));
    return found.openingLines.length || found.crossings.length ? [{ shapeId: data.id, ...found }] : [];
  });
}

function shapeBreaks(before, after) {
  const solids = closedParts(before);
  if (!solids.length) return { openingLines: [], crossings: [] };
  const closedLines = new Set(solids.flatMap(({ edgeIds }) => edgeIds));
  const openingLines = [...faceUses(after.faces())].filter(([edgeId, count]) => count === 1 && closedLines.has(edgeId)).map(([edgeId]) => edgeId);
  const crossings = newCrossings({ shape: after, solids: closedParts(after) }, { shape: before, solids });
  return { openingLines, crossings };
}

// The crossings of the solids that come from a solid before the change and
// had none there. Only the faces that differ are looked at, so an old
// crossing somewhere else changes nothing.
function newCrossings(now, before) {
  return now.solids.flatMap((solid) => {
    const points = new Set(solid.pointIds);
    const origins = before.solids.filter(({ pointIds }) => pointIds.some((pointId) => points.has(pointId)));
    if (!origins.length) return [];
    const found = changedCrossings(now.shape, solid, before.shape);
    const crossedBefore = found.length && origins.some((origin) => changedCrossings(before.shape, origin, now.shape).length);
    return crossedBefore ? [] : found;
  });
}

function changedCrossings(shape, { faceIds }, other) {
  const changed = new Set(faceIds.filter((faceId) => faceKey(shape, faceId) !== faceKey(other, faceId)));
  return changed.size ? faceCrossings(shape, faceIds, changed) : [];
}

// A text that differs when anything about the look of the face differs.
function faceKey(shape, faceId) {
  if (!shape.hasFace(faceId)) return null;
  const { loops, detail } = shape.face(faceId);
  const lines = edgeIdsOf({ loops }).map((edgeId) => {
    const { a, b, segments, curve } = shape.edge(edgeId);
    return [shape.pointPosition(a), shape.pointPosition(b), segments, curve];
  });
  return JSON.stringify([loops, detail, lines]);
}

function closedParts(shape) {
  return shape
    .connectedPieces()
    .map((piece) => closedPart(shape, piece))
    .filter(Boolean);
}
