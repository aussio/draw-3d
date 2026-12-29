// The size and tilt handles of the chosen face, dragged in the Extrude tool.
import { describe, expect, it } from 'vitest';
import { CLOSED_LINE_SEGMENTS } from '../../src/core/curves.js';
import { drawLine } from '../../src/modeling/edits.js';
import { extrudeFace } from '../../src/modeling/extrude.js';
import { faceMiddle, shortestLine, worldFacePlane } from '../../src/modeling/measure.js';
import { createExtrudeTool } from '../../src/tools/extrudeTool.js';
import { circleLine, expectSoundShape } from '../cut/cutHelpers.js';
import { dragBetween, penEvent, tapAt, toolSetup } from './toolSetup.js';

const OBJECT = 'o2';
// The right face of the box, at x = 1.
const RIGHT_FACE = 21;
const ON_RIGHT = [1, 0.3, 0.2];
const MIDDLE = [1, 0.5, 0.5];
const DIGITS = 6;
// Points round to 6 decimals, so a direction is a little less exact.
const TURN_DIGITS = 5;
const QUARTER_TURN_PIXELS = 180;
const FIFTEEN_DEGREES_PIXELS = 30;
// Straight at the right face, so the tilt handle covers its middle.
const FACING_RIGHT = { position: [9, 0.5, 0.5], target: [1, 0.5, 0.5] };
// Hand-drawn lines bend its side at x = 1 a little.
const BENT_SIDES = 'bugs/bent-sides.json';
const BENT_SIDE = 23;

function boxSetup(settings, camera) {
  const setup = toolSetup('box.json', createExtrudeTool, settings, camera);
  tapAt(setup, ON_RIGHT);
  return setup;
}

const handleOf = (setup, label) => setup.tool.feedback().markers.find((marker) => marker.label === label);
const planeOf = ({ doc }) => worldFacePlane(doc.scene, OBJECT, RIGHT_FACE);
const shapeOf = ({ doc }) => doc.scene.shapeOfObject(OBJECT);
const sideLength = (setup) => shortestLine(shapeOf(setup), RIGHT_FACE);

// The way on screen from one world position to another, `pixels` long.
function screenWay(setup, from, to, pixels) {
  const [a, b] = [from, to].map(setup.viewport.toScreen);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [((b[0] - a[0]) / length) * pixels, ((b[1] - a[1]) / length) * pixels];
}

// Drags a handle by each of the travels, all from the press, and returns the
// feedback before the pen lifts.
function dragHandle(setup, label, travels, { keys = {}, lift = true } = {}) {
  const start = setup.viewport.toScreen(handleOf(setup, label).position);
  const at = ([x, y]) => [start[0] + x, start[1] + y];
  setup.tool.down(penEvent(setup, start, true, keys));
  for (const travel of travels) setup.tool.move(penEvent(setup, at(travel), true, keys));
  const feedback = setup.tool.feedback();
  if (lift) setup.tool.up(penEvent(setup, at(travels.at(-1)), false, keys));
  return feedback;
}

const sizeWay = (setup, pixels) => screenWay(setup, MIDDLE, handleOf(setup, 'size').position, pixels);
const upWay = (setup, pixels) => screenWay(setup, MIDDLE, [1, 1, 0.5], pixels);

