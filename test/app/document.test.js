// The document: undo and redo, the before-and-after hook, shape versions and
// the changed notice.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { drawLine, erase, movePoints } from '../../src/doc/edits.js';
import { readShapeFile } from '../doc/shapeChecks.js';

// Box ids from test/shapes/buildShapes.js: point 5 sits at (0, 0, 1), and
// line 9 runs from point 5 to point 6.
const BOX_OBJECT = 'o2';
const BOX_SHAPE = 's1';
const BOX_POINT = 5;
const BOX_LINE = 9;
const BOX_POINT_START = [0, 0, 1];
const STEP = 0.25;

function boxDocument() {
  const { model, view } = readShapeFile('box.json');
  return createDocument({ model, cuts: view?.cuts ?? [] });
}

function pointPosition(doc, pointId = BOX_POINT) {
  return doc.scene.shapeOfObject(BOX_OBJECT).pointPosition(pointId);
}

function movePointTo(position) {
  return (scene) => movePoints(scene, { objectId: BOX_OBJECT, moves: [{ pointId: BOX_POINT, position }] });
}

function countNotices(doc) {
  const counter = { count: 0 };
  doc.onChanged(() => (counter.count += 1));
  return counter;
}

const SEGMENT = { start: { position: [0, 0, 0] }, end: { position: [1, 0, 0] } };

describe('edit, undo and redo', () => {
  it('records one step for an edit, and undo and redo move between the states', () => {
    const doc = createDocument();
    const empty = doc.toData();
    const result = doc.edit('Draw line', (scene) => drawLine(scene, SEGMENT));
    const drawn = doc.toData();
    expect(result.edgeId).toBeTypeOf('number');
    expect(doc.status.message).toBe('Draw line');
    expect(doc.canUndo).toBe(true);
    expect(doc.canRedo).toBe(false);

    expect(doc.undo()).toBe(true);
    expect(doc.toData()).toEqual(empty);
    expect(doc.canRedo).toBe(true);
    expect(doc.redo()).toBe(true);
    expect(doc.toData()).toEqual(drawn);
    expect(doc.redo()).toBe(false);
  });

  it('a new edit after an undo clears redo', () => {
    const doc = boxDocument();
    doc.edit('Move point', movePointTo([0, 0, 2]));
    doc.undo();
    doc.edit('Erase', (scene) => erase(scene, { objectId: BOX_OBJECT, edgeIds: [BOX_LINE] }));
    expect(doc.canRedo).toBe(false);
  });

  it('records no step for an edit that changes nothing', () => {
    const doc = createDocument();
    const notices = countNotices(doc);
    const result = doc.edit('Draw line', (scene) => drawLine(scene, { start: { position: [1, 1, 1] }, end: { position: [1, 1, 1] } }));
    expect(result).toBeNull();
    expect(doc.canUndo).toBe(false);
    expect(notices.count).toBe(0);
  });

  it('an edit that throws puts the before state back, records no step and shows the error', () => {
    const doc = boxDocument();
    const before = doc.toData();
    const notices = countNotices(doc);
    const result = doc.edit('Move point', (scene) => {
      movePointTo([0, 0, 2])(scene);
      throw new Error('point 99 does not exist');
    });
    expect(result).toBeUndefined();
    expect(doc.toData()).toEqual(before);
    expect(doc.canUndo).toBe(false);
    expect(doc.status.message).toBe('point 99 does not exist');
    expect(doc.status.error).toBeInstanceOf(Error);
    expect(notices.count).toBe(1);
  });

  it('sends one changed notice for one edit', () => {
    const doc = createDocument();
    const notices = countNotices(doc);
    doc.edit('Draw line', (scene) => drawLine(scene, SEGMENT));
    expect(notices.count).toBe(1);
    doc.undo();
    expect(notices.count).toBe(2);
  });

  it('a notice can stop', () => {
    const doc = createDocument();
    const notices = { count: 0 };
    const stop = doc.onChanged(() => (notices.count += 1));
    stop();
    doc.edit('Draw line', (scene) => drawLine(scene, SEGMENT));
    expect(notices.count).toBe(0);
  });
});

