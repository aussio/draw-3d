// Reads, checks and writes scene files in format version 4 (docs/format-v4.md).
// It also reads version 3 files (docs/format-v3.md) and upgrades them on the
// way in, so the rest of the app only sees version 4.
// One field table per item kind drives the reader, the checks and the writer.
//
// Plain scene data is what readScene returns and what writeScene and
// checkScene take. It follows the file, with three differences:
//
//   { model, view }        the file without `format` and `version`
//   model  { nextId, shapes, objects, extras }
//   shape  { id, name, nextId, points, edges, faces, extras }
//   point  { id, position: [x, y, z] }          (the file writes [id, x, y, z])
//   edge   { id, a, b, segments, smooth, curve, extras }
//   curve  { type: 'line' }, { type: 'path', n, points } (open) or
//          { type: 'path', n, u, points } (closed)
//   face   { id, loops, detail, extras }
//   object { id, name, shape, transform: { translation, rotation, scale }, extras }
//   view   null, or { camera: { position, target }, cuts, settings }
//   cut    { a, b, curve }
//
// readScene fills in every default, so each key above is always there: a
// straight line has `curve: { type: 'line' }`, a missing `nextId` becomes one
// more than the largest id, a group has `shape: null`, and a file without
// `view` gives `view: null`. writeScene and checkScene accept data with any
// defaulted key left out, and the writer leaves every default out of the file.
// Lists keep their order in memory; the writer sorts the lists of items with
// ids. Fields whose feature has not landed (materials, images, `uv`,
// `backMaterial`, `material` and `parent`) do not exist in plain data.
//
// Every problem names its place as a path from the top of the file, such as
// `model.shapes[0].edges[12].b: point 57 does not exist`. Point parts use the
// file's array places: `points[3][0]` is the id and `points[3][1]` is x.
import { curves } from '../core/curves.js';
import { DETAIL_LIMIT, SEGMENTS_LIMIT } from '../core/settings.js';

const FORMAT_NAME = 'line-cube-scene';
const FORMAT_VERSION = 4;
// The older version that the reader upgrades. Its `stroke` curve has the
// same numbers as a `path`; only the meaning of t changed.
const OLD_FORMAT_VERSION = 3;
const OLD_CURVE_TYPE = 'stroke';
const NEW_CURVE_TYPE = 'path';

// A file over 64 MB is refused before it is parsed.
const BYTES_PER_MEGABYTE = 1024 * 1024;
const FILE_SIZE_LIMIT_MEGABYTES = 64;
export const FILE_SIZE_LIMIT = FILE_SIZE_LIMIT_MEGABYTES * BYTES_PER_MEGABYTE;
// One UTF-16 unit of text takes at most 3 bytes in UTF-8.
const MOST_BYTES_PER_TEXT_UNIT = 3;

// Meters from the origin on any one axis.
const COORDINATE_LIMIT = 10000;

// Ids are whole numbers from 1 to this, the largest 32-bit signed integer.
const ID_LIMIT = 2147483647;
const SMALLEST_ID = 1;

// `segments` and `detail` count pieces, so they start at 1.
const SMALLEST_COUNT = 1;

// The kind letters of the model's string ids.
const SHAPE_LETTER = 's';
const OBJECT_LETTER = 'o';
const STRING_ID_PATTERN = /^([a-z])([1-9][0-9]*)$/;

// A point is written as [id, x, y, z].
const POINT_ARRAY_LENGTH = 4;
const POINT_KEYS = ['id', 'position'];

// A rotation may be off unit length by this much, which allows a quaternion
// that was typed or rounded to 4 decimals.
const UNIT_QUATERNION_TOLERANCE = 0.0001;
const QUATERNION_LENGTH = 4;

const INDENT = '  ';

const STRAIGHT_CURVE = { type: 'line' };
const IDENTITY_TRANSFORM = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };

// Where the data comes from. A file writes points as arrays and carries
// `format` and `version`; plain data does not.
const FROM_FILE = 'file';
const FROM_DATA = 'data';

const PROBLEM_NAME = 'SceneFormatProblem';
// The place of a problem with the whole text, not one key.
const WHOLE_FILE = 'file';

