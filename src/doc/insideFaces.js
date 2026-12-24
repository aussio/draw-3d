// Finds and removes faces that an edit has closed inside a solid. Join and
// drawing call it at the end of their edit, so the removal is part of the
// same undo step. See "Inside faces" in doc/README.md for the rule.
import { orientClosedSurfaces } from './faceFinding.js';

// A line with this many faces or more has a face too many for a solid.
const CROWDED_FACE_COUNT = 3;
// Every line of a closed solid has exactly this many faces.
const SOLID_FACE_COUNT = 2;
// A group of candidates that share lines tries every set of removals up to
// this size: 2 to this power sets at most. A larger group goes in id order.
const MAX_SEARCH_FACES = 16;

// Removes the inside faces of the shape and returns their ids, in id order.
// `madeFaceIds` are the faces that this edit made: they never go.
// `closedIn(faceId)` says whether this edit closed the face in (see the
// rule). Nothing goes unless the faces around the removed ones then make a
// closed solid.
export function removeInsideFaces(shape, { madeFaceIds = [], closedIn }) {
  const made = new Set(madeFaceIds);
  const candidates = shape
    .faces()
    .filter((face) => !made.has(face.id) && edgeIdsOf(face).every((edgeId) => shape.facesUsingEdge(edgeId).length >= CROWDED_FACE_COUNT))
    .map((face) => face.id)
    .filter((faceId) => closedIn(faceId));
  const removed = pickRemovals(shape, candidates);
  if (!removed.length || !leavesClosedSolid(shape, removed)) return [];
  const neighbors = neighborFaces(shape, removed);
  removed.forEach((faceId) => shape.removeFace(faceId));
  orientClosedSurfaces(shape, neighbors);
  return removed;
}

// The candidates to remove. Each one goes only while every line it uses
// still has 3 or more faces, so each of its lines keeps at least 2. Two
// faces with the same lines can then both go. Candidates that share lines
// form a group, and each group gets the set of removals that leaves every
// line of the group with exactly 2 faces. Faces that overlap on one plane
// need that: in id order, a small face could go first and leave the large
// face over it stuck. With more than one such set, the one that removes the
// most faces wins, then the one that removes lower ids first.
function pickRemovals(shape, candidates) {
  return groupsSharingLines(shape, candidates)
    .flatMap((group) => (group.length > MAX_SEARCH_FACES ? removalsInIdOrder(shape, group) : bestRemovals(shape, group)))
    .sort(byNumber);
}

// The candidates in groups, each joined through shared lines, in id order.
function groupsSharingLines(shape, candidates) {
  const left = new Set(candidates);
  const groups = [];
  for (const start of [...candidates].sort(byNumber)) {
    if (!left.has(start)) continue;
    left.delete(start);
    const group = [start];
    for (let index = 0; index < group.length; index++) {
      for (const edgeId of edgeIdsOf(shape.face(group[index]))) {
        for (const faceId of shape.facesUsingEdge(edgeId)) {
          if (!left.has(faceId)) continue;
          left.delete(faceId);
          group.push(faceId);
        }
      }
    }
    groups.push(group.sort(byNumber));
  }
  return groups;
}

// Tries every safe set of removals in one group and returns the best set
// that leaves each line of the group with exactly 2 faces, or [] when no
// set does.
function bestRemovals(shape, group) {
  const lines = edgeIdsOf({ loops: group.map((faceId) => shape.face(faceId).loops.flat()) });
  const counts = new Map(lines.map((edgeId) => [edgeId, shape.facesUsingEdge(edgeId).length]));
  const linesOf = new Map(group.map((faceId) => [faceId, edgeIdsOf(shape.face(faceId))]));
  let best = [];
  const removed = [];
  const visit = (index) => {
    if (index === group.length) {
      if (removed.length > best.length && lines.every((edgeId) => counts.get(edgeId) === SOLID_FACE_COUNT)) best = [...removed];
      return;
    }
    const faceId = group[index];
    const faceLines = linesOf.get(faceId);
    // Removing it first means lower ids go first among sets of one size.
    if (faceLines.every((edgeId) => counts.get(edgeId) >= CROWDED_FACE_COUNT)) {
      faceLines.forEach((edgeId) => counts.set(edgeId, counts.get(edgeId) - 1));
      removed.push(faceId);
      visit(index + 1);
      removed.pop();
      faceLines.forEach((edgeId) => counts.set(edgeId, counts.get(edgeId) + 1));
    }
    visit(index + 1);
  };
  visit(0);
  return best;
}

