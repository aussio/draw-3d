// How a line is drawn, on its own with the rules of a made-up tool, and the
// same pen moves in Draw and in Cut, which must draw the same line.
import { describe, expect, it } from 'vitest';
import { STRAIGHT_CURVE, isClosedPath } from '../../src/core/curves.js';
import { errorText } from '../../src/core/statusText.js';
import { createCutTool } from '../../src/tools/cutTool.js';
import { createDrawTool } from '../../src/tools/drawTool.js';
import { createLineDrawing } from '../../src/tools/lineDrawing.js';
import { addLineObject, dragBetween, dragThrough, levelCircle, penEvent, toolSetup } from './toolSetup.js';

const BOX_OBJECT = 'o2';
const TOP_MIDDLE = [0.5, 1, 0.5];
const TOP_HEIGHT = 1;
const CIRCLE_RADIUS = 0.3;
// The middle of the box's right top line, which is also a grid spot.
const TOP_LINE_MIDDLE = [1, 1, 0.5];
// A spot on that line away from the grid.
const TOP_LINE_SPOT = [1, 1, 0.3];
// A spot on the bottom line at the back, behind the middle of a front face.
const HIDDEN_LINE_SPOT = [0.2, 0, 0];
const OFF_THE_SHAPE = [4, 0, -3];
const NO_CUT_PLANS = { current: () => ({ plans: [], problem: null }) };

// The shared drawing with rules that only write down what they get.
function drawingSetup(settingChanges, finishes = true) {
  const finished = [];
  const rules = {
    startInEmptySpace: () => null,
    snapOptions: () => ({}),
    joins: () => null,
    look: () => ({ style: 'free', lead: 'Test line' }),
    finish: (line) => {
      finished.push(line);
      return finishes;
    },
  };
  return { ...toolSetup('box.json', (context) => createLineDrawing(context, rules), settingChanges), finished };
}

function chooseTopFace({ doc, session }) {
  const shape = doc.scene.shapeOfObject(BOX_OBJECT);
  const isTop = (face) => face.loops[0].every((id) => ['a', 'b'].every((end) => shape.pointPosition(shape.edge(Math.abs(id))[end])[1] === TOP_HEIGHT));
  session.setOpenObject(BOX_OBJECT);
  session.setSelection([{ objectId: BOX_OBJECT, kind: 'face', id: shape.faces().find(isTop).id }]);
}

function hoverAt(setup, position) {
  setup.tool.move(penEvent(setup, setup.viewport.toScreen(position), false));
  return setup.tool.start;
}

describe('line drawing: the start', () => {
  it('is on the face under the pen, with the tag of that face', () => {
    const start = hoverAt(drawingSetup(), TOP_MIDDLE);
    expect(start).toMatchObject({ position: TOP_MIDDLE, snap: 'grid', chosen: false });
    expect(start.faceTag).toMatchObject({ objectId: BOX_OBJECT, kind: 'face' });
  });

  it('is on the chosen face when there is one', () => {
    const setup = drawingSetup();
    chooseTopFace(setup);
    expect(hoverAt(setup, OFF_THE_SHAPE)).toMatchObject({ chosen: true, faceTag: null });
    expect(setup.tool.feedback().status).toBe('On the chosen face');
  });

  it('asks the rule of the tool in empty space, and draws nothing when that gives no start', () => {
    const setup = drawingSetup();
    dragBetween(setup, OFF_THE_SHAPE, [2, 0, -3]);
    expect(setup.finished).toEqual([]);
    expect(setup.tool.start).toBeNull();
  });
});

describe('line drawing: lines that pull', () => {
  it('snaps onto a line, and keeps the line when a grid spot on it wins', () => {
    const setup = drawingSetup();
    expect(hoverAt(setup, TOP_LINE_SPOT)).toMatchObject({ snap: 'line', edge: { tag: { objectId: BOX_OBJECT, kind: 'edge' } } });
    const onGrid = hoverAt(setup, TOP_LINE_MIDDLE);
    expect(onGrid).toMatchObject({ snap: 'grid', edge: { tag: { objectId: BOX_OBJECT, kind: 'edge' } } });
    onGrid.position.forEach((value, axis) => expect(value).toBeCloseTo(TOP_LINE_MIDDLE[axis], 9));
  });

  it('does not snap onto a line behind a face while faces show', () => {
    const setup = drawingSetup({ snapToGrid: false, snapToPoints: false });
    expect(hoverAt(setup, HIDDEN_LINE_SPOT).edge).toBeNull();
    setup.session.setSetting('showFaces', false);
    expect(hoverAt(setup, HIDDEN_LINE_SPOT).snap).toBe('line');
  });
});

