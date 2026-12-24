// Builds the test shapes in test/shapes/ as plain scene data. writeShapes.js
// writes them, and a test checks that the saved files still match.

// Ids in one shape share one counter, which starts here.
const FIRST_ID = 1;
const SHAPE_ID = 's1';
const OBJECT_ID = 'o2';

// The box is a 1 m cube from the origin.
const BOX_SIZE = 1;

// The donut is a 2 m by 2 m block, 1 m deep along Z, with a 1 m square
// tunnel through its front and back.
const DONUT_WIDTH = 2;
const DONUT_DEPTH = 1;
const TUNNEL_LOW = 0.5;
const TUNNEL_HIGH = 1.5;

// The flat face with a hole: a 2 m square with a 1 m square hole.
const HOLE_FACE_SIZE = 2;
const HOLE_LOW = 0.5;
const HOLE_HIGH = 1.5;

// Strokes: drawn path lines across a 1 m square. Their values have 4
// decimals, as the app rounds them.
const STROKE_SQUARE_SIZE = 1;
const STROKE_SEGMENTS = 16;
const FLAT_NORMAL = [0, 0, 1];
const UPRIGHT_NORMAL = [0, 1, 0];
const GENTLE_WAVE = [[0.25, 0.04], [0.5, -0.03], [0.75, 0.02]];
// The pen runs out, turns back past the straight line, and runs out again in
// a few hundredths of the length: a sharp zigzag that nearly reverses.
const DOUBLING_BACK = [[0.2, 0.05], [0.45, 0.4], [0.46, -0.3], [0.47, 0.35], [0.8, 0.05]];
const SMALL_BUMP = [[0.5, 0.1]];

// The disc: one closed path line round a circle of this radius on the
// ground, and a face inside it. It starts at the circle's lowest Y.
const DISC_RADIUS = 0.5;
const DISC_CORNERS = 16;
const DISC_SEGMENTS = 32;
const DISC_U = [1, 0, 0];
// Closed path points are meters, which the app rounds to 6 decimals.
const METER_DECIMALS = 6;

// The scene with cut lines: two cut lines through the box, one straight and
// one drawn, seen from a camera up and to the right.
const CAMERA = { position: [3, 2.5, 3], target: [0.5, 0.5, 0.5] };
const STRAIGHT_CUT = { a: [-0.5, 0.5, 0.5], b: [1.5, 0.5, 0.5] };
const DRAWN_CUT = { a: [0.5, -0.5, 0.25], b: [0.5, 1.5, 0.25], curve: { type: 'path', n: [0, 0, 1], points: [[0.5, 0.1]] } };
const CUT_SCENE_SETTINGS = { gridSize: 0.25, snapToGrid: false };

// Every test shape by its file name.
export function buildTestShapes() {
  return {
    'box.json': buildBox(),
    'donut.json': buildDonut(),
    'faceWithHole.json': buildFaceWithHole(),
    'strokes.json': buildStrokes(),
    'cutLines.json': buildCutLines(),
    'disc.json': buildDisc(),
  };
}

function buildBox() {
  return sceneOf('Box', boxShape());
}

// Corners 1 to 4 are the back (z = 0) and 5 to 8 the front, each running
// counterclockwise seen from the front. Each face lists its corners
// counterclockwise seen from outside.
function boxShape() {
  const corners = squareCorners(0, BOX_SIZE, 0).concat(squareCorners(0, BOX_SIZE, BOX_SIZE));
  const builder = createShapeBuilder(corners);
  for (const faceCorners of [[5, 6, 7, 8], [1, 4, 3, 2], [2, 3, 7, 6], [1, 5, 8, 4], [4, 8, 7, 3], [1, 2, 6, 5]]) builder.addFace([faceCorners]);
  return builder.shape();
}

// Corners 1 to 4 and 5 to 8 are the outer back and front, 9 to 12 and 13 to
// 16 the tunnel's back and front. The front and back faces have the tunnel
// as a hole, which runs clockwise seen from outside. The tunnel walls face
// into the tunnel, away from the solid.
function buildDonut() {
  const corners = [
    ...squareCorners(0, DONUT_WIDTH, 0),
    ...squareCorners(0, DONUT_WIDTH, DONUT_DEPTH),
    ...squareCorners(TUNNEL_LOW, TUNNEL_HIGH, 0),
    ...squareCorners(TUNNEL_LOW, TUNNEL_HIGH, DONUT_DEPTH),
  ];
  const builder = createShapeBuilder(corners);
  builder.addFace([[5, 6, 7, 8], [13, 16, 15, 14]]);
  builder.addFace([[1, 4, 3, 2], [9, 10, 11, 12]]);
  for (const faceCorners of [[2, 3, 7, 6], [1, 5, 8, 4], [4, 8, 7, 3], [1, 2, 6, 5]]) builder.addFace([faceCorners]);
  for (const faceCorners of [[9, 12, 16, 13], [10, 14, 15, 11], [9, 13, 14, 10], [12, 11, 15, 16]]) builder.addFace([faceCorners]);
  return sceneOf('Donut', builder.shape());
}

