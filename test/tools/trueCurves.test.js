// True circles and arcs in Draw and in Cut: the drags that make them, what
// they snap to, Escape, undo, and the shape that is left.
import { describe, expect, it } from 'vitest';
import { CLOSED_LINE_SEGMENTS, isClosedPath } from '../../src/core/curves.js';
import { distance } from '../../src/core/planar.js';
import { linePoints } from '../../src/doc/linePath.js';
import { cutLinePoints } from '../../src/cut/plan.js';
import { createCutTool } from '../../src/tools/cutTool.js';
import { createDrawTool } from '../../src/tools/drawTool.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { circleArea, cutPlansFor, directEdits, expectSoundShape, solidVolume } from '../cut/cutHelpers.js';
import { addLineObject, dragBetween, dragThrough, penEvent, pointPosition, tapAt, toolSetup } from './toolSetup.js';

const BOX = 'o2';
const TOP_MIDDLE = [0.5, 1, 0.5];
const RIM = [0.75, 1, 0.5];
const RADIUS = 0.25;
// Points round to the file's decimals, so a radius can be off by this much.
const DIGITS = 4;
const ARC_START = [0.25, 1, 0.75];
const ARC_END = [0.75, 1, 0.75];
const ARC_MIDDLE = [0.5, 1, 0.75];
// Near the half circle's top on the box, inside the snap distance.
const NEAR_HALF_TOP = [0.5, 1, 0.51];
const HALF_TOP = [0.5, 1, 0.5];
const LOW_TOP = [0.5, 1, 0.65];

// The user drew an arc between these two points, and its end missed the
// second one. They lie on no shared face plane.
const USER_FILE = 'bugs/arc-end-on-point.json';
const USER_START = 419;
const USER_END = 426;

const setupDraw = (settings, fileName = 'box.json', camera = undefined) => toolSetup(fileName, createDrawTool, { gridSize: 0.25, ...settings }, camera);

function setupCut(settings, fileName = 'box.json', camera = undefined) {
  let parts;
  const setup = toolSetup(fileName, (context) => {
    const cutPlans = cutPlansFor(context.document, () => context.session.settings.strokeSegments);
    parts = { cutPlans, backgroundEdits: directEdits(context.document) };
    return createCutTool({ ...context, ...parts });
  }, { gridSize: 0.25, ...settings }, camera);
  return { ...setup, ...parts };
}

const boxShape = (setup) => setup.doc.scene.shapeOfObject(BOX);
const newestLine = (setup, objectId = BOX) => {
  const shape = setup.doc.scene.shapeOfObject(objectId);
  return { shape, edge: shape.edges().at(-1) };
};
const hover = (setup, position, keys) => setup.tool.move(penEvent(setup, setup.viewport.toScreen(position), false, keys));

function expectRound(points, middle, radius) {
  for (const point of points) expect(distance(point, middle)).toBeCloseTo(radius, DIGITS);
}

function drawArc(setup, top) {
  dragBetween(setup, ARC_START, ARC_END);
  hover(setup, top);
  const feedback = setup.tool.feedback();
  tapAt(setup, top);
  return feedback;
}