// The candidates in id order, each one skipped when one of its lines would
// drop below 3 faces first. For groups too large to try every set.
function removalsInIdOrder(shape, candidates) {
  const counts = new Map();
  const countOf = (edgeId) => counts.get(edgeId) ?? shape.facesUsingEdge(edgeId).length;
  const removed = [];
  for (const faceId of [...candidates].sort(byNumber)) {
    const edgeIds = edgeIdsOf(shape.face(faceId));
    if (!edgeIds.every((edgeId) => countOf(edgeId) >= CROWDED_FACE_COUNT)) continue;
    edgeIds.forEach((edgeId) => counts.set(edgeId, countOf(edgeId) - 1));
    removed.push(faceId);
  }
  return removed;
}

// Whether, without the removed faces, the surface that holds the faces next
// to them is a closed solid: every line it uses has exactly 2 faces.
function leavesClosedSolid(shape, removed) {
  const gone = new Set(removed);
  const facesOf = (edgeId) => shape.facesUsingEdge(edgeId).filter((faceId) => !gone.has(faceId));
  const seen = new Set(neighborFaces(shape, removed));
  const waiting = [...seen];
  while (waiting.length) {
    for (const edgeId of edgeIdsOf(shape.face(waiting.pop()))) {
      const faceIds = facesOf(edgeId);
      if (faceIds.length !== SOLID_FACE_COUNT) return false;
      for (const faceId of faceIds) {
        if (!seen.has(faceId)) {
          seen.add(faceId);
          waiting.push(faceId);
        }
      }
    }
  }
  return seen.size > 0;
}

// The faces that share a line with a removed face, without the removed ones.
function neighborFaces(shape, removed) {
  const gone = new Set(removed);
  const faceIds = removed.flatMap((faceId) => edgeIdsOf(shape.face(faceId)).flatMap((edgeId) => shape.facesUsingEdge(edgeId)));
  return [...new Set(faceIds)].filter((faceId) => !gone.has(faceId)).sort(byNumber);
}

// ---------------------------------------------------------------------------
// What "closed in" means for each edit.

// Drawing closed a face in when the surface that holds it had a line with
// only 1 face before the edit. `openLinesBefore` holds those lines. A shape
// that was already closed stays as it is, so a face that the user drew into
// a closed solid earlier is safe from later edits.
export function closedInByDrawing(shape, openLinesBefore) {
  return (faceId) => surfaceEdgeIds(shape, faceId).some((edgeId) => openLinesBefore.has(edgeId));
}

// Join closed a face in when every line of it is also used by a face from
// another of the joined objects. `ownerOf(faceId)` gives the object a face
// came from, or null for a face that the join made. A face the join made
// counts as another object's face for every face.
export function closedInByJoin(shape, ownerOf) {
  return (faceId) => {
    const owner = ownerOf(faceId);
    return edgeIdsOf(shape.face(faceId)).every((edgeId) =>
      shape.facesUsingEdge(edgeId).some((other) => other !== faceId && (ownerOf(other) === null || ownerOf(other) !== owner)),
    );
  };
}

// The lines that have exactly 1 face. Drawing reads them before it adds faces.
export function openLines(shape) {
  return new Set(
    shape
      .edges()
      .filter((edge) => shape.facesUsingEdge(edge.id).length === 1)
      .map((edge) => edge.id),
  );
}

// Every line of the faces joined to this one through shared lines.
function surfaceEdgeIds(shape, faceId) {
  const faces = new Set([faceId]);
  const edgeIds = new Set();
  const waiting = [faceId];
  while (waiting.length) {
    for (const edgeId of edgeIdsOf(shape.face(waiting.pop()))) {
      edgeIds.add(edgeId);
      for (const other of shape.facesUsingEdge(edgeId)) {
        if (!faces.has(other)) {
          faces.add(other);
          waiting.push(other);
        }
      }
    }
  }
  return [...edgeIds];
}

function edgeIdsOf(face) {
  return [...new Set(face.loops.flat().map(Math.abs))];
}

function byNumber(first, second) {
  return first - second;
}