describe('face handles', () => {
  it('shows on a flat face after a tap, which also opens its object', () => {
    const setup = toolSetup('box.json', createExtrudeTool);
    expect(setup.tool.feedback().markers).toEqual([]);
    tapAt(setup, ON_RIGHT);
    expect(setup.session.chosenFace).toEqual({ objectId: OBJECT, faceId: RIGHT_FACE });
    expect(setup.tool.feedback().markers.map(({ label }) => label)).toEqual(['size', 'tilt']);
    expect(setup.doc.canUndo).toBe(false);
  });

  it('shows none on a round wall, and a tap does not select it', () => {
    const setup = toolSetup('box.json', createExtrudeTool);
    const facesBefore = shapeOf(setup).faces().length;
    const { a, b, curve } = circleLine(MIDDLE, 0.25, { u: [0, 1, 0], v: [0, 0, 1] });
    setup.doc.edit('Pull a cylinder', (scene) => {
      drawLine(scene, { objectId: OBJECT, start: { position: a }, end: { position: b }, curve, segments: CLOSED_LINE_SEGMENTS });
      extrudeFace(scene, { objectId: OBJECT, faceId: shapeOf(setup).faces().at(-1).id, distance: 1 });
    });
    const onWall = [1.5, 0.5 + 0.25 * Math.SQRT1_2, 0.5 + 0.25 * Math.SQRT1_2];
    const wallId = setup.picking.faceAt(setup.viewport.toScreen(onWall)).tag.id;
    expect(shapeOf(setup).faces().slice(facesBefore + 1).map(({ id }) => id)).toContain(wallId);
    tapAt(setup, onWall);
    expect(setup.session.chosenFace).toBeNull();
    setup.session.setOpenObject(OBJECT);
    setup.session.setSelection([{ objectId: OBJECT, kind: 'face', id: wallId }]);
    expect(setup.session.chosenFace).toEqual({ objectId: OBJECT, faceId: wallId });
    expect(setup.tool.feedback().markers).toEqual([]);
  });

  it('resizes and tilts a slightly bent side as one closed solid, and undo is exact', () => {
    const setup = toolSetup(BENT_SIDES, createExtrudeTool, {}, { position: [4, 3, 5], target: [0.5, 0.5, 0.5] });
    tapAt(setup, [1, 0.4, 0.7]);
    expect(setup.session.chosenFace).toEqual({ objectId: OBJECT, faceId: BENT_SIDE });
    const before = setup.doc.toData();
    for (const [label, travel] of [['size', [-40, 0]], ['size', [40, 0]], ['tilt', [0, -FIFTEEN_DEGREES_PIXELS]]]) {
      dragHandle(setup, label, [travel]);
      expect(setup.doc.toData()).not.toEqual(before);
      expectSoundShape(shapeOf(setup));
      setup.doc.undo();
      expect(setup.doc.toData()).toEqual(before);
      expect(setup.doc.canUndo).toBe(false);
    }
  });

  it('grows and shrinks in steps of 10%, as one undo step each, with the face still selected', () => {
    const setup = boxSetup();
    const before = setup.doc.toData();
    const { status } = dragHandle(setup, 'size', [sizeWay(setup, 40), sizeWay(setup, 41)]);
    const grown = sideLength(setup);
    expect(grown).toBeGreaterThan(1);
    expect(grown * 10).toBeCloseTo(Math.round(grown * 10), 4);
    expect(status).toBe(`Resized to ${Math.round(grown * 100)}% · in steps of 10%`);
    expect(setup.session.chosenFace.faceId).toBe(RIGHT_FACE);
    setup.doc.undo();
    expect(setup.doc.toData()).toEqual(before);
    expect(setup.doc.canUndo).toBe(false);
    dragHandle(setup, 'size', [sizeWay(setup, -40)]);
    expect(sideLength(setup)).toBeLessThan(1);
  });

  it('stops at 10%, and before a line gets shorter than 1 mm', () => {
    const setup = boxSetup();
    for (const length of [0.1, 0.01, 0.001, 0.001]) {
      dragHandle(setup, 'size', [sizeWay(setup, -2000)]);
      expect(sideLength(setup)).toBeCloseTo(length, DIGITS);
    }
    const smooth = boxSetup({ snapToGrid: false });
    dragHandle(smooth, 'size', [sizeWay(smooth, -2000)]);
    expect(sideLength(smooth)).toBeCloseTo(0.1, DIGITS);
  });

  it('tilts along the axis that the drag follows on screen', () => {
    const setup = boxSetup();
    const { status, lines } = dragHandle(setup, 'tilt', [upWay(setup, FIFTEEN_DEGREES_PIXELS * 2)]);
    expect(status).toBe('Tilted 30° along Y · in steps of 15°');
    expect(lines.map(({ style }) => style)).toEqual(['point', 'y']);
    const { normal } = planeOf(setup);
    expect(normal[0]).toBeCloseTo(Math.cos(Math.PI / 6), TURN_DIGITS);
    expect(normal[1]).toBeCloseTo(0.5, TURN_DIGITS);
    setup.doc.undo();
    expect(dragHandle(setup, 'tilt', [screenWay(setup, MIDDLE, [1, 0.5, 1], FIFTEEN_DEGREES_PIXELS)]).status).toBe('Tilted 15° along Z · in steps of 15°');
    expect(planeOf(setup).normal[2]).toBeCloseTo(Math.sin(Math.PI / 12), TURN_DIGITS);
  });

  it('leaves out a lean toward the viewer in the front view', () => {
    const setup = toolSetup('box.json', createExtrudeTool, {}, { position: [1, 0.5, 9], target: [1, 0.5, 0] });
    setup.session.setOpenObject(OBJECT);
    setup.session.setSelection([{ objectId: OBJECT, kind: 'face', id: RIGHT_FACE }]);
    expect(dragHandle(setup, 'tilt', [[5, -FIFTEEN_DEGREES_PIXELS]]).status).toBe('Tilted 15° along Y · in steps of 15°');
    setup.doc.undo();
    const [, lean] = dragHandle(setup, 'tilt', [[5, FIFTEEN_DEGREES_PIXELS]]).lines;
    expect(lean.points[1][1]).toBeLessThan(lean.points[0][1]);
  });

  it('turns by exactly 90 degrees in one drag or in six', () => {
    const setup = boxSetup();
    dragBetween(setup, ON_RIGHT, [2, 0.3, 0.2]);
    const middle = faceMiddle(shapeOf(setup), RIGHT_FACE);
    const up = screenWay(setup, middle, [middle[0], middle[1] + 0.5, middle[2]], 1);
    const pull = (pixels) => dragHandle(setup, 'tilt', [up.map((value) => value * pixels)]);
    pull(QUARTER_TURN_PIXELS);
    expect(planeOf(setup).normal[1]).toBeCloseTo(1, DIGITS);
    setup.doc.undo();
    for (let turns = 0; turns < 6; turns++) {
      // Each drag goes the way that the face still has to turn.
      const { normal } = planeOf(setup);
      const way = [-normal[1], normal[0], normal[2]];
      dragHandle(setup, 'tilt', [screenWay(setup, middle, middle.map((value, axis) => value + 0.1 * way[axis]), FIFTEEN_DEGREES_PIXELS)]);
    }
    expect(planeOf(setup).normal[1]).toBeCloseTo(1, 4);
    faceMiddle(shapeOf(setup), RIGHT_FACE).forEach((value, axis) => expect(value).toBeCloseTo(middle[axis], 4));
  });

  it('runs smoothly while Shift is down', () => {
    const setup = boxSetup();
    const { status } = dragHandle(setup, 'tilt', [upWay(setup, 21)], { keys: { shift: true } });
    expect(status).toMatch(/^Tilted 1[01]° along Y · no snapping$/);
  });

  it('leaves no trace on cancel, or on a drag that comes back', () => {
    const setup = boxSetup();
    const before = setup.doc.toData();
    for (const label of ['size', 'tilt']) {
      dragHandle(setup, label, [[60, 60]], { lift: false });
      expect(setup.doc.toData()).not.toEqual(before);
      setup.tool.cancel();
      expect(setup.doc.toData()).toEqual(before);
      dragHandle(setup, label, [[60, 60], [0, 0]]);
      expect(setup.doc.toData()).toEqual(before);
    }
    expect(setup.doc.canUndo).toBe(false);
  });

  it('works in world directions on a turned and scaled object', () => {
    const setup = toolSetup('box.json', createExtrudeTool, {}, { position: [6, 6, 8], target: [2, 1, 0] });
    const half = Math.SQRT1_2;
    setup.doc.edit('Place', (scene) => scene.updateObject(OBJECT, { transform: { translation: [1, 0, 0], rotation: [0, half, 0, half], scale: [2, 2, 2] } }));
    const top = shapeOf(setup).faces().find(({ id }) => worldFacePlane(setup.doc.scene, OBJECT, id).normal[1] > 0.9).id;
    setup.session.setOpenObject(OBJECT);
    setup.session.setSelection([{ objectId: OBJECT, kind: 'face', id: top }]);
    const { origin } = worldFacePlane(setup.doc.scene, OBJECT, top);
    dragHandle(setup, 'tilt', [screenWay(setup, origin, [origin[0] + 0.5, origin[1], origin[2]], FIFTEEN_DEGREES_PIXELS * 2)]);
    const { normal } = worldFacePlane(setup.doc.scene, OBJECT, top);
    expect(normal[0]).toBeCloseTo(0.5, 5);
    expect(normal[2]).toBeCloseTo(0, 5);
  });

  it('takes a press on a handle before the face behind it', () => {
    const setup = boxSetup({}, FACING_RIGHT);
    const faces = shapeOf(setup).faces().length;
    dragHandle(setup, 'tilt', [[0, -FIFTEEN_DEGREES_PIXELS]]);
    expect(planeOf(setup).normal[1]).toBeCloseTo(Math.sin(Math.PI / 12), TURN_DIGITS);
    expect(shapeOf(setup).faces().length).toBe(faces);
  });

  it('hides while a face is pulled', () => {
    const setup = boxSetup();
    const { markers } = dragBetween(setup, ON_RIGHT, [2, 0.3, 0.2]);
    expect(markers.some(({ kind }) => kind === 'handle')).toBe(false);
    expect(handleOf(setup, 'tilt')).toBeDefined();
  });
});