describe('a circle in Draw', () => {
  it('makes a hole with a face in it on a flat shape', () => {
    const setup = setupDraw({ lineKind: 'line', handWobble: 0 }, null);
    setup.viewport.lookDirection = () => [0, -1, 0];
    const corners = [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]];
    corners.forEach((corner, index) => dragBetween(setup, corner, corners[(index + 1) % corners.length]));
    setup.session.setSetting('lineKind', 'circle');
    dragBetween(setup, [0.5, 0, 0.5], [0.75, 0, 0.5]);
    const { shape } = newestLine(setup, setup.session.openObjectId);
    expect(shape.faces().map((face) => face.loops.length).sort()).toEqual([1, 2]);
  });

  it('fills a true hole in the face of a solid, as one undo step', () => {
    const setup = setupDraw({ lineKind: 'circle' });
    const before = boxShape(setup).faces().length;
    const feedback = dragBetween(setup, TOP_MIDDLE, RIM);
    expect(feedback.status).toBe('Circle · 0.25 radius · on the grid');
    expect(feedback.lines.some((line) => line.style === 'ink')).toBe(false);
    expectRound(feedback.lines[0].points, TOP_MIDDLE, RADIUS);

    const { shape, edge } = newestLine(setup);
    expect(edge.a).toBe(edge.b);
    expect(shape.pointPosition(edge.a)).toEqual(RIM);
    const points = linePoints(shape, edge);
    expect(points).toHaveLength(CLOSED_LINE_SEGMENTS + 1);
    expectRound(points, TOP_MIDDLE, RADIUS);
    expect(shape.faces()).toHaveLength(before + 1);
    expect(shape.facesUsingEdge(edge.id)).toHaveLength(2);

    setup.doc.undo();
    expect(boxShape(setup).faces()).toHaveLength(before);
    expect(boxShape(setup).edges().some((other) => other.a === other.b)).toBe(false);
  });

  it('does not depend on hand wobble, on the way the pen goes, or on a locked direction', () => {
    const circles = [{}, { handWobble: 0 }, { lineDirection: 'x' }].map((settings) => {
      const setup = setupDraw({ lineKind: 'circle', ...settings });
      dragThrough(setup, [TOP_MIDDLE, [0.6, 1, 0.3], [0.4, 1, 0.7], RIM]);
      return newestLine(setup).edge.curve;
    });
    expect(circles[1]).toEqual(circles[0]);
    expect(circles[2]).toEqual(circles[0]);
  });

  it('keeps the wanted radius away from the grid while Shift is held', () => {
    const setup = setupDraw({ lineKind: 'circle' });
    const [middle, rim] = [TOP_MIDDLE, [0.74, 1, 0.5]].map(setup.viewport.toScreen);
    setup.tool.down(penEvent(setup, middle, true));
    setup.tool.move(penEvent(setup, rim, true, { shift: true }));
    setup.tool.up(penEvent(setup, rim, false, { shift: true }));
    const { shape, edge } = newestLine(setup);
    expectRound(linePoints(shape, edge), TOP_MIDDLE, 0.24);
  });

  it('makes a face of its own on the floor, in an empty scene', () => {
    const setup = setupDraw({ lineKind: 'circle' }, null);
    // Looking down, so the plane square to the view is the floor.
    const down = [[1, 0, 1], [1.5, 0, 1]];
    setup.viewport.lookDirection = () => [0, -1, 0];
    const objectId = (dragBetween(setup, ...down), setup.session.openObjectId);
    const { shape, edge } = newestLine(setup, objectId);
    expect(edge.curve.n.map(Math.abs)).toEqual([0, 1, 0]);
    expectRound(linePoints(shape, edge), down[0], 0.5);
    expect(shape.faces().map((face) => face.loops.flat().map(Math.abs))).toEqual([[edge.id]]);
  });

  it('goes into the object of its middle, and joins no point of another object', () => {
    const setup = setupDraw({ lineKind: 'circle' });
    const otherId = addLineObject(setup.doc, RIM, [0.75, 2, 0.5]);
    dragBetween(setup, TOP_MIDDLE, RIM);
    expect(setup.session.openObjectId).toBe(BOX);
    expect(setup.doc.scene.shapeOfObject(otherId).edges()).toHaveLength(1);
    expect(newestLine(setup).edge.a).toBe(newestLine(setup).edge.b);
  });

  it('joins a point that its edge ends on', () => {
    const setup = setupDraw({ lineKind: 'line', handWobble: 0 });
    dragBetween(setup, RIM, [0.75, 1, 0.25]);
    setup.session.setSetting('lineKind', 'circle');
    const points = boxShape(setup).points().length;
    expect(dragBetween(setup, TOP_MIDDLE, RIM).status).toContain('joined to a point');
    expect(boxShape(setup).points()).toHaveLength(points);
  });

  it('is gone after a cancel, with nothing in the document', () => {
    const setup = setupDraw({ lineKind: 'circle' });
    const before = setup.doc.scene.toData();
    dragBetween(setup, TOP_MIDDLE, RIM, { lift: false });
    setup.tool.cancel();
    expect(setup.tool.feedback().lines).toEqual([]);
    expect(setup.doc.scene.toData()).toEqual(before);
  });
});