// Field rows. Each row is one key of an item, in the file's key order.
//   key           the name in the file and in plain data
//   constant      a value the file must hold; it is not kept in plain data
//   required      the key has no default and must be there
//   default       the value a missing key means; a function gets the item
//   check         (value, place) throws a problem for a bad value. extras
//                 and settings take any JSON object and keep it as it is.
//   item          the kind of a nested item
//   list          the kind of each item in a list; one item per line
//   notSupported  a planned key that the reader refuses until its feature lands
//   optional      the key has no default; when it is missing, the item has
//                 no such key
const EXTRAS_FIELD = { key: 'extras', default: {}, check: checkFreeObject };

// A kind is { fields } or { fieldsByType } (the curve, whose keys depend on
// its type) or { read, write } (the point, which the file writes as an
// array). `block` kinds are written over several lines; the rest on one line.
const KINDS = {
  file: {
    block: true,
    fields: [
      { key: 'format', constant: FORMAT_NAME },
      { key: 'version', constant: FORMAT_VERSION },
      { key: 'model', required: true, item: 'model' },
      { key: 'view', default: null, item: 'view' },
    ],
  },
  model: {
    block: true,
    fields: [
      { key: 'nextId', default: nextModelId, check: checkNextId },
      { key: 'materials', notSupported: true },
      { key: 'images', notSupported: true },
      { key: 'shapes', default: [], list: 'shape' },
      { key: 'objects', default: [], list: 'object' },
      EXTRAS_FIELD,
    ],
  },
  shape: {
    block: true,
    fields: [
      { key: 'id', required: true, check: stringIdCheck(SHAPE_LETTER) },
      { key: 'name', default: '', check: checkName },
      { key: 'nextId', default: nextShapeId, check: checkNextId },
      { key: 'points', default: [], list: 'point' },
      { key: 'edges', default: [], list: 'edge' },
      { key: 'faces', default: [], list: 'face' },
      EXTRAS_FIELD,
    ],
  },
  point: { hasId: true, read: readPoint, write: writePoint },
  edge: {
    fields: [
      { key: 'id', required: true, check: checkLocalId },
      { key: 'a', required: true, check: checkLocalId },
      { key: 'b', required: true, check: checkLocalId },
      { key: 'segments', default: 1, check: wholeNumberCheck(SEGMENTS_LIMIT) },
      { key: 'smooth', default: false, check: checkBoolean },
      { key: 'curve', default: STRAIGHT_CURVE, item: 'curve' },
      EXTRAS_FIELD,
    ],
  },
  // The numbers inside a curve are checked against its end positions later,
  // by the curve table's own check.
  curve: {
    fieldsByType: {
      line: [{ key: 'type', required: true }],
      // A closed path has `u`; an open one does not.
      path: [
        { key: 'type', required: true },
        { key: 'n', required: true, check: checkFiniteNumbers },
        { key: 'u', optional: true, check: checkFiniteNumbers },
        { key: 'points', required: true, check: checkFiniteNumbers },
      ],
    },
  },
  face: {
    fields: [
      { key: 'id', required: true, check: checkLocalId },
      { key: 'loops', required: true, check: checkLoopShapes },
      { key: 'detail', default: 1, check: wholeNumberCheck(DETAIL_LIMIT) },
      { key: 'material', notSupported: true },
      { key: 'backMaterial', notSupported: true },
      { key: 'uv', notSupported: true },
      EXTRAS_FIELD,
    ],
  },
  object: {
    fields: [
      { key: 'id', required: true, check: stringIdCheck(OBJECT_LETTER) },
      { key: 'name', default: '', check: checkName },
      { key: 'parent', notSupported: true },
      { key: 'shape', default: null, check: stringIdCheck(SHAPE_LETTER) },
      { key: 'transform', default: IDENTITY_TRANSFORM, item: 'transform' },
      EXTRAS_FIELD,
    ],
  },
  transform: {
    fields: [
      { key: 'translation', default: IDENTITY_TRANSFORM.translation, check: checkVector },
      { key: 'rotation', default: IDENTITY_TRANSFORM.rotation, check: checkRotation },
      { key: 'scale', default: IDENTITY_TRANSFORM.scale, check: checkScale },
    ],
  },
  view: {
    block: true,
    fields: [
      { key: 'camera', required: true, item: 'camera' },
      { key: 'cuts', default: [], list: 'cut' },
      // Kept as they are. The app tests them against the settings table when
      // it opens the file, and drops bad values there.
      { key: 'settings', default: {}, check: checkFreeObject },
    ],
  },
  camera: {
    fields: [
      { key: 'position', required: true, check: checkVector },
      { key: 'target', required: true, check: checkVector },
    ],
  },
  cut: {
    fields: [
      { key: 'a', required: true, check: checkPosition },
      { key: 'b', required: true, check: checkPosition },
      { key: 'curve', default: STRAIGHT_CURVE, item: 'curve' },
    ],
  },
};

