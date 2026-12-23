// The Draw tool: its feedback during a drag, and the one edit it makes when
// the pen lifts.
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/app/session.js';
import { toolEvent } from '../../src/input/pointer.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { createDrawTool } from '../../src/tools/drawTool.js';
import { sceneCounts } from '../../src/ui/status.js';
import { memoryStorage } from '../app/fakes.js';
import { queryParts } from '../query/viewHelpers.js';

const CAMERA = [3, 4, 5];
const TARGET = [0.5, 0.5, 0.5];
const BOX_OBJECT = 'o2';
// Box point 6 sits at (1, 0, 1), on the ground.
const GROUND_POINT = 6;
const DRAG_SPOTS = 10;
// The pen wanders this far to the side, as a share of the line's length on
// screen, so a hand-drawn line has wobble to keep.
const WOBBLE_SHARE = 0.1;

function drawSetup(fileName, settingChanges = {}) {
  const parts = queryParts(fileName, CAMERA, TARGET);
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document: parts.doc });
  for (const [name, value] of Object.entries({ handWobble: 0, ...settingChanges })) session.setSetting(name, value);
  const tool = createDrawTool({ document: parts.doc, session, viewport: parts.viewport, picking: parts.picking, snapping: parts.snapping });
  return { ...parts, session, tool };
}

function event(setup, screen, pressed, keys = {}) {
  return toolEvent({ screen, pressed, keys, settings: setup.session.settings });
}

// Presses at `from`, moves to `to` in a few steps with an optional sideways
// wobble, and returns the feedback before the pen lifts. `lift` false leaves
// the pen down.
function drag(setup, from, to, { wobble = 0, lift = true, keys = {} } = {}) {
  const a = setup.viewport.toScreen(from);
  const b = setup.viewport.toScreen(to);
  const side = [-(b[1] - a[1]), b[0] - a[0]];
  setup.tool.down(event(setup, a, true, keys));
  for (let step = 1; step <= DRAG_SPOTS; step++) {
    const share = step / DRAG_SPOTS;
    const bow = Math.sin(share * Math.PI) * wobble;
    setup.tool.move(event(setup, [a[0] + (b[0] - a[0]) * share + side[0] * bow, a[1] + (b[1] - a[1]) * share + side[1] * bow], true, keys));
  }
  setup.tool.move(event(setup, b, true, keys));
  const feedback = setup.tool.feedback();
  if (lift) setup.tool.up(event(setup, b, false, keys));
  return feedback;
}

function lastEdge(doc, objectId = BOX_OBJECT) {
  const edges = doc.toData().model.shapes.find((shape) => shape.id === doc.scene.object(objectId).shape).edges;
  return edges[edges.length - 1];
}

describe('draw tool: feedback', () => {
  it('shows only a marker while the pen hovers', () => {
    const setup = drawSetup('box.json');
    setup.tool.move(event(setup, setup.viewport.toScreen([1, 0, 1]), false));
    const feedback = setup.tool.feedback();
    expect(feedback.lines).toEqual([]);
    expect(feedback.markers).toEqual([{ position: [1, 0, 1], kind: 'snapped', label: 'point' }]);
    expect(feedback.cursor).toBe('crosshair');
  });

  it('shows the live line, the ink, the drawing plane and the status during a drag', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    const feedback = drag(setup, [2, 0, 0], [3, 0, 0], { lift: false });
    expect(feedback.lines.map((line) => line.style)).toEqual(['x', 'ink']);
    expect(feedback.lines[0].points[0]).toEqual([2, 0, 0]);
    expect(feedback.plane.rail).toBe('x');
    expect(feedback.markers.at(-1)).toEqual({ position: [3, 0, 0], kind: 'snapped', label: 'grid' });
    expect(feedback.status).toBe('Line along X · 1.00 long · on the grid');
    expect(setup.doc.canUndo).toBe(false);
  });

  it('leaves the drawing plane out when it is turned off', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x', showDrawingPlane: false });
    expect(drag(setup, [2, 0, 0], [3, 0, 0], { lift: false }).plane).toBeNull();
  });

  it('draws nothing after cancel', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [2, 0, 0], [3, 0, 0], { lift: false });
    setup.tool.cancel();
    setup.tool.up(event(setup, setup.viewport.toScreen([3, 0, 0]), false));
    expect(setup.tool.feedback().lines).toEqual([]);
    expect(setup.doc.canUndo).toBe(false);
  });
});

describe('draw tool: the edit', () => {
  it('adds one line as one undo step named Draw line', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [2, 0, 0], [3, 0, 0]);
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts())).toMatchObject({ points: 10, lines: 13 });
    expect(setup.doc.status.message).toBe('Draw line');
    setup.doc.undo();
    expect(setup.doc.canUndo).toBe(false);
  });

  it('joins the point it starts on', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [1, 0, 1], [2, 0, 1]);
    const edge = lastEdge(setup.doc);
    expect(edge.a).toBe(GROUND_POINT);
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts()).points).toBe(9);
  });

  it('makes a new object for the first line in an empty scene', () => {
    const setup = drawSetup(null, { lineDirection: 'x' });
    drag(setup, [0, 0, 0], [1, 0, 0]);
    expect(setup.doc.scene.objects()).toHaveLength(1);
  });

  it('keeps a straight line straight with hand wobble at 0', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x' });
    drag(setup, [2, 0, 0], [3, 0, 0], { wobble: WOBBLE_SHARE });
    const edge = lastEdge(setup.doc);
    expect(edge.curve).toEqual({ type: 'line' });
    expect(edge.segments ?? 1).toBe(1);
  });

  it('keeps the wobble as a stroke, with the stroke settings', () => {
    const setup = drawSetup('box.json', { lineDirection: 'x', handWobble: 1, strokeSegments: 24, maximumStrokePoints: 5 });
    drag(setup, [2, 0, 0], [3, 0, 0], { wobble: WOBBLE_SHARE });
    const edge = lastEdge(setup.doc);
    expect(edge.curve.type).toBe('stroke');
    expect(edge.segments).toBe(24);
    expect(edge.curve.points.length).toBeLessThanOrEqual(5);
  });

  it('finishes a box from three lines in one undo step, with the face detail setting', () => {
    const setup = drawSetup(null, { boxFromThreeLines: true, patchDetail: 4, snapToGrid: true });
    for (const [axis, end] of [
      ['x', [1, 0, 0]],
      ['z', [0, 0, 1]],
      ['y', [0, 1, 0]],
    ]) {
      setup.session.setSetting('lineDirection', axis);
      drag(setup, [0, 0, 0], end);
    }
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts())).toMatchObject({ points: 8, lines: 12, faces: 6 });
    expect(setup.doc.status.message).toBe('Finished the box from three lines');
    const faces = setup.doc.toData().model.shapes[0].faces;
    expect(faces.every((face) => face.detail === 4)).toBe(true);
    // One undo takes back the third line and the rest of the box with it.
    setup.doc.undo();
    expect(sceneCounts(setup.doc.scene, setup.doc.cuts())).toMatchObject({ points: 3, lines: 2, faces: 0 });
  });
});