// One flat face that fronts +Z: the outline runs counterclockwise seen from
// +Z, and the hole clockwise.
function buildFaceWithHole() {
  const corners = [...squareCorners(0, HOLE_FACE_SIZE, 0), ...squareCorners(HOLE_LOW, HOLE_HIGH, 0)];
  const builder = createShapeBuilder(corners);
  builder.addFace([[1, 2, 3, 4], [5, 8, 7, 6]]);
  return sceneOf('Face with hole', builder.shape());
}

// Four lines around a square with no face: three strokes and one straight
// line. The second stroke doubles back.
function buildStrokes() {
  const builder = createShapeBuilder(squareCorners(0, STROKE_SQUARE_SIZE, 0));
  builder.addEdge(1, 2, { segments: STROKE_SEGMENTS, curve: strokeCurve(FLAT_NORMAL, GENTLE_WAVE) });
  builder.addEdge(2, 3, { segments: STROKE_SEGMENTS, smooth: true, curve: strokeCurve(FLAT_NORMAL, DOUBLING_BACK) });
  builder.addEdge(3, 4, { segments: STROKE_SEGMENTS, curve: strokeCurve(UPRIGHT_NORMAL, SMALL_BUMP) });
  builder.addEdge(4, 1);
  return sceneOf('Strokes', builder.shape());
}

// One point, one closed line that starts and ends on it, and a face whose
// outline is that one line. The circle runs counterclockwise seen from +Z,
// so the face fronts +Z.
function buildDisc() {
  const start = [DISC_RADIUS, 0, 0];
  const points = Array.from({ length: DISC_CORNERS - 1 }, (unused, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * (index + 1)) / DISC_CORNERS;
    const x = DISC_RADIUS * Math.cos(angle);
    const y = DISC_RADIUS + DISC_RADIUS * Math.sin(angle);
    return [x, y].map((value) => Number(value.toFixed(METER_DECIMALS)) + 0);
  });
  const builder = createShapeBuilder([start]);
  const edgeId = builder.addEdge(1, 1, { segments: DISC_SEGMENTS, curve: { type: 'path', n: FLAT_NORMAL, u: DISC_U, points } });
  builder.addFaceOfEdges([[edgeId]]);
  return sceneOf('Disc', builder.shape());
}

function buildCutLines() {
  const scene = sceneOf('Box', boxShape());
  scene.view = { camera: CAMERA, cuts: [STRAIGHT_CUT, DRAWN_CUT], settings: CUT_SCENE_SETTINGS };
  return scene;
}

function sceneOf(name, shape) {
  return { model: { shapes: [shape], objects: [{ id: OBJECT_ID, name, shape: SHAPE_ID }] } };
}

function strokeCurve(normal, points) {
  return { type: 'path', n: normal, points };
}

// The 4 corners of a square across X and Y at depth z, counterclockwise seen
// from +Z.
function squareCorners(low, high, z) {
  return [[low, low, z], [high, low, z], [high, high, z], [low, high, z]];
}

// Builds one shape from corner positions. Corners get ids 1, 2, 3 and so on,
// in order. A face lists each loop by corner ids; the builder reuses the
// edge between two corners if there is one, in either direction, and
// otherwise adds it.
function createShapeBuilder(corners) {
  let nextId = FIRST_ID;
  const points = corners.map((position) => ({ id: nextId++, position }));
  const edges = [];
  const faces = [];

  function addEdge(a, b, fields = {}) {
    const edge = { id: nextId++, a, b, ...fields };
    edges.push(edge);
    return edge.id;
  }

  function loopEntry(start, end) {
    const forward = edges.find((edge) => edge.a === start && edge.b === end);
    if (forward) return forward.id;
    const backward = edges.find((edge) => edge.a === end && edge.b === start);
    if (backward) return -backward.id;
    return addEdge(start, end);
  }

  function addFace(cornerLoops) {
    const loops = cornerLoops.map((loop) => loop.map((corner, index) => loopEntry(corner, loop[(index + 1) % loop.length])));
    faces.push({ id: nextId++, loops });
  }

  // A face whose loops list edge ids as they are, for loops that a corner
  // list cannot name, such as one closed line.
  function addFaceOfEdges(loops) {
    faces.push({ id: nextId++, loops });
  }

  function shape() {
    return { id: SHAPE_ID, points, edges, faces };
  }

  return { addEdge, addFace, addFaceOfEdges, shape };
}