// ---------------------------------------------------------------------------
// The three entry points.

// Plain scene data from the text of a file. Throws an error whose message
// names the place of the first problem.
export function readScene(text) {
  checkFileSize(text);
  const parsed = parseJson(text);
  return completeScene(upgradeOldVersion(parsed), FROM_FILE);
}

// The text of a file. The same data always gives the same bytes. Throws on
// data that the reader would refuse, including NaN and Infinity.
export function writeScene(data) {
  const scene = completeScene(data, FROM_DATA);
  return `${writeItem('file', scene, '')}\n`;
}

// The first problem in plain scene data, with its place, or null.
export function checkScene(data) {
  try {
    completeScene(data, FROM_DATA);
    return null;
  } catch (error) {
    if (error.name !== PROBLEM_NAME) throw error;
    return error.message;
  }
}

// A version 3 file as version 4: each `stroke` curve, on an edge or a cut
// line, becomes a `path` with the same numbers. A stroke's points rise
// strictly inside (0, 1), so every stroke is also a good open path. Other
// input comes back as it is, and the checks report its problems.
function upgradeOldVersion(parsed) {
  if (!isPlainObject(parsed) || parsed.version !== OLD_FORMAT_VERSION) return parsed;
  const upgraded = { ...parsed, version: FORMAT_VERSION };
  const renamed = (curve) => (isPlainObject(curve) && curve.type === OLD_CURVE_TYPE ? { ...curve, type: NEW_CURVE_TYPE } : curve);
  const withCurve = (item) => (isPlainObject(item) && 'curve' in item ? { ...item, curve: renamed(item.curve) } : item);
  const mapList = (list, change) => (Array.isArray(list) ? list.map(change) : list);
  if (isPlainObject(parsed.model)) {
    const shapes = mapList(parsed.model.shapes, (shape) => (isPlainObject(shape) && 'edges' in shape ? { ...shape, edges: mapList(shape.edges, withCurve) } : shape));
    upgraded.model = 'shapes' in parsed.model ? { ...parsed.model, shapes } : parsed.model;
  }
  if (isPlainObject(parsed.view) && 'cuts' in parsed.view) upgraded.view = { ...parsed.view, cuts: mapList(parsed.view.cuts, withCurve) };
  return upgraded;
}

// Checks everything and fills in every default.
function completeScene(input, source) {
  if (!isPlainObject(input)) fail(WHOLE_FILE, 'must be an object');
  const scene = completeItem('file', input, '', source);
  checkModelLinks(scene.model);
  if (scene.view) checkCutLines(scene.view.cuts);
  return scene;
}

function fail(place, problem) {
  throwProblem(`${place}: ${problem}`);
}

// Problems carry their own name, so checkScene can tell them from bugs.
function throwProblem(message) {
  const error = new Error(message);
  error.name = PROBLEM_NAME;
  throw error;
}

function checkFileSize(text) {
  if (typeof text !== 'string') fail(WHOLE_FILE, 'must be text');
  // Text this short cannot be over the limit, so most files skip the count.
  if (text.length <= FILE_SIZE_LIMIT / MOST_BYTES_PER_TEXT_UNIT) return;
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > FILE_SIZE_LIMIT) fail(WHOLE_FILE, `is ${bytes} bytes, over the ${FILE_SIZE_LIMIT_MEGABYTES} MB limit`);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return fail(WHOLE_FILE, `is not valid JSON (${error.message})`);
  }
}

// ---------------------------------------------------------------------------
// Walking the field tables: check each key and fill in the defaults.

