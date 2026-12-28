// The scene: every object and shape, the model-wide id counter for their
// string ids, plain data in and out, and the one world-to-object conversion.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { deepFreeze } from '../core/freeze.js';
import { FIRST_ID, createShape } from './shape.js';

// The kind letters of the model's string ids, and the form of every such id.
export const SHAPE_LETTER = 's';
export const OBJECT_LETTER = 'o';
export const STRING_ID_PATTERN = /^([a-z])([1-9][0-9]*)$/;

// An object with no name shows as "Object 4", from its id.
const UNNAMED_OBJECT_START = 'Object';

// The transform of an object that is not moved, turned or scaled.
export const IDENTITY_TRANSFORM = Object.freeze({ translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
const EMPTY_MODEL = Object.freeze({ shapes: [], objects: [] });

// A scene made from the `model` part of plain scene data (see the top of
// format/sceneFormat.js). Keys with a default may be left out.
export function createScene(model = EMPTY_MODEL) {
  const shapes = new Map();
  const objects = new Map();
  // Ids of every kind share one counter, so one number names one item.
  const usedNumbers = new Map();
  let nextId = FIRST_ID;
  let extras = {};

  // --- ids ------------------------------------------------------------------

  function takeId(letter) {
    return `${letter}${nextId}`;
  }

  function claimId(id, letter) {
    const match = typeof id === 'string' && STRING_ID_PATTERN.exec(id);
    if (!match || match[1] !== letter) throw new Error(`id ${JSON.stringify(id)} must be "${letter}" and a whole number`);
    const number = Number(match[2]);
    if (usedNumbers.has(number)) throw new Error(`id ${id} has the same number as ${usedNumbers.get(number)}, and ids share one counter`);
    usedNumbers.set(number, id);
    nextId = Math.max(nextId, number + 1);
    return id;
  }

  function releaseId(id) {
    usedNumbers.delete(idNumber(id));
  }

  // --- reading --------------------------------------------------------------

  function object(objectId) {
    const found = objects.get(objectId);
    if (!found) throw new Error(`object ${objectId} does not exist`);
    return found;
  }

  function shape(shapeId) {
    const found = shapes.get(shapeId);
    if (!found) throw new Error(`shape ${shapeId} does not exist`);
    return found;
  }

  // The shape an object places. Every edit works on one of these.
  function shapeOfObject(objectId) {
    const shapeId = object(objectId).shape;
    if (shapeId === null) throw new Error(`object ${objectId} has no shape`);
    return shape(shapeId);
  }

  function objectsUsingShape(shapeId) {
    return [...objects.values()].filter((item) => item.shape === shapeId).map((item) => item.id);
  }

  // --- changes --------------------------------------------------------------

  // A new shape from plain shape data. It takes a new id unless the data
  // brings one.
  function addShape(data = {}) {
    const id = claimId(data.id ?? takeId(SHAPE_LETTER), SHAPE_LETTER);
    const created = createShape({ ...data, id });
    shapes.set(id, created);
    return created;
  }

  // fields: optional id, name, shape, transform and extras. Returns the id.
  function addObject(fields = {}) {
    const id = claimId(fields.id ?? takeId(OBJECT_LETTER), OBJECT_LETTER);
    storeObject({ ...fields, id });
    return id;
  }

  function storeObject(fields) {
    const shapeId = fields.shape ?? null;
    if (shapeId !== null) shape(shapeId);
    const item = {
      id: fields.id,
      name: fields.name ?? '',
      shape: shapeId,
      transform: { ...IDENTITY_TRANSFORM, ...fields.transform },
      extras: fields.extras ?? {},
    };
    objects.set(item.id, deepFreeze(structuredClone(item)));
  }

  function updateObject(objectId, changes) {
    storeObject({ ...object(objectId), ...changes, id: objectId });
  }

  function removeObject(objectId) {
    object(objectId);
    objects.delete(objectId);
    releaseId(objectId);
  }

  function removeShape(shapeId) {
    shape(shapeId);
    const users = objectsUsingShape(shapeId);
    if (users.length) throw new Error(`shape ${shapeId} is still used by ${users.join(', ')}`);
    shapes.delete(shapeId);
    releaseId(shapeId);
  }

  // --- world and object space -----------------------------------------------

  // Converts between world space and one object's space. Edits take object
  // space; tools convert through here and nowhere else.
  function space(objectId) {
    const { translation, rotation, scale } = object(objectId).transform;
    const quaternion = new Quaternion(...rotation);
    const toWorldMatrix = new Matrix4().compose(new Vector3(...translation), quaternion, new Vector3(...scale));
    const toObjectMatrix = toWorldMatrix.clone().invert();
    const inverseRotation = quaternion.clone().invert();
    return {
      toObject: (position) => new Vector3(...position).applyMatrix4(toObjectMatrix).toArray(),
      toWorld: (position) => new Vector3(...position).applyMatrix4(toWorldMatrix).toArray(),
      // Scale is the same on every axis, so a direction only turns.
      directionToObject: (direction) => new Vector3(...direction).applyQuaternion(inverseRotation).toArray(),
      directionToWorld: (direction) => new Vector3(...direction).applyQuaternion(quaternion).toArray(),
    };
  }

  // --- plain data -----------------------------------------------------------

  function toData() {
    return {
      nextId,
      shapes: [...shapes.values()].sort(byIdNumber).map((item) => item.toData()),
      objects: structuredClone([...objects.values()].sort(byIdNumber)),
      extras: structuredClone(extras),
    };
  }

  // Replaces everything with the given model data. The scene stays the same
  // object, so code that holds it sees the new content.
  function fromData(data) {
    shapes.clear();
    objects.clear();
    usedNumbers.clear();
    nextId = FIRST_ID;
    extras = structuredClone(data.extras ?? {});
    (data.shapes ?? []).forEach(addShape);
    (data.objects ?? []).forEach(addObject);
    if (data.nextId !== undefined) {
      if (data.nextId < nextId) throw new Error(`nextId ${data.nextId} must be above the largest id in use`);
      nextId = data.nextId;
    }
  }

  // The given objects and the shapes they use, as model data with no view:
  // what a library tile stores. The model counter starts after the largest id
  // it holds, so the file leaves it out.
  function extract(objectIds) {
    const picked = [...new Set(objectIds)].map(object).sort(byIdNumber);
    const shapeIds = [...new Set(picked.map((item) => item.shape).filter((shapeId) => shapeId !== null))];
    const pickedShapes = shapeIds.map(shape).sort(byIdNumber);
    const largest = Math.max(0, ...[...picked, ...pickedShapes].map((item) => idNumber(item.id)));
    return {
      nextId: largest + 1,
      shapes: pickedShapes.map((item) => item.toData()),
      objects: structuredClone(picked),
      extras: {},
    };
  }

  fromData(model);

  return {
    get nextId() {
      return nextId;
    },
    objects: () => [...objects.values()],
    shapes: () => [...shapes.values()],
    hasObject: (objectId) => objects.has(objectId),
    hasShape: (shapeId) => shapes.has(shapeId),
    object,
    shape,
    shapeOfObject,
    objectsUsingShape,
    addShape,
    addObject,
    updateObject,
    removeObject,
    removeShape,
    space,
    toData,
    fromData,
    extract,
  };
}

// The number in a string id such as "o4". A point, line or face id is a
// number already and comes back as it is.
export function idNumber(id) {
  return typeof id === 'number' ? id : Number(id.slice(1));
}

// The name to show for an object: its own name, or "Object 4" from its id
// when it has none.
export function objectName(object) {
  return object.name || `${UNNAMED_OBJECT_START} ${idNumber(object.id)}`;
}

function byIdNumber(first, second) {
  return idNumber(first.id) - idNumber(second.id);
}