describe('line drawing: the finished line', () => {
  it('gives the tool the two ends and a straight curve when hand wobble is 0', () => {
    const setup = drawingSetup({ handWobble: 0, lineDirection: 'x', gridSize: 0.25 });
    const feedback = dragBetween(setup, [0.25, 1, 0.5], [0.75, 1, 0.5]);
    expect(feedback.status).toBe('Test line · 0.50 long · on the grid');
    const [{ start, end, fit }] = setup.finished;
    expect(end.closed).toBe(false);
    expect(end.faceTag).toMatchObject({ objectId: BOX_OBJECT, kind: 'face' });
    expect(fit(start.position, end.position).curve).toEqual(STRAIGHT_CURVE);
  });

  it('closes a circle on its start, on the plane of the face', () => {
    const setup = drawingSetup();
    dragThrough(setup, levelCircle(TOP_MIDDLE, CIRCLE_RADIUS));
    const [{ start, end, fit }] = setup.finished;
    expect(end.closed).toBe(true);
    const { curve } = fit(start.position, end.position);
    expect(isClosedPath(curve)).toBe(true);
    expect(curve.n).toEqual([0, 1, 0]);
  });

  it('says that a loop is too small when the tool refuses it, until a cancel', () => {
    const setup = drawingSetup({}, false);
    dragThrough(setup, levelCircle(TOP_MIDDLE, CIRCLE_RADIUS));
    expect(setup.tool.feedback('Another problem').status).toEqual(errorText('That loop is too small or too thin to close. Draw it bigger.'));
    setup.tool.cancel();
    expect(setup.tool.feedback('Another problem').status).toBe('Another problem');
  });
});

describe('line drawing: Draw and Cut', () => {
  const circle = levelCircle(TOP_MIDDLE, CIRCLE_RADIUS);
  const PEN_PATHS = {
    'a circle': circle,
    'an open curve': circle.slice(0, circle.length / 2),
    'a line to a line': [[0.5, 1, 0.5], [0.7, 1, 0.42], [0.9, 1, 0.34], TOP_LINE_SPOT],
    'a line that starts on a line': [TOP_LINE_SPOT, [0.9, 1, 0.34], [0.7, 1, 0.42], [0.4, 1, 0.6]],
  };

  for (const [name, path] of Object.entries(PEN_PATHS)) {
    for (const chosen of [false, true]) {
      it(`give the same plane, closing and preview for ${name}${chosen ? ' on the chosen face' : ''}`, () => {
        const [draw, cut] = [createDrawTool, (context) => createCutTool({ ...context, cutPlans: NO_CUT_PLANS })].map((createTool) => {
          const setup = toolSetup('box.json', createTool);
          if (chosen) chooseTopFace(setup);
          return { setup, feedback: dragThrough(setup, path) };
        });
        expect(cut.feedback.plane).toEqual(draw.feedback.plane);
        expect(cut.feedback.markers).toEqual(draw.feedback.markers);
        expect(cut.feedback.lines.map((line) => line.points)).toEqual(draw.feedback.lines.map((line) => line.points));
        const [cutLine] = cut.setup.doc.cuts();
        const drawn = draw.setup.doc.scene.shapeOfObject(BOX_OBJECT).edges().at(-1);
        expect(cutLine.a.join() === cutLine.b.join()).toBe(drawn.a === drawn.b);
        expect(cutLine.curve?.n).toEqual(drawn.curve.n);
      });
    }
  }
});

describe('line drawing: the object of a press', () => {
  it('is for Draw only: Cut on an object that is not open does not open it', () => {
    const setup = toolSetup('box.json', (context) => createCutTool({ ...context, cutPlans: NO_CUT_PLANS }));
    const otherId = addLineObject(setup.doc, [2, 0, 2], [3, 0, 2]);
    setup.session.setOpenObject(otherId);
    dragThrough(setup, levelCircle(TOP_MIDDLE, CIRCLE_RADIUS));
    expect(setup.doc.cuts()).toHaveLength(1);
    expect(setup.session.openObjectId).toBe(otherId);
  });
});