function completeItem(kindName, input, place, source) {
  const kind = KINDS[kindName];
  if (kind.read) return kind.read(input, place, source);
  if (!isPlainObject(input)) fail(place, 'must be an object');
  const fields = fieldsOf(kind, input, place);
  // The format and version say what the text is, so they come first.
  if (source === FROM_FILE) fields.filter((field) => 'constant' in field).forEach((field) => checkConstant(field, input, place));
  checkKnownKeys(fields, input, place, source);
  const item = {};
  for (const field of fields) completeField(field, input, item, place, source);
  // Defaults that depend on the rest of the item, such as nextId.
  for (const field of fields) {
    if (typeof field.default === 'function' && item[field.key] === undefined) item[field.key] = field.default(item);
  }
  return item;
}

function fieldsOf(kind, input, place) {
  if (kind.fields) return kind.fields;
  const typePlace = placeOf(place, 'type');
  if (!('type' in input)) fail(typePlace, 'is missing');
  if (!Object.hasOwn(kind.fieldsByType, input.type)) fail(typePlace, `unknown curve type ${JSON.stringify(input.type)}`);
  return kind.fieldsByType[input.type];
}

function checkConstant(field, input, place) {
  const fieldPlace = placeOf(place, field.key);
  if (!(field.key in input)) fail(fieldPlace, 'is missing');
  if (input[field.key] !== field.constant) {
    fail(fieldPlace, `must be ${JSON.stringify(field.constant)}, not ${JSON.stringify(input[field.key])}`);
  }
}

// A key that the version does not know is an error, so a typo shows at once.
function checkKnownKeys(fields, input, place, source) {
  const known = new Set(fields.filter((field) => source === FROM_FILE || !('constant' in field)).map((field) => field.key));
  for (const key of Object.keys(input)) {
    if (!known.has(key)) fail(placeOf(place, key), 'unknown key; keys of your own go in extras');
  }
}

function completeField(field, input, item, place, source) {
  const fieldPlace = placeOf(place, field.key);
  const present = Object.hasOwn(input, field.key) && input[field.key] !== undefined;
  if (field.notSupported) {
    if (present) fail(fieldPlace, 'not supported yet');
    return;
  }
  if ('constant' in field) return;
  if (!present) {
    if (field.required) fail(fieldPlace, 'is missing');
    if (field.optional) return;
    item[field.key] = typeof field.default === 'function' ? undefined : structuredClone(field.default);
    return;
  }
  const value = input[field.key];
  if (value === null && field.default === null) item[field.key] = null;
  else item[field.key] = completeValue(field, value, fieldPlace, source);
}

function completeValue(field, value, place, source) {
  if (field.list) {
    if (!Array.isArray(value)) fail(place, 'must be a list');
    return value.map((entry, index) => completeItem(field.list, entry, `${place}[${index}]`, source));
  }
  if (field.item) return completeItem(field.item, value, place, source);
  field.check?.(value, place);
  return structuredClone(value);
}

function placeOf(place, key) {
  return place ? `${place}.${key}` : key;
}

// ---------------------------------------------------------------------------
// Points: the file writes [id, x, y, z], plain data holds { id, position }.

function readPoint(input, place, source) {
  const parts = source === FROM_FILE ? pointPartsFromFile(input, place) : pointPartsFromData(input, place);
  checkLocalId(parts.id, `${place}[0]`);
  parts.position.forEach((coordinate, axis) => checkCoordinate(coordinate, `${place}[${axis + 1}]`));
  return { id: parts.id, position: [...parts.position] };
}

function pointPartsFromFile(input, place) {
  if (!Array.isArray(input) || input.length !== POINT_ARRAY_LENGTH) fail(place, 'must be [id, x, y, z]');
  const [id, ...position] = input;
  return { id, position };
}

function pointPartsFromData(input, place) {
  const wellFormed =
    isPlainObject(input) &&
    Object.keys(input).every((key) => POINT_KEYS.includes(key)) &&
    Array.isArray(input.position) &&
    input.position.length === POINT_ARRAY_LENGTH - 1;
  if (!wellFormed) fail(place, 'must be { id, position: [x, y, z] }');
  return input;
}

function writePoint(point) {
  return printInline([point.id, ...point.position]);
}

// ---------------------------------------------------------------------------
// Checks of single values. Each throws a problem at its place.

