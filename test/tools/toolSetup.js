// Helpers for the Select, Move and Erase tests: a document from a test
// shape, a session on it, the tool, and pen events along world positions.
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

// `createTool(context)` makes the tool under test.
export function toolSetup(fileName, createTool, settingChanges = {}) {
  const parts = queryParts(fileName, CAMERA, TARGET);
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
