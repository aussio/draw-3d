// Copy and Paste of whole objects: what a copy takes, where each paste goes,
// and that a paste is on its own.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { createFileActions } from '../../src/app/fileActions.js';
import { createObjectActions } from '../../src/app/objectActions.js';
import { createSession } from '../../src/app/session.js';
import { errorText } from '../../src/core/statusText.js';
import { insertSceneData, movePoints } from '../../src/modeling/edits.js';
import { worldBox } from '../../src/modeling/measure.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { memoryFileIO, memoryLibrary, memoryStorage } from './fakes.js';

const FIRST_OBJECT = 'o2';
const BOX_POINT = 6;
const SECOND_BOX_OFFSET = [5, 0, 0];
const HOLD_REASON = 'A cut is running.';
// A quarter turn around Y, twice the size, away from the origin.
const PLACED = { translation: [1.5, 0.25, -2], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 2, 2] };
const NOT_OBJECTS = errorText('What you copied last is not a Line Cube object, so there is nothing to paste.');

function setUp({ file = 'box.json', twoBoxes = false } = {}) {
  const document = createDocument({ model: file ? readShapeFile(file).model : undefined });
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document });
  const actions = createFileActions({ document, session, fileIO: memoryFileIO(), library: memoryLibrary() });
  const { targets } = createObjectActions({ document, session });
  let secondBox = null;
  if (twoBoxes) [secondBox] = document.edit('Add box', (scene) => insertSceneData(scene, { model: readShapeFile('box.json').model, offset: SECOND_BOX_OFFSET })).objectIds;
  return { document, session, actions, targets, secondBox };
}

const objectIds = (document) => document.scene.objects().map((object) => object.id);
const leftOf = (document, objectId) => worldBox(document.scene, [objectId]).min[0];
const shapeContent = (document, objectId) => {
  const { id, ...content } = document.scene.shapeOfObject(objectId).toData();
  return content;
};
const pointTag = (objectId) => ({ objectId, kind: 'point', id: BOX_POINT });

describe('copy', () => {
  it('takes the whole object when only a part of it is selected', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(FIRST_OBJECT);
    session.setSelection([pointTag(FIRST_OBJECT)]);
    expect(actions.copy().message).toMatch(/^Copied /);
    actions.paste();
    const [, pasted] = objectIds(document);
    expect(shapeContent(document, pasted)).toEqual(shapeContent(document, FIRST_OBJECT));
  });

  it('takes the open object when nothing is selected', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(FIRST_OBJECT);
    expect(actions.copy().text).toBe(actions.objectsText([FIRST_OBJECT]));
    actions.paste();
    expect(objectIds(document)).toHaveLength(2);
  });

  it('takes the selected object, not the open one, when they differ', () => {
    const { session, actions, secondBox } = setUp({ twoBoxes: true });
    session.setOpenObject(FIRST_OBJECT);
    session.setSelection([pointTag(secondBox)]);
    expect(actions.copy().text).toBe(actions.objectsText([secondBox]));
  });

  it('with nothing selected or open says so and keeps the earlier copy', () => {
    const { document, session, actions, targets } = setUp();
    expect(actions.copy()).toEqual({ text: null, message: errorText('Select or open an object to copy it.') });
    expect(actions.paste().message).toEqual(errorText('Copy an object first, then paste it.'));
    session.setOpenObject(FIRST_OBJECT);
    expect(targets().ready.has('copy')).toBe(true);
    expect(targets().ready.has('paste')).toBe(false);
    actions.copy();
    session.setOpenObject(null);
    actions.copy();
    expect(targets().ready.has('copy')).toBe(false);
    expect(targets().ready.has('paste')).toBe(true);
    actions.paste();
    expect(objectIds(document)).toHaveLength(2);
  });
});