function checkLocalId(value, place) {
  if (!Number.isInteger(value) || value < SMALLEST_ID || value > ID_LIMIT) {
    fail(place, `must be a whole number from ${SMALLEST_ID} to ${ID_LIMIT}`);
  }
}

// nextId may sit one above the largest id, so the counter can reach it.
function checkNextId(value, place) {
  if (!Number.isInteger(value) || value < SMALLEST_ID || value > ID_LIMIT + 1) {
    fail(place, `must be a whole number from ${SMALLEST_ID} to ${ID_LIMIT + 1}`);
  }
}

function stringIdCheck(letter) {
  return (value, place) => {
    const match = typeof value === 'string' && STRING_ID_PATTERN.exec(value);
    if (!match || match[1] !== letter || Number(match[2]) > ID_LIMIT) {
      fail(place, `must be "${letter}" and a whole number from ${SMALLEST_ID} to ${ID_LIMIT}, such as "${letter}${SMALLEST_ID}"`);
    }
  };
}

function wholeNumberCheck(highest) {
  return (value, place) => {
    if (!Number.isInteger(value) || value < SMALLEST_COUNT || value > highest) {
      fail(place, `must be a whole number from ${SMALLEST_COUNT} to ${highest}`);
    }
  };
}

function checkBoolean(value, place) {
  if (typeof value !== 'boolean') fail(place, 'must be true or false');
}

function checkName(value, place) {
  if (typeof value !== 'string') fail(place, 'must be text');
}

function checkFiniteNumber(value, place) {
  if (typeof value !== 'number') fail(place, 'must be a number');
  if (!Number.isFinite(value)) fail(place, `must be a finite number, not ${value}`);
}

// Every number anywhere inside the value must be finite. The shape of the
// value is checked elsewhere.
function checkFiniteNumbers(value, place) {
  if (typeof value === 'number') checkFiniteNumber(value, place);
  if (Array.isArray(value)) value.forEach((entry, index) => checkFiniteNumbers(entry, `${place}[${index}]`));
}

function checkCoordinate(value, place) {
  checkFiniteNumber(value, place);
  if (Math.abs(value) > COORDINATE_LIMIT) fail(place, `${value} is over ${COORDINATE_LIMIT} meters from the origin`);
}

function checkNumberList(value, count, place) {
  if (!Array.isArray(value) || value.length !== count) fail(place, `must be a list of ${count} numbers`);
  value.forEach((entry, index) => checkFiniteNumber(entry, `${place}[${index}]`));
}

function checkVector(value, place) {
  checkNumberList(value, 3, place);
}

// A position in the drawing, with the coordinate limit.
function checkPosition(value, place) {
  checkVector(value, place);
  value.forEach((coordinate, axis) => checkCoordinate(coordinate, `${place}[${axis}]`));
}

function checkRotation(value, place) {
  checkNumberList(value, QUATERNION_LENGTH, place);
  if (Math.abs(Math.hypot(...value) - 1) > UNIT_QUATERNION_TOLERANCE) fail(place, 'must be a unit quaternion [x, y, z, w]');
  if (value[QUATERNION_LENGTH - 1] < 0) fail(place, 'w must not be below 0');
}

// Version 3 scales all three axes the same, so circles stay circles.
function checkScale(value, place) {
  checkVector(value, place);
  if (!value.every((entry) => entry === value[0])) fail(place, 'the three values must be equal');
  if (value[0] <= 0) fail(place, 'must be above 0');
}

// The shape of `loops`: a list of loops, each a list of signed edge ids.
// Whether the edges exist and connect is checked with the shape.
function checkLoopShapes(value, place) {
  if (!Array.isArray(value) || !value.length) fail(place, 'must be a list with at least one loop');
  value.forEach((loop, loopIndex) => {
    const loopPlace = `${place}[${loopIndex}]`;
    if (!Array.isArray(loop)) fail(loopPlace, 'must be a list of edge ids');
    if (!loop.length) fail(loopPlace, 'must not be an empty loop');
    loop.forEach((entry, index) => {
      if (!Number.isInteger(entry) || entry === 0 || Math.abs(entry) > ID_LIMIT) {
        fail(`${loopPlace}[${index}]`, 'must be an edge id, or a negative edge id for the edge run from b to a');
      }
    });
  });
}

