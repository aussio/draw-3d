// Helpers for the tool tests: a document from a test
// shape, a session on it, the tool, and pen events along world positions.
import { STRAIGHT_CURVE } from '../../src/core/curves.js';
import { drawLine } from '../../src/modeling/edits.js';
import { createSession } from '../../src/app/session.js';
import { toolEvent } from '../../src/input/pointer.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { memoryStorage } from '../app/fakes.js';
import { queryParts } from '../query/viewHelpers.js';

// The camera of the draw tool tests: the box shows its top, front and right.
const CAMERA = [3, 4, 5];
const TARGET = [0.5, 0.5, 0.5];
// A drag passes through this many pen spots, so it looks like a real drag.
const DRAG_SPOTS = 10;
// Enough pen spots for a circle that looks round.
const CIRCLE_SPOTS = 48;

// `createTool(context)` makes the tool under test. `camera` is { position,
// target }, such as the one in a saved view.
export function toolSetup(fileName, createTool, settingChanges = {}, camera = { position: CAMERA, target: TARGET }) {
  const parts = queryParts(fileName, camera.position, camera.target);
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document: parts.doc });
  for (const [name, value] of Object.entries(settingChanges)) session.setSetting(name, value);
  const tool = createTool({ document: parts.doc, session, viewport: parts.viewport, picking: parts.picking, snapping: parts.snapping });
  return { ...parts, session, tool };
}

export function penEvent(setup, screen, pressed, keys = {}) {
  return toolEvent({ screen, pressed, keys, settings: setup.session.settings });
}

// Presses at the world position `from`, moves to `to` in a few steps, and
// returns the feedback before the pen lifts. `lift` false leaves the pen down.
export function dragBetween(setup, from, to, { lift = true } = {}) {
  const a = setup.viewport.toScreen(from);
  const b = setup.viewport.toScreen(to);
  setup.tool.down(penEvent(setup, a, true));
  for (let step = 1; step <= DRAG_SPOTS; step++) {
    const share = step / DRAG_SPOTS;
    setup.tool.move(penEvent(setup, [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share], true));
  }
  const feedback = setup.tool.feedback();
  if (lift) setup.tool.up(penEvent(setup, b, false));
  return feedback;
}

// Presses at the first world position, moves through the rest and lifts at
// the last. Returns the feedback before the pen lifts, as dragBetween does.
export function dragThrough(setup, positions, { lift = true } = {}) {
  const screens = positions.map(setup.viewport.toScreen);
  setup.tool.down(penEvent(setup, screens[0], true));
  for (const screen of screens.slice(1)) setup.tool.move(penEvent(setup, screen, true));
  const feedback = setup.tool.feedback();
  if (lift) setup.tool.up(penEvent(setup, screens.at(-1), false));
  return feedback;
}

// The spots of a circle on a level plane, from its side toward +X all the way
// round and back to the first spot, bit for bit.
export function levelCircle([x, y, z], radius) {
  const spots = Array.from({ length: CIRCLE_SPOTS }, (_, step) => {
    const angle = (step / CIRCLE_SPOTS) * 2 * Math.PI;
    return [x + radius * Math.cos(angle), y, z + radius * Math.sin(angle)];
  });
  return [...spots, spots[0]];
}

// A press and a lift at one world position.
export function tapAt(setup, position) {
  const screen = setup.viewport.toScreen(position);
  setup.tool.down(penEvent(setup, screen, true));
  setup.tool.up(penEvent(setup, screen, false));
}

// The position of a point in the file's first object, which the test shapes
// place with no transform.
export function pointPosition(doc, pointId, objectId = 'o2') {
  return doc.scene.shapeOfObject(objectId).pointPosition(pointId);
}

// Adds a new object with one straight line, and returns its id.
export function addLineObject(doc, from, to) {
  return doc.edit('Add a line', (scene) => drawLine(scene, { objectId: null, start: { position: from }, end: { position: to }, curve: STRAIGHT_CURVE, segments: 1, detail: 1 })).objectId;
}
