// The warning after an edit that broke a closed shape: which changes warn,
// what ends a warning, and the fade.
import { describe, expect, it } from 'vitest';
import { FADE_MILLISECONDS, WARNING_MILLISECONDS, createBreakWarning } from '../../src/app/breakWarning.js';
import { createBackgroundEdits } from '../../src/app/backgroundEdits.js';
import { createDocument } from '../../src/app/document.js';
import { findBreaks } from '../../src/modeling/breaks.js';
import { drawLine, erase, movePoints } from '../../src/modeling/edits.js';
import { readShapeFile } from '../doc/shapeChecks.js';

const OBJECT = 'o2';
const CORNER = 5;
const THROUGH_THE_BOX = [0.5, 2, 0.5];
const LINES_OF_A_SIDE = 4;

// `waiting` holds the checks that run, each as a function that ends it.
function setUp({ endAtOnce = true } = {}) {
  let now = 0;
  const waiting = [];
  const doc = createDocument({ model: readShapeFile('box.json').model });
  const jobs = {
    run: (name, input) => {
      let end;
      const result = new Promise((resolve) => (end = () => resolve({ value: findBreaks(structuredClone(input)) })));
      if (endAtOnce) end();
      else waiting.push(end);
      return { result, cancel: () => {} };
    },
  };
  const warning = createBreakWarning({ document: doc, jobs, clock: () => now });
  return { doc, warning, waiting, wait: (milliseconds) => (now += milliseconds) };
}

const settled = () => new Promise((resolve) => setTimeout(resolve));
const [SIDE, OTHER_SIDE] = readShapeFile('box.json').model.shapes[0].faces.map(({ id }) => id);
const eraseSide = (scene, faceId = SIDE) => erase(scene, { objectId: OBJECT, faceIds: [faceId] });
const moveCorner = (scene) => movePoints(scene, { objectId: OBJECT, moves: [{ pointId: CORNER, position: THROUGH_THE_BOX }] });

describe('the warning after an edit', () => {
  it('says what broke, and leaves the edit alone', async () => {
    const { doc, warning } = setUp();
    doc.edit('Erase', (scene) => eraseSide(scene));
    const erased = doc.toData();
    await settled();
    expect(warning.found.objects).toMatchObject([{ objectId: OBJECT, crossings: [] }]);
    expect(warning.found.objects[0].openingLines).toHaveLength(LINES_OF_A_SIDE);
    expect(doc.toData()).toEqual(erased);
    expect(doc.status).toEqual({ message: 'Erase', error: null });
  });

  it('shows for 5 seconds and then fades out', async () => {
    const { doc, warning, wait } = setUp();
    doc.edit('Erase', (scene) => eraseSide(scene));
    await settled();
    wait(WARNING_MILLISECONDS);
    expect(warning.opacity).toBe(1);
    wait(FADE_MILLISECONDS / 2);
    expect(warning.opacity).toBeCloseTo(0.5);
    wait(FADE_MILLISECONDS);
    expect(warning.opacity).toBe(0);
  });

  it('waits for the end of a drag', async () => {
    const { doc, warning } = setUp();
    doc.begin('Move');
    doc.update(moveCorner);
    await settled();
    expect(warning.found).toBeNull();
    doc.commit();
    await settled();
    expect(warning.found.objects[0].crossings.length).toBeGreaterThan(0);
  });

  it('also comes after an edit that a worker made', async () => {
    const { doc, warning } = setUp();
    const jobs = { run: (name, { data }) => ({ result: Promise.resolve({ value: cutOpen(data) }), cancel: () => {} }) };
    await createBackgroundEdits({ document: doc, jobs }).run({ label: 'Cut', jobName: 'cut', input: {}, texts: { busy: 'Busy.' } });
    await settled();
    expect(warning.found.objects[0].openingLines).toHaveLength(LINES_OF_A_SIDE);
  });

  it('ends with the next edit, the next drag and undo', async () => {
    const { doc, warning } = setUp();
    const changes = [
      () => doc.edit('Draw line', (scene) => drawLine(scene, { start: { position: [3, 0, 3] }, end: { position: [4, 0, 3] } })),
      () => {
        doc.begin('Move');
        doc.update(moveCorner);
      },
      () => doc.undo(),
    ];
    for (const change of changes) {
      doc.edit('Erase', (scene) => eraseSide(scene));
      await settled();
      expect(warning.opacity).toBe(1);
      change();
      await settled();
      expect(warning.opacity).toBe(0);
      while (doc.undo());
    }
  });

  it('stays while the document refuses a change', async () => {
    const { doc, warning } = setUp();
    doc.edit('Erase', (scene) => eraseSide(scene));
    await settled();
    doc.edit('Broken', () => {
      throw new Error('no such luck');
    });
    expect(warning.opacity).toBe(1);
  });

  it('does not come after undo, redo, Open or an edit that broke nothing', async () => {
    const { doc, warning } = setUp();
    const closed = doc.toData();
    doc.replace('Open', cutOpen(closed));
    await settled();
    expect(warning.found).toBeNull();
    doc.undo();
    await settled();
    expect(warning.found).toBeNull();
    doc.redo();
    await settled();
    expect(warning.found).toBeNull();
    doc.edit('Erase', (scene) => eraseSide(scene, OTHER_SIDE));
    await settled();
    expect(warning.found).toBeNull();
  });

  it('drops an answer that comes after a later change', async () => {
    const { doc, warning, waiting } = setUp({ endAtOnce: false });
    doc.edit('Erase', (scene) => eraseSide(scene));
    doc.undo();
    waiting[0]();
    await settled();
    expect(warning.found).toBeNull();
    doc.edit('Move', moveCorner);
    waiting[1]();
    await settled();
    expect(warning.found.objects[0].openingLines).toEqual([]);
  });
});

function cutOpen(data) {
  const copy = createDocument(data);
  copy.edit('Erase', (scene) => eraseSide(scene));
  return copy.toData();
}