// extras and settings: an object of plain JSON values.
function checkFreeObject(value, place) {
  if (!isPlainObject(value)) fail(place, 'must be an object');
  checkFreeValue(value, place);
}

function checkFreeValue(value, place) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') return checkFiniteNumber(value, place);
  if (Array.isArray(value)) return value.forEach((entry, index) => checkFreeValue(entry, `${place}[${index}]`));
  if (!isPlainObject(value)) fail(place, 'must be a JSON value');
  for (const [key, entry] of Object.entries(value)) checkFreeValue(entry, `${place}.${key}`);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// ---------------------------------------------------------------------------
// Checks across items: ids, links, loops and curves.

function idNumber(id) {
  return typeof id === 'number' ? id : Number(id.slice(1));
}

function largestId(ids) {
  return ids.reduce((largest, id) => Math.max(largest, idNumber(id)), 0);
}

function nextModelId(model) {
  return largestId([...model.shapes, ...model.objects].map((item) => item.id)) + 1;
}

function nextShapeId(shape) {
  return largestId([...shape.points, ...shape.edges, ...shape.faces].map((item) => item.id)) + 1;
}

// Records an id in a counter's scope. Ids in one scope share one counter, so
// one number names one item, even across kinds.
function claimId(claimed, id, place) {
  const number = idNumber(id);
  const earlier = claimed.get(number);
  if (earlier?.id === id) fail(place, `id ${id} is already used at ${earlier.place}`);
  if (earlier) fail(place, `id ${id} has the same number as ${earlier.id} at ${earlier.place}, and ids share one counter`);
  claimed.set(number, { id, place });
}

function checkNextIdAbove(nextId, claimed, place) {
  const largest = Math.max(0, ...claimed.keys());
  if (nextId <= largest) fail(place, `must be above the largest id in use, ${largest}`);
}

function checkModelLinks(model) {
  const claimed = new Map();
  model.shapes.forEach((shape, index) => claimId(claimed, shape.id, `model.shapes[${index}].id`));
  model.objects.forEach((object, index) => claimId(claimed, object.id, `model.objects[${index}].id`));
  checkNextIdAbove(model.nextId, claimed, 'model.nextId');
  const shapeIds = new Set(model.shapes.map((shape) => shape.id));
  model.objects.forEach((object, index) => {
    if (object.shape !== null && !shapeIds.has(object.shape)) fail(`model.objects[${index}].shape`, `shape ${object.shape} does not exist`);
  });
  model.shapes.forEach((shape, index) => checkShapeLinks(shape, `model.shapes[${index}]`));
}

function checkShapeLinks(shape, place) {
  const claimed = new Map();
  shape.points.forEach((point, index) => claimId(claimed, point.id, `${place}.points[${index}][0]`));
  shape.edges.forEach((edge, index) => claimId(claimed, edge.id, `${place}.edges[${index}].id`));
  shape.faces.forEach((face, index) => claimId(claimed, face.id, `${place}.faces[${index}].id`));
  checkNextIdAbove(shape.nextId, claimed, `${place}.nextId`);
  const positions = new Map(shape.points.map((point) => [point.id, point.position]));
  shape.edges.forEach((edge, index) => checkEdgeLinks(edge, positions, `${place}.edges[${index}]`));
  const edges = new Map(shape.edges.map((edge) => [edge.id, edge]));
  shape.faces.forEach((face, faceIndex) => {
    face.loops.forEach((loop, loopIndex) => checkLoop(loop, edges, `${place}.faces[${faceIndex}].loops[${loopIndex}]`));
  });
}

function checkEdgeLinks(edge, positions, place) {
  for (const end of ['a', 'b']) {
    if (!positions.has(edge[end])) fail(`${place}.${end}`, `point ${edge[end]} does not exist`);
  }
  checkCurve(edge.curve, positions.get(edge.a), positions.get(edge.b), edge.a === edge.b, place);
}

// A line from a point to itself is closed, which only some curve types allow.
function checkCurve(curve, a, b, closed, place) {
  const entry = curves[curve.type];
  if (closed && !entry.closedAllowed) fail(`${place}.b`, `ends where the line starts, and a ${curve.type} curve cannot be closed`);
  // The curve table's message starts with the key it is about.
  const problem = entry.check(curve, a, b);
  if (problem) throwProblem(`${place}.curve.${problem}`);
}