describe('begin, update, commit and cancel', () => {
  it('update runs on the current state, so repeated updates add up', () => {
    const doc = boxDocument();
    doc.begin('Scrub');
    const nudge = (scene) => {
      const [x, y, z] = scene.shapeOfObject(BOX_OBJECT).pointPosition(BOX_POINT);
      movePoints(scene, { objectId: BOX_OBJECT, moves: [{ pointId: BOX_POINT, position: [x + STEP, y, z] }] });
    };
    doc.update(nudge);
    doc.update(nudge);
    expect(pointPosition(doc)).toEqual([STEP + STEP, 0, 1]);
    expect(doc.commit()).toBe(true);
    doc.undo();
    expect(pointPosition(doc)).toEqual(BOX_POINT_START);
  });

  it('a drag records one step for many updates', () => {
    const doc = boxDocument();
    doc.begin('Move point');
    doc.update(movePointTo([0, 0, 2]));
    doc.update(movePointTo([0, 0, 3]));
    doc.commit();
    doc.undo();
    expect(pointPosition(doc)).toEqual(BOX_POINT_START);
    expect(doc.canUndo).toBe(false);
  });

  it('a cancelled drag leaves no step and the before state', () => {
    const doc = boxDocument();
    const before = doc.toData();
    doc.begin('Move point');
    doc.update(movePointTo([0, 0, 2]));
    doc.update(movePointTo([0, 0, 3]));
    expect(pointPosition(doc)).toEqual([0, 0, 3]);
    doc.cancel();
    expect(doc.toData()).toEqual(before);
    expect(doc.canUndo).toBe(false);
  });

  it('a drag that ends where it started records no step', () => {
    const doc = boxDocument();
    doc.begin('Move point');
    doc.update(movePointTo([0, 0, 2]));
    doc.update(movePointTo(BOX_POINT_START));
    expect(doc.commit()).toBe(false);
    expect(doc.canUndo).toBe(false);
  });

  it('after an update throws, the rest of the drag does nothing and records no step', () => {
    const doc = boxDocument();
    const before = doc.toData();
    doc.begin('Move point');
    doc.update(movePointTo([0, 0, 2]));
    doc.update(() => {
      throw new Error('no such point');
    });
    expect(doc.toData()).toEqual(before);
    expect(doc.update(movePointTo([0, 0, 3]))).toBeUndefined();
    expect(doc.toData()).toEqual(before);
    expect(doc.commit()).toBe(false);
    expect(doc.canUndo).toBe(false);
    expect(doc.status.message).toBe('no such point');
  });

  it('refuses a second begin and an update with no begin', () => {
    const doc = createDocument();
    doc.begin('Move point');
    expect(() => doc.begin('Erase')).toThrow('"Move point" is still open');
    doc.cancel();
    expect(() => doc.update(() => {})).toThrow('update needs begin first');
    expect(() => doc.commit()).toThrow('commit needs begin first');
    expect(() => doc.cancel()).not.toThrow();
  });

  it('undo first closes an open drag', () => {
    const doc = boxDocument();
    doc.edit('Erase', (scene) => erase(scene, { objectId: BOX_OBJECT, edgeIds: [BOX_LINE] }));
    const erased = doc.toData();
    doc.begin('Move point');
    doc.update(movePointTo([0, 0, 2]));
    doc.undo();
    expect(doc.redo()).toBe(true);
    expect(doc.toData()).toEqual(erased);
  });
});

