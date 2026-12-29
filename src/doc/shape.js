// One shape: its points, lines and faces, the one id counter they share, and
// lookup maps so that queries never scan the whole shape.
import { STRAIGHT_CURVE } from '../core/curves.js';
import { deepFreeze } from '../core/freeze.js';
import { byNumber } from '../core/planar.js';
import { roundPosition } from '../core/tolerances.js';

// The smallest id. A new shape, and a new scene, hand out ids from here.
export const FIRST_ID = 1;

// The kinds of item in a shape, as error messages name them.
const POINT = 'point';
const EDGE = 'line';
const FACE = 'face';

// Field defaults. The file's field tables use these too, so a missing value
// always means the same.
export const EDGE_DEFAULTS = Object.freeze({ segments: 1, smooth: false, curve: STRAIGHT_CURVE });
export const FACE_DEFAULTS = Object.freeze({ detail: 1 });

// A shape made from plain shape data, as `toData` gives it and readScene
// returns it: { id, name, nextId, points, edges, faces, extras }. Keys with a
// default may be left out. Values load exactly as given, without rounding.
export function createShape(data) {
  const items = new Map();
  const edgesAtPoint = new Map();
  const facesAtEdge = new Map();
  const id = data.id;
  const name = data.name ?? '';
  const extras = deepFreeze(structuredClone(data.extras ?? {}));
  let nextId = FIRST_ID;
  // What `toData` gave last, or null once an item has changed.
  let knownData = null;

  // --- reading items --------------------------------------------------------

  function itemOf(itemId, kind) {
    const entry = items.get(itemId);
    if (!entry) throw new Error(`shape ${id} has no ${kind} ${itemId}`);
    if (entry.kind !== kind) throw new Error(`id ${itemId} in shape ${id} is a ${entry.kind}, not a ${kind}`);
    return entry.item;
  }

  function itemsOf(kind) {
    return [...items.values()].filter((entry) => entry.kind === kind).map((entry) => entry.item);
  }

  const has = (itemId, kind) => items.get(itemId)?.kind === kind;

  // --- storing items --------------------------------------------------------

  // Stored items are frozen, so code outside can read them but must change
  // them through these functions, which keep the lookup maps right.
  function store(kind, item) {
    items.set(item.id, { kind, item: deepFreeze(structuredClone(item)) });
    nextId = Math.max(nextId, item.id + 1);
    knownData = null;
    return item.id;
  }

  function drop(itemId) {
    items.delete(itemId);
    knownData = null;
  }

  function claimId(itemId) {
    if (!Number.isInteger(itemId) || itemId < FIRST_ID) throw new Error(`shape ${id}: id ${itemId} must be a whole number from ${FIRST_ID}`);
    if (items.has(itemId)) throw new Error(`shape ${id}: id ${itemId} is already used`);
    return itemId;
  }

  function takeId() {
    return nextId;
  }

  function storePoint(itemId, position) {
    edgesAtPoint.set(itemId, new Set());
    return store(POINT, { id: itemId, position });
  }

  function storeEdge(itemId, fields) {
    const edge = { ...EDGE_DEFAULTS, extras: {}, ...fields, id: itemId };
    itemOf(edge.a, POINT);
    itemOf(edge.b, POINT);
    edgesAtPoint.get(edge.a).add(itemId);
    edgesAtPoint.get(edge.b).add(itemId);
    facesAtEdge.set(itemId, new Set());
    return store(EDGE, edge);
  }

  function storeFace(itemId, fields) {
    const face = { ...FACE_DEFAULTS, extras: {}, ...fields, id: itemId };
    face.loops.forEach(checkLoop);
    for (const edgeId of edgeIdsOf(face)) facesAtEdge.get(edgeId).add(itemId);
    return store(FACE, face);
  }

  // Each entry must be a line, and must start where the entry before it ends.
  function checkLoop(loop) {
    if (!loop.length) throw new Error(`shape ${id}: a loop must not be empty`);
    const runs = loop.map(entryEnds);
    runs.forEach((run, index) => {
      const before = runs[(index + runs.length - 1) % runs.length];
      if (before.end !== run.start) throw new Error(`shape ${id}: loop entry ${loop[index]} starts at point ${run.start}, not at ${before.end}`);
    });
  }

  function unlinkEdge(edge) {
    edgesAtPoint.get(edge.a).delete(edge.id);
    edgesAtPoint.get(edge.b).delete(edge.id);
  }

  function unlinkFace(face) {
    for (const edgeId of edgeIdsOf(face)) facesAtEdge.get(edgeId).delete(face.id);
  }

  // --- queries --------------------------------------------------------------

  // The start and end point of a signed loop entry.
  function entryEnds(entry) {
    const edge = itemOf(Math.abs(entry), EDGE);
    return entry > 0 ? { start: edge.a, end: edge.b } : { start: edge.b, end: edge.a };
  }

  function edgesAt(pointId) {
    itemOf(pointId, POINT);
    return [...edgesAtPoint.get(pointId)].sort(byNumber);
  }

  // Every line that joins the two points, in either direction. A list,
  // because two different lines may join the same two points.
  function edgesBetween(firstPointId, secondPointId) {
    itemOf(secondPointId, POINT);
    return edgesAt(firstPointId).filter((edgeId) => {
      return otherEnd(itemOf(edgeId, EDGE), firstPointId) === secondPointId;
    });
  }

  function facesUsingEdge(edgeId) {
    itemOf(edgeId, EDGE);
    return [...facesAtEdge.get(edgeId)].sort(byNumber);
  }

  // The point each entry of a loop starts at, in loop order.
  function loopPoints(loop) {
    return loop.map((entry) => entryEnds(entry).start);
  }

  // The loose pieces of the shape. Lines join their two points, and a face
  // joins every point of all its loops, so a face holds its holes to its
  // outline. Pieces come in order of their lowest point id.
  function connectedPieces() {
    const leaders = new Map(itemsOf(POINT).map((point) => [point.id, point.id]));
    const leaderOf = (pointId) => {
      while (leaders.get(pointId) !== pointId) pointId = leaders.get(pointId);
      return pointId;
    };
    const join = (first, second) => {
      const [low, high] = [leaderOf(first), leaderOf(second)].sort(byNumber);
      leaders.set(high, low);
    };
    for (const edge of itemsOf(EDGE)) join(edge.a, edge.b);
    for (const face of itemsOf(FACE)) {
      const points = face.loops.flatMap(loopPoints);
      points.forEach((pointId) => join(points[0], pointId));
    }
    return groupIntoPieces(leaderOf);
  }

  function groupIntoPieces(leaderOf) {
    const pieces = new Map();
    const pieceOf = (pointId) => {
      const leader = leaderOf(pointId);
      if (!pieces.has(leader)) pieces.set(leader, { pointIds: [], edgeIds: [], faceIds: [] });
      return pieces.get(leader);
    };
    for (const point of itemsOf(POINT)) pieceOf(point.id).pointIds.push(point.id);
    for (const edge of itemsOf(EDGE)) pieceOf(edge.a).edgeIds.push(edge.id);
    for (const face of itemsOf(FACE)) pieceOf(entryEnds(face.loops[0][0]).start).faceIds.push(face.id);
    return [...pieces.values()].sort((first, second) => first.pointIds[0] - second.pointIds[0]);
  }

  // --- changes --------------------------------------------------------------

  // New points round to the file's 6 decimals the moment they are made.
  function addPoint(position) {
    return storePoint(takeId(), roundPosition(position));
  }

  // fields: { a, b } and optional segments, smooth, curve and extras.
  function addEdge(fields) {
    return storeEdge(takeId(), fields);
  }

  // fields: { loops } and optional detail, extras and any later face field.
  function addFace(fields) {
    return storeFace(takeId(), fields);
  }

  function movePoint(pointId, position) {
    itemOf(pointId, POINT);
    store(POINT, { id: pointId, position: roundPosition(position) });
  }

  // Changes some fields of a line. A change of its ends updates the lookup
  // maps. Faces that use the line are not checked here, because an edit such
  // as joining points moves several lines before it fixes the faces; the
  // edit updates those faces, and updateFace checks that their loops connect.
  function updateEdge(edgeId, changes) {
    const edge = itemOf(edgeId, EDGE);
    const faces = facesAtEdge.get(edgeId);
    unlinkEdge(edge);
    storeEdge(edgeId, { ...edge, ...changes });
    facesAtEdge.set(edgeId, faces);
  }

  function updateFace(faceId, changes) {
    const face = itemOf(faceId, FACE);
    unlinkFace(face);
    storeFace(faceId, { ...face, ...changes });
  }

  function removePoint(pointId) {
    itemOf(pointId, POINT);
    if (edgesAtPoint.get(pointId).size) throw new Error(`shape ${id}: point ${pointId} still has lines`);
    edgesAtPoint.delete(pointId);
    drop(pointId);
  }

  function removeEdge(edgeId) {
    const edge = itemOf(edgeId, EDGE);
    if (facesAtEdge.get(edgeId).size) throw new Error(`shape ${id}: line ${edgeId} is still used by faces`);
    unlinkEdge(edge);
    facesAtEdge.delete(edgeId);
    drop(edgeId);
  }

  function removeFace(faceId) {
    unlinkFace(itemOf(faceId, FACE));
    drop(faceId);
  }

  // --- plain data -----------------------------------------------------------

  // Frozen, and the same object until the shape changes. The document compares
  // every shape on each move of a drag, so a shape that did not change must
  // cost nothing there, however large it is.
  function toData() {
    knownData ??= Object.freeze({ id, name, nextId, points: frozenItems(POINT), edges: frozenItems(EDGE), faces: frozenItems(FACE), extras });
    return knownData;
  }

  const frozenItems = (kind) => Object.freeze(itemsOf(kind));

  // Items load in id order, so every list keeps that order as ids grow.
  function load() {
    const byId = (first, second) => first.id - second.id;
    for (const point of [...(data.points ?? [])].sort(byId)) storePoint(claimId(point.id), [...point.position]);
    for (const edge of [...(data.edges ?? [])].sort(byId)) storeEdge(claimId(edge.id), edge);
    for (const face of [...(data.faces ?? [])].sort(byId)) storeFace(claimId(face.id), face);
    if (data.nextId !== undefined) {
      if (data.nextId < nextId) throw new Error(`shape ${id}: nextId ${data.nextId} must be above the largest id in use`);
      nextId = data.nextId;
    }
  }

  load();

  return {
    get id() {
      return id;
    },
    get name() {
      return name;
    },
    get nextId() {
      return nextId;
    },
    hasPoint: (itemId) => has(itemId, POINT),
    hasEdge: (itemId) => has(itemId, EDGE),
    hasFace: (itemId) => has(itemId, FACE),
    point: (itemId) => itemOf(itemId, POINT),
    edge: (itemId) => itemOf(itemId, EDGE),
    face: (itemId) => itemOf(itemId, FACE),
    pointPosition: (itemId) => itemOf(itemId, POINT).position,
    points: () => itemsOf(POINT),
    edges: () => itemsOf(EDGE),
    faces: () => itemsOf(FACE),
    isEmpty: () => items.size === 0,
    entryEnds,
    edgesAt,
    edgesBetween,
    facesUsingEdge,
    loopPoints,
    connectedPieces,
    addPoint,
    addEdge,
    addFace,
    movePoint,
    updateEdge,
    updateFace,
    removePoint,
    removeEdge,
    removeFace,
    toData,
  };
}

