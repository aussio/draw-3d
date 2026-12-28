// Openings and extra faces: the lines that keep a shape from being a clean,
// closed solid. In a closed solid every line has exactly 2 faces. A line
// with 1 face is the edge of a hole, an opening. A line with 3 or more
// faces has an inside wall or faces on top of each other. A line with no
// face is a plain drawn line, so it is no problem.

// Every line of a closed solid has exactly this many faces.
export const SOLID_FACE_COUNT = 2;

// For every object that places a shape: its opening lines and its lines
// with extra faces, as sorted line ids, and how many openings it has. An
// opening is one group of 1-face lines joined end to end. The totals add up
// every object. A shape that two objects place counts twice, because it
// shows twice, as the counts in the status line do.
export function findOpenings(scene) {
  const objects = [];
  for (const object of scene.objects()) {
    if (object.shape === null) continue;
    const found = shapeOpenings(scene.shape(object.shape));
    if (found.openingLines.length || found.extraFaceLines.length) objects.push({ objectId: object.id, ...found });
  }
  return Object.freeze({
    objects,
    openings: sum(objects, (found) => found.openings),
    openingLines: sum(objects, (found) => found.openingLines.length),
    extraFaceLines: sum(objects, (found) => found.extraFaceLines.length),
  });
}

// The opening lines and the lines with extra faces of one shape.
export function shapeOpenings(shape) {
  const uses = faceUses(shape.faces());
  const openingLines = [];
  const extraFaceLines = [];
  for (const edge of shape.edges()) {
    const count = uses.get(edge.id) ?? 0;
    if (count === 1) openingLines.push(edge.id);
    if (count > SOLID_FACE_COUNT) extraFaceLines.push(edge.id);
  }
  return { openingLines, extraFaceLines, openings: groupCount(shape, openingLines) };
}

// How many times the faces use each line. A face whose outline runs along
// a line twice, out and back, closes that line by itself, so each use
// counts. A map from line id to count, with no entry for a line that no face
// uses.
export function faceUses(faces) {
  const uses = new Map();
  for (const face of faces) {
    for (const loop of face.loops) {
      for (const entry of loop) uses.set(Math.abs(entry), (uses.get(Math.abs(entry)) ?? 0) + 1);
    }
  }
  return uses;
}

// How many groups the lines make, where lines that share a point are in
// one group.
function groupCount(shape, edgeIds) {
  const leaders = new Map();
  const leaderOf = (pointId) => {
    if (!leaders.has(pointId)) leaders.set(pointId, pointId);
    while (leaders.get(pointId) !== pointId) pointId = leaders.get(pointId);
    return pointId;
  };
  for (const edgeId of edgeIds) {
    const edge = shape.edge(edgeId);
    const first = leaderOf(edge.a);
    const second = leaderOf(edge.b);
    if (first !== second) leaders.set(second, first);
  }
  return [...leaders.keys()].filter((pointId) => leaderOf(pointId) === pointId).length;
}

function sum(items, valueOf) {
  return items.reduce((total, item) => total + valueOf(item), 0);
}
