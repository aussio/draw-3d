// The clean up preview: what Clean up would change in one object, found by
// running the real clean up on a copy of the scene. The scene itself never
// changes, and the preview can never disagree with Clean up.
import { cleanUp } from './cleanUp.js';
import { createScene } from '../doc/scene.js';

// Returns the ids, in the scene as it is now, of what Clean up with this
// weld distance would change:
//   points  the points that would join another point or go
//   lines   the lines that would go or get new ends
//   faces   the faces that would go, get new loops, or bend because one
//           of their lines would get new ends
//   joins   each weld as [from, into], in the order Clean up makes them
//   removed what cleanUp returns: how many points, lines and faces would go,
//           and `changed`
export function previewCleanUp(scene, { objectId, weldDistance }) {
  const shape = scene.shapeOfObject(objectId);
  const copy = createScene(scene.toData());
  const joins = [];
  const removed = cleanUp(copy, { objectId, weldDistance, onWeld: (from, into) => joins.push([from, into]) });
  const after = copy.shapeOfObject(objectId);
  const joined = new Set(joins.flat());
  const points = shape
    .points()
    .filter((point) => joined.has(point.id) || !after.hasPoint(point.id))
    .map((point) => point.id);
  const lines = shape
    .edges()
    .filter((edge) => !after.hasEdge(edge.id) || !sameItem(edge, after.edge(edge.id)))
    .map((edge) => edge.id);
  const changedLines = new Set(lines);
  const faces = shape
    .faces()
    .filter((face) => !after.hasFace(face.id) || !sameItem(face, after.face(face.id)) || face.loops.flat().some((entry) => changedLines.has(Math.abs(entry))))
    .map((face) => face.id);
  return { objectId, points, lines, faces, joins, removed };
}

// Items are frozen plain data, so their text, with the keys in one order,
// tells whether they differ.
function sameItem(first, second) {
  return itemText(first) === itemText(second);
}

function itemText(item) {
  return JSON.stringify(item, (key, value) => (isPlainObject(value) ? Object.fromEntries(Object.entries(value).sort(byKey)) : value));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function byKey([first], [second]) {
  return first < second ? -1 : first > second ? 1 : 0;
}