describe('paste', () => {
  it('puts each paste in the next free place, on the grid', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(FIRST_OBJECT);
    actions.copy();
    for (let count = 0; count < 3; count += 1) actions.paste();
    expect(objectIds(document).map((objectId) => leftOf(document, objectId))).toEqual([0, 2, 4, 6]);
  });

  it('selects one pasted object whole and opens it, also when another was open', () => {
    const { document, session, actions, targets } = setUp();
    session.setOpenObject(FIRST_OBJECT);
    actions.copy();
    actions.paste();
    const [, pasted] = objectIds(document);
    expect(session.openObjectId).toBe(pasted);
    expect(session.selectedObjectIds()).toEqual([pasted]);
    expect(targets().selection).toBe('1 object');
  });

  it('keeps several objects at the same distance, selects them all and opens none', () => {
    const { document, session, actions, secondBox } = setUp({ twoBoxes: true });
    session.selectObjects([FIRST_OBJECT, secondBox]);
    expect(actions.copy().message).toBe('Copied 2 objects.');
    expect(actions.paste().message).toBe('Pasted 2 objects.');
    const pasted = objectIds(document).slice(2);
    expect(leftOf(document, pasted[1]) - leftOf(document, pasted[0])).toBe(SECOND_BOX_OFFSET[0]);
    expect(session.selectedObjectIds()).toEqual(pasted);
    expect(session.openObjectId).toBeNull();
  });

  it('gives an object of its own: a change to one leaves the other alone', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(FIRST_OBJECT);
    actions.copy();
    actions.paste();
    const [, pasted] = objectIds(document);
    const pastedBefore = shapeContent(document, pasted);
    const moveCorner = (objectId) => document.edit('Move', (scene) => movePoints(scene, { objectId, moves: [{ pointId: BOX_POINT, position: [3, 3, 3] }] }));
    moveCorner(FIRST_OBJECT);
    expect(shapeContent(document, pasted)).toEqual(pastedBefore);
    // The copy holds what was there when it was made.
    actions.paste();
    expect(shapeContent(document, objectIds(document)[2])).toEqual(pastedBefore);
  });

  it('is one undo step, and works again after undo and redo', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(FIRST_OBJECT);
    actions.copy();
    const before = document.toData();
    actions.paste();
    const after = document.toData();
    document.undo();
    expect(document.toData()).toEqual(before);
    document.redo();
    expect(document.toData()).toEqual(after);
    document.undo();
    actions.paste();
    expect(objectIds(document)).toHaveLength(2);
  });

  it('works after the original is gone, and takes its free place', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(FIRST_OBJECT);
    actions.copy();
    document.replace('Clear', { model: { shapes: [], objects: [] }, cuts: [] });
    actions.paste();
    expect(worldBox(document.scene)).toEqual({ min: [0, 0, 0], max: [1, 1, 1] });
  });

  it.each(['strokes.json', 'disc.json', 'donut.json', 'faceWithHole.json', 'bugs/cut-not-work.json'])('keeps the curved lines and holes of %s', (file) => {
    const { document, session, actions } = setUp({ file });
    const originals = objectIds(document);
    session.selectObjects(originals);
    actions.copy();
    actions.paste();
    const pasted = objectIds(document).slice(originals.length);
    expect(pasted.map((objectId) => shapeContent(document, objectId))).toEqual(originals.map((objectId) => shapeContent(document, objectId)));
  });

  it('keeps the name, turn and size', () => {
    const { document, session, actions } = setUp();
    document.edit('Place', (scene) => scene.updateObject(FIRST_OBJECT, { name: 'Table', transform: PLACED }));
    session.selectObjects([FIRST_OBJECT]);
    expect(actions.copy().message).toBe('Copied Table.');
    actions.paste();
    const { name, transform } = document.scene.object(objectIds(document)[1]);
    expect(name).toBe('Table');
    expect(transform.rotation).toEqual(PLACED.rotation);
    expect(transform.scale).toEqual(PLACED.scale);
    const [x, y, z] = PLACED.translation;
    expect(transform.translation.slice(1)).toEqual([y, z]);
    expect(Number.isInteger(transform.translation[0] - x)).toBe(true);
  });

  it('does nothing while the document is held, and copy still works', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(FIRST_OBJECT);
    const release = document.hold(HOLD_REASON);
    expect(actions.copy().message).toMatch(/^Copied /);
    expect(actions.paste()).toEqual({ objectIds: [], message: errorText(HOLD_REASON) });
    expect(objectIds(document)).toEqual([FIRST_OBJECT]);
    expect(session.openObjectId).toBe(FIRST_OBJECT);
    release();
    actions.paste();
    expect(objectIds(document)).toHaveLength(2);
  });

  it('closes an open save frame, which would hide the pasted object', () => {
    const { session, actions } = setUp();
    session.setOpenObject(FIRST_OBJECT);
    actions.copy();
    actions.startSaveFrame();
    actions.paste();
    expect(session.saveFrame).toBeNull();
  });
});

describe('paste from another window', () => {
  it('adds the objects, and the Paste button then has them too', () => {
    const first = setUp();
    first.session.setOpenObject(FIRST_OBJECT);
    const { text } = first.actions.copy();
    const second = setUp({ file: null });
    second.actions.paste(text);
    second.actions.paste();
    expect(objectIds(second.document)).toHaveLength(2);
  });

  it.each(['some words', '{"format":"other"}', '{"format":"line-cube-scene","version":4,"model":{}}'])('refuses %j and keeps the earlier copy', (text) => {
    const { document, session, actions } = setUp();
    session.setOpenObject(FIRST_OBJECT);
    const copied = actions.copy().text;
    expect(actions.paste(text)).toEqual({ objectIds: [], message: NOT_OBJECTS });
    expect(objectIds(document)).toEqual([FIRST_OBJECT]);
    expect(session.copiedText).toBe(copied);
  });
});