// The fields of a face that belong to the user, such as detail and extras:
// everything except its id and loops. Edits that split or merge faces carry
// these over (see "Edits that keep face fields" in docs/format-v3.md).
export function faceFields(face) {
  const { id, loops, ...fields } = face;
  return structuredClone(fields);
}

// The ids of the lines that a face uses, each once, in loop order.
export function edgeIdsOf(face) {
  return [...new Set(face.loops.flat().map(Math.abs))];
}

// The ids of the points that a face uses, each once, holes included.
export function pointIdsOf(shape, face) {
  return [...new Set(face.loops.flatMap(shape.loopPoints))];
}

// The faces with a line that ends at the point, in id order.
export function facesAtPoint(shape, pointId) {
  return [...new Set(shape.edgesAt(pointId).flatMap((edgeId) => shape.facesUsingEdge(edgeId)))].sort(byNumber);
}

// The point at the other end of a line. A closed line gives the same point.
export function otherEnd(edge, pointId) {
  return edge.a === pointId ? edge.b : edge.a;
}

// Removes those of the lines that no face uses, and then those of the points
// that no line uses.
export function removeUnused(shape, edgeIds, pointIds) {
  for (const edgeId of edgeIds) if (shape.hasEdge(edgeId) && !shape.facesUsingEdge(edgeId).length) shape.removeEdge(edgeId);
  for (const pointId of pointIds) if (shape.hasPoint(pointId) && !shape.edgesAt(pointId).length) shape.removePoint(pointId);
}