describe('an arc in Draw', () => {
  it('waits for its bend, snaps to a half circle, and goes in as one undo step', () => {
    const setup = setupDraw({ lineKind: 'arc', snapToGrid: true });
    const before = setup.doc.scene.toData();
    expect(dragBetween(setup, ARC_START, ARC_END).status).toBe('Arc · 0.50 long · on the grid');
    expect(setup.doc.scene.toData()).toEqual(before);
    expect(setup.tool.feedback().status).toBe('Arc · Move to bend the arc, then click to finish it');
    hover(setup, NEAR_HALF_TOP);
    expect(setup.tool.feedback().status).toBe('Arc · 0.25 high · a half circle · click to finish');
    tapAt(setup, NEAR_HALF_TOP);

    const { shape, edge } = newestLine(setup);
    expect([shape.pointPosition(edge.a), shape.pointPosition(edge.b)]).toEqual([ARC_START, ARC_END]);
    expect(edge.segments).toBe(setup.session.settings.strokeSegments);
    const points = linePoints(shape, edge);
    expectRound(points, ARC_MIDDLE, RADIUS);
    expect(distance(points[edge.segments / 2], HALF_TOP)).toBeLessThan(1e-4);
    setup.doc.undo();
    expect(setup.doc.scene.toData()).toEqual(before);
  });

  it('bends as far as the pen with snapping off', () => {
    const setup = setupDraw({ lineKind: 'arc' });
    dragBetween(setup, ARC_START, ARC_END);
    const screen = setup.viewport.toScreen(LOW_TOP);
    setup.tool.down(penEvent(setup, screen, true, { shift: true }));
    setup.tool.up(penEvent(setup, screen, false, { shift: true }));
    const { shape, edge } = newestLine(setup);
    expect(distance(linePoints(shape, edge)[edge.segments / 2], LOW_TOP)).toBeLessThan(1e-4);
  });

  it('keeps waiting after a click before it bends', () => {
    const setup = setupDraw({ lineKind: 'arc' });
    const lines = boxShape(setup).edges().length;
    dragBetween(setup, ARC_START, ARC_END);
    tapAt(setup, ARC_END);
    expect(boxShape(setup).edges()).toHaveLength(lines);
    tapAt(setup, HALF_TOP);
    expect(boxShape(setup).edges()).toHaveLength(lines + 1);
  });

  it('keeps its ends on a locked direction', () => {
    const setup = setupDraw({ lineKind: 'arc', lineDirection: 'x' });
    dragBetween(setup, ARC_START, [0.75, 1, 0.5]);
    tapAt(setup, HALF_TOP);
    const { shape, edge } = newestLine(setup);
    expect(shape.pointPosition(edge.b)[2]).toBeCloseTo(ARC_START[2], DIGITS);
  });

  it('is gone after Escape while it waits', () => {
    const setup = setupDraw({ lineKind: 'arc' });
    const before = setup.doc.scene.toData();
    dragBetween(setup, ARC_START, ARC_END);
    setup.tool.clear();
    tapAt(setup, HALF_TOP);
    expect(setup.doc.scene.toData()).toEqual(before);
  });
});

describe('a circle and an arc in Cut', () => {
  it('cuts a clean round hole through a closed solid', async () => {
    const setup = setupCut({ lineKind: 'circle' });
    dragBetween(setup, TOP_MIDDLE, RIM);
    const [cut] = setup.doc.cuts();
    expect(cut.a).toEqual(cut.b);
    expect(isClosedPath(cut.curve)).toBe(true);
    expectRound(cutLinePoints(cut, setup.session.settings.strokeSegments), TOP_MIDDLE, RADIUS);

    const { plans, problem } = await setup.cutPlans.find();
    expect(problem).toBeNull();
    expect(plans).toHaveLength(1);
    tapAt(setup, TOP_MIDDLE);
    await setup.backgroundEdits.settled();
    expect(setup.doc.cuts()).toEqual([]);
    const shape = boxShape(setup);
    expectSoundShape(shape);
    expect(await solidVolume(shape)).toBeCloseTo(1 - circleArea(RADIUS), DIGITS);
  });

  it('adds an arc as one open cut line, the same curve as in Draw', () => {
    const cut = setupCut({ lineKind: 'arc' });
    const draw = setupDraw({ lineKind: 'arc' });
    drawArc(cut, HALF_TOP);
    drawArc(draw, HALF_TOP);
    expect(cut.doc.cuts()).toHaveLength(1);
    expect(cut.doc.cuts()[0].curve).toEqual(newestLine(draw).edge.curve);
    cut.doc.undo();
    expect(cut.doc.cuts()).toEqual([]);
  });

  it('drops only the waiting arc on the first Escape, and the cut lines on the next', () => {
    const setup = setupCut({ lineKind: 'circle' });
    dragBetween(setup, TOP_MIDDLE, RIM);
    setup.session.setSetting('lineKind', 'arc');
    dragBetween(setup, ARC_START, ARC_END);
    setup.tool.clear();
    expect(setup.doc.cuts()).toHaveLength(1);
    setup.tool.clear();
    expect(setup.doc.cuts()).toEqual([]);
  });
});