// Each entry must start where the entry before it ends, and the first must
// start where the last ends. An edge may appear twice only in opposite
// directions (a seam).
function checkLoop(loop, edges, place) {
  const runs = loop.map((entry, index) => {
    const edge = edges.get(Math.abs(entry));
    if (!edge) fail(`${place}[${index}]`, `edge ${Math.abs(entry)} does not exist`);
    return entry > 0 ? { start: edge.a, end: edge.b } : { start: edge.b, end: edge.a };
  });
  const firstUse = new Map();
  loop.forEach((entry, index) => {
    if (firstUse.has(entry)) fail(`${place}[${index}]`, `uses edge ${Math.abs(entry)} in the same direction as entry ${firstUse.get(entry)}`);
    firstUse.set(entry, index);
  });
  runs.forEach((run, index) => {
    const before = runs[(index + runs.length - 1) % runs.length];
    if (before.end !== run.start) fail(`${place}[${index}]`, `starts at point ${run.start}, but the entry before it ends at point ${before.end}`);
  });
}

function checkCutLines(cuts) {
  cuts.forEach((cut, index) => {
    const closed = cut.a.every((coordinate, axis) => coordinate === cut.b[axis]);
    checkCurve(cut.curve, cut.a, cut.b, closed, `view.cuts[${index}]`);
  });
}

// ---------------------------------------------------------------------------
// Writing: walk the same tables, leave out defaults, sort and print.

function writeItem(kindName, item, indent) {
  const kind = KINDS[kindName];
  if (kind.write) return kind.write(item);
  const innerIndent = kind.block ? indent + INDENT : '';
  const entries = fieldsOf(kind, item, '')
    .filter((field) => !field.notSupported && !isDefault(field, item))
    .map((field) => `${JSON.stringify(field.key)}: ${writeField(field, item, innerIndent, kind.block)}`);
  if (!entries.length) return '{}';
  if (!kind.block) return `{${entries.join(', ')}}`;
  return `{\n${entries.map((entry) => innerIndent + entry).join(',\n')}\n${indent}}`;
}

function writeField(field, item, indent, block) {
  if ('constant' in field) return printInline(field.constant);
  const value = item[field.key];
  if (field.list) return block ? writeList(field.list, value, indent) : printInline(value);
  if (field.item) return writeItem(field.item, value, indent);
  return printInline(value);
}

// One item per line, so a change to one item gives a one-line diff.
function writeList(kindName, items, indent) {
  const itemIndent = indent + INDENT;
  const lines = sortedById(kindName, items).map((item) => itemIndent + writeItem(kindName, item, itemIndent));
  return `[\n${lines.join(',\n')}\n${indent}]`;
}

// Lists of items with ids are sorted by the number in the id. Other lists,
// such as cut lines, keep their order.
function sortedById(kindName, items) {
  const kind = KINDS[kindName];
  const hasId = kind.hasId || kind.fields?.some((field) => field.key === 'id');
  if (!hasId) return items;
  return [...items].sort((first, second) => idNumber(first.id) - idNumber(second.id));
}

// A value is left out when it prints the same as its default.
function isDefault(field, item) {
  if ('constant' in field || field.required) return false;
  const value = item[field.key];
  if (field.optional) return value === undefined;
  const fallback = typeof field.default === 'function' ? field.default(item) : field.default;
  if (Array.isArray(fallback) && !fallback.length) return value.length === 0;
  return printInline(value) === printInline(fallback);
}

// JSON on one line, with a space after each comma and colon. Object keys are
// sorted by name; only extras and settings hold objects here.
function printInline(value) {
  if (Array.isArray(value)) return `[${value.map(printInline).join(', ')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}: ${printInline(value[key])}`).join(', ')}}`;
  }
  if (typeof value === 'number') return printNumber(value);
  return JSON.stringify(value);
}

// The shortest text that reads back to the same number, as JavaScript writes
// it. -0 is written as 0.
function printNumber(value) {
  if (!Number.isFinite(value)) throw new Error(`cannot write ${value}: numbers must be finite`);
  return value === 0 ? '0' : String(value);
}