describe('shape versions', () => {
  it('rise only for the shapes that change, on every change', () => {
    const doc = boxDocument();
    doc.edit('Draw line', (scene) => drawLine(scene, { start: { position: [3, 0, 0] }, end: { position: [4, 0, 0] } }));
    const newShape = doc.scene.objects().find((object) => object.id !== BOX_OBJECT).shape;
    const boxVersion = doc.shapeVersion(BOX_SHAPE);
    const newVersion = doc.shapeVersion(newShape);

    doc.edit('Move point', movePointTo([0, 0, 2]));
    expect(doc.shapeVersion(BOX_SHAPE)).toBeGreaterThan(boxVersion);
    expect(doc.shapeVersion(newShape)).toBe(newVersion);

    const afterMove = doc.shapeVersion(BOX_SHAPE);
    doc.undo();
    expect(doc.shapeVersion(BOX_SHAPE)).toBeGreaterThan(afterMove);
    expect(doc.shapeVersion(newShape)).toBe(newVersion);
  });

  it('rise for a shape that an edit adds, and again when undo removes it', () => {
    const doc = createDocument();
    doc.edit('Draw line', (scene) => drawLine(scene, SEGMENT));
    const shapeId = doc.scene.shapes()[0].id;
    const added = doc.shapeVersion(shapeId);
    expect(added).toBeGreaterThan(0);
    doc.undo();
    expect(doc.shapeVersion(shapeId)).toBeGreaterThan(added);
  });

  it('rise during a drag, so the view redraws each update', () => {
    const doc = boxDocument();
    const notices = countNotices(doc);
    const start = doc.shapeVersion(BOX_SHAPE);
    doc.begin('Move point');
    doc.update(movePointTo([0, 0, 2]));
    const first = doc.shapeVersion(BOX_SHAPE);
    doc.update(movePointTo([0, 0, 3]));
    expect(first).toBeGreaterThan(start);
    expect(doc.shapeVersion(BOX_SHAPE)).toBeGreaterThan(first);
    expect(notices.count).toBe(2);
  });

  it('are never part of the plain data', () => {
    const doc = boxDocument();
    doc.edit('Move point', movePointTo([0, 0, 2]));
    expect(JSON.stringify(doc.toData())).not.toContain('version');
  });
});

describe('cut lines', () => {
  it('come and go through edits, with undo', () => {
    const doc = createDocument();
    const cut = { a: [0, 0, 0], b: [1, 0, 0], curve: { type: 'line' } };
    doc.edit('Add cut line', (scene, cuts) => cuts.push(cut));
    expect(doc.toData().cuts).toEqual([cut]);
    doc.edit('Remove the cut lines', (scene, cuts) => cuts.splice(0));
    expect(doc.cuts()).toEqual([]);
    doc.undo();
    expect(doc.cuts()).toEqual([cut]);
  });

  it('cannot change through the copy that cuts() gives', () => {
    const doc = createDocument({ cuts: [{ a: [0, 0, 0], b: [1, 0, 0] }] });
    doc.cuts().pop();
    expect(doc.cuts()).toHaveLength(1);
  });
});

describe('replace', () => {
  it('replaces the whole document as one undo step', () => {
    const doc = createDocument();
    doc.edit('Draw line', (scene) => drawLine(scene, SEGMENT));
    const drawn = doc.toData();
    const { model, view } = readShapeFile('cutLines.json');
    expect(doc.replace('Open cutLines.json', { model, cuts: view.cuts })).toBe(true);
    expect(doc.toData()).toEqual({ model, cuts: view.cuts });
    doc.undo();
    expect(doc.toData()).toEqual(drawn);
  });

  it('keeps the document when the data does not load', () => {
    const doc = boxDocument();
    const before = doc.toData();
    const broken = { model: { shapes: [], objects: [{ id: 'o1', shape: 's9' }] }, cuts: [] };
    expect(doc.replace('Open broken.json', broken)).toBeUndefined();
    expect(doc.toData()).toEqual(before);
    expect(doc.status.message).toBe('shape s9 does not exist');
  });
});