describe('the ends of an arc and of a line', () => {
  const { view } = readShapeFile(USER_FILE);
  const userSetup = (setupTool, settings) => setupTool({ ...view.settings, ...settings }, USER_FILE, view.camera);
  const point = (setup, id) => pointPosition(setup.doc, id);
  // Each pen spot is this many pixels from the point it aims at, so only
  // snapping can land on the point.
  const PEN_MISS = [5, 4];
  // A world position under the pen next to the point.
  const aimNear = (setup, id) => {
    const [x, y] = setup.viewport.toScreen(point(setup, id));
    const { origin, direction } = setup.viewport.rayAt([x + PEN_MISS[0], y + PEN_MISS[1]]);
    return origin.map((value, axis) => value + direction[axis]);
  };
  const TOOLS = [['Draw', setupDraw], ['Cut', setupCut]];

  it.each(TOOLS)('puts both ends of an arc on the points under the pen, in the file and view of the bug report, in %s', (_, setupTool) => {
    const setup = userSetup(setupTool);
    const [start, end] = [USER_START, USER_END].map((id) => point(setup, id));
    const feedback = dragBetween(setup, aimNear(setup, USER_START), aimNear(setup, USER_END));
    expect(feedback.markers.at(-1)).toMatchObject({ label: 'point', position: end });
    expect([feedback.lines[0].points[0], feedback.lines[0].points.at(-1)]).toEqual([start, end]);
  });

  it('joins both points when the click finishes the arc, with the top where the marker was', () => {
    const setup = userSetup(setupDraw);
    dragBetween(setup, aimNear(setup, USER_START), aimNear(setup, USER_END));
    const bendAt = point(setup, 432);
    hover(setup, bendAt);
    const top = setup.tool.feedback().markers.at(-1).position;
    tapAt(setup, bendAt);
    const { shape, edge } = newestLine(setup);
    expect([edge.a, edge.b]).toEqual([USER_START, USER_END]);
    expect(distance(linePoints(shape, edge)[edge.segments / 2], top)).toBeLessThan(1e-3);
  });

  // Point pairs on one face and on different faces.
  const DRAGS = [[USER_START, USER_END], [158, 419], [419, 479], [10, 4], [158, 344]];
  const DIRECTIONS = ['auto', 'x', 'y', 'z', 'free'];
  const SNAPPING = [[true, true], [true, false], [false, true], [false, false]];

  function endsOf(setupTool, settings, [from, to]) {
    const setup = userSetup(setupTool, settings);
    const { lines, markers } = dragBetween(setup, aimNear(setup, from), aimNear(setup, to));
    return { start: lines[0].points[0], end: lines[0].points.at(-1), markers };
  }

  it.each(TOOLS.flatMap(([name, setupTool]) => DIRECTIONS.map((lineDirection) => [name, lineDirection, setupTool])))(
    'are on the same spots for the same moves, in %s with direction %s',
    (_, lineDirection, setupTool) => {
      for (const [snapToGrid, snapToPoints] of SNAPPING) {
        for (const handWobble of [0, view.settings.handWobble]) {
          for (const drag of DRAGS) {
            const settings = { lineDirection, snapToGrid, snapToPoints, handWobble };
            const line = endsOf(setupTool, { ...settings, lineKind: 'line' }, drag);
            expect(endsOf(setupTool, { ...settings, lineKind: 'arc' }, drag), JSON.stringify({ ...settings, drag })).toEqual(line);
          }
        }
      }
    },
  );

  it('keeps the arc flat, on the plane through both ends that turns least from the face it starts on', () => {
    const setup = setupDraw({ lineKind: 'arc' });
    // From the middle of the top face to a bottom corner of the box.
    const start = [0.5, 1, 0.5];
    const end = [1, 0, 1];
    dragBetween(setup, start, end);
    tapAt(setup, [1, 1, 0]);
    const { shape, edge } = newestLine(setup);
    expect(shape.pointPosition(edge.b)).toEqual(end);
    const { n } = edge.curve;
    const across = (position) => n.reduce((sum, value, axis) => sum + value * (position[axis] - start[axis]), 0);
    for (const spot of linePoints(shape, edge)) expect(across(spot)).toBeCloseTo(0, 3);
    expect(Math.abs(n[0] - n[2])).toBeLessThan(1e-3);
  });
});
