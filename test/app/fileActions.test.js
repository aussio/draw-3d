// The file actions: save then open, Open as one undo step, adding a dropped
// file, and library tiles.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { createFileActions } from '../../src/app/fileActions.js';
import { createSession } from '../../src/app/session.js';
import { defaultSettings } from '../../src/core/settings.js';
import { drawLine } from '../../src/modeling/edits.js';
import { readScene, writeScene } from '../../src/format/sceneFormat.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { shapeFileText } from '../doc/shapeChecks.js';
import { memoryFileIO, memoryLibrary, memoryStorage } from './fakes.js';
import { errorText } from '../../src/core/statusText.js';

const SAVE_TIME = new Date(2026, 11, 23, 14, 5);
const SAVE_FILE_NAME = 'line-cube-2026-12-23-1405.json';
const SETTINGS_KEY = 'lineCube.settings';
const CAMERA = { position: [2, 2, 4], target: [0, 1, 0] };
const OFFSET = [3, 0, 0];
const OUT_OF_RANGE_SNAP_DISTANCE = 999;
const THUMB = 'data:image/png;base64,AAAA';

function setUp({ picks = [], storage = memoryStorage() } = {}) {
  const document = createDocument();
  const session = createSession({ prefs: createPrefs({ openStorage: () => storage }), document });
  const fileIO = memoryFileIO(picks);
  const library = memoryLibrary();
  const actions = createFileActions({ document, session, fileIO, library, now: () => SAVE_TIME });
  return { document, session, fileIO, library, actions, storage };
}

describe('save and open', () => {
  it('save writes the document with the camera, cut lines and settings as the view', () => {
    const { document, session, fileIO, actions } = setUp();
    document.edit('Add cut line', (scene, cuts) => cuts.push({ a: [0, 0, 0], b: [1, 0, 0] }));
    session.setCamera(CAMERA);
    expect(actions.save()).toBe(`Saved ${SAVE_FILE_NAME} to your Downloads folder.`);
    const [{ fileName, text }] = fileIO.downloads;
    expect(fileName).toBe(SAVE_FILE_NAME);
    const { view } = readScene(text);
    expect(view.camera).toEqual(CAMERA);
    expect(view.cuts).toEqual([{ a: [0, 0, 0], b: [1, 0, 0], curve: { type: 'line' } }]);
    expect(view.settings).toEqual(defaultSettings());
  });

  it('save then open gives the same data and the same bytes', () => {
    const first = setUp();
    first.actions.openText(shapeFileText('cutLines.json'), 'cutLines.json');
    first.document.edit('Draw line', (scene) => drawLine(scene, { start: { position: [3, 0, 0] }, end: { position: [4, 1, 0] } }));
    first.session.setCamera(CAMERA);
    const savedText = first.actions.sceneText();

    const second = setUp();
    expect(second.actions.openText(savedText, 'saved.json')).toBe('Opened saved.json.');
    expect(second.document.toData()).toEqual(first.document.toData());
    expect(second.session.camera).toEqual(first.session.camera);
    expect(second.session.settings).toEqual(first.session.settings);
    expect(second.actions.sceneText()).toBe(savedText);
  });

  it('Open is one undo step and applies the file camera and settings', () => {
    const { document, session, actions } = setUp();
    document.edit('Draw line', (scene) => drawLine(scene, { start: { position: [0, 0, 0] }, end: { position: [1, 0, 0] } }));
    const drawn = document.toData();
    actions.openText(shapeFileText('cutLines.json'), 'cutLines.json');
    const { model, view } = readScene(shapeFileText('cutLines.json'));
    expect(document.toData()).toEqual({ model, cuts: view.cuts });
    expect(session.camera).toEqual(view.camera);
    expect(session.settings).toEqual({ ...defaultSettings(), ...view.settings });

    document.undo();
    expect(document.toData()).toEqual(drawn);
    document.undo();
    expect(document.canUndo).toBe(false);
  });

  it('bad settings in an opened file are dropped and never reach the preferences', () => {
    const { session, actions, storage } = setUp();
    const scene = readScene(shapeFileText('cutLines.json'));
    scene.view.settings = { gridSize: 1, snapDistance: OUT_OF_RANGE_SNAP_DISTANCE, notASetting: 'x' };
    const text = writeScene(scene);
    actions.openText(text, 'bad.json');
    expect(session.settings).toEqual({ ...defaultSettings(), gridSize: 1 });
    expect(storage.getItem(SETTINGS_KEY)).toBeNull();
  });

  it('a file the reader refuses changes nothing and says why', () => {
    const { document, actions } = setUp();
    const message = actions.openText('{"format": "line-cube-scene", "version": 2}', 'old.json');
    expect(message).toEqual(errorText('Could not open old.json: version: must be 4, not 2'));
    expect(document.canUndo).toBe(false);
  });

  it('open asks the file picker, and does nothing when the user picks nothing', async () => {
    const picked = setUp({ picks: [{ name: 'box.json', text: shapeFileText('box.json') }] });
    expect(await picked.actions.open()).toBe('Opened box.json.');
    expect(picked.document.scene.objects()).toHaveLength(1);
    const empty = setUp();
    expect(await empty.actions.open()).toBeNull();
    expect(empty.document.canUndo).toBe(false);
  });
});

describe('adding a file', () => {
  it('inserts the objects as one undo step, ignoring the file view', () => {
    const { document, session, actions } = setUp();
    actions.openText(shapeFileText('box.json'), 'box.json');
    const camera = session.camera;
    expect(actions.insertText(shapeFileText('cutLines.json'), 'cutLines.json', OFFSET)).toBe('Added cutLines.json.');
    const objects = document.scene.objects();
    expect(objects).toHaveLength(2);
    expect(objects[1].transform.translation).toEqual(OFFSET);
    expect(document.cuts()).toEqual([]);
    expect(session.camera).toBe(camera);
    document.undo();
    expect(document.scene.objects()).toHaveLength(1);
  });
});

describe('library tiles', () => {
  it('the save frame holds every object by default, and saving a tile closes it', async () => {
    const { document, session, library, actions } = setUp();
    actions.openText(shapeFileText('cutLines.json'), 'cutLines.json');
    const before = document.toData();
    actions.startSaveFrame();
    expect(session.saveFrame).toEqual({ objectIds: ['o2'] });
    expect(document.toData()).toEqual(before);

    expect(await actions.saveTile({ name: 'Box', thumb: THUMB })).toBe('Saved Box to the library.');
    expect(session.saveFrame).toBeNull();
    const [tile] = library.tiles.values();
    expect(tile).toMatchObject({ name: 'Box', thumb: THUMB, savedAt: SAVE_TIME.toISOString() });
    const tileScene = readScene(tile.file);
    expect(tileScene.view).toBeNull();
    expect(tileScene.model.objects.map((object) => object.id)).toEqual(['o2']);
  });

  it('a tile holds only the objects in the frame', () => {
    const { document, actions } = setUp();
    actions.openText(shapeFileText('box.json'), 'box.json');
    actions.insertText(shapeFileText('box.json'), 'box.json', OFFSET);
    const [first, second] = document.scene.objects().map((object) => object.id);
    const model = readScene(actions.objectsText([second])).model;
    expect(model.objects.map((object) => object.id)).toEqual([second]);
    expect(model.objects.map((object) => object.id)).not.toContain(first);
  });

  it('adding a tile inserts its objects', async () => {
    const { document, library, actions } = setUp();
    const { id } = await library.save({ name: 'Box', thumb: THUMB, savedAt: SAVE_TIME.toISOString(), file: shapeFileText('box.json') });
    expect(await actions.addTile(id, OFFSET)).toBe('Added Box.');
    expect(document.scene.objects()).toHaveLength(1);
    expect(document.canUndo).toBe(true);
  });

  it('Save file during the save frame writes the whole scene, not the framed part', () => {
    const { document, session, fileIO, actions } = setUp();
    actions.openText(shapeFileText('box.json'), 'box.json');
    actions.insertText(shapeFileText('box.json'), 'box.json', OFFSET);
    const [first, second] = document.scene.objects().map((object) => object.id);
    const whole = actions.sceneText();
    actions.startSaveFrame([first]);
    actions.save();
    const [{ text }] = fileIO.downloads;
    expect(text).toBe(whole);
    expect(readScene(text).model.objects.map((object) => object.id)).toEqual([first, second]);
    expect(session.saveFrame).toEqual({ objectIds: [first] });
  });

  it('a save frame with nothing in it saves nothing', async () => {
    const { library, actions } = setUp();
    actions.startSaveFrame();
    expect(await actions.saveTile({ name: 'Empty', thumb: THUMB })).toEqual(errorText('There is nothing in the frame to save.'));
    expect(library.tiles.size).toBe(0);
  });
});

describe('tiles and dropped files come in closed', () => {
  it('a dropped file adds its own objects, opens nothing and leaves the open object alone', () => {
    const { document, session, actions } = setUp();
    actions.openText(shapeFileText('box.json'), 'box.json');
    session.setOpenObject('o2');
    const openShape = document.scene.shapeOfObject('o2').toData();
    actions.insertText(shapeFileText('box.json'), 'box.json', OFFSET);
    expect(document.scene.objects()).toHaveLength(2);
    expect(session.openObjectId).toBe('o2');
    expect(document.scene.shapeOfObject('o2').toData()).toEqual(openShape);
  });

  it('a tile with nothing open stays closed', async () => {
    const { session, library, actions } = setUp();
    const { id } = await library.save({ name: 'Box', thumb: THUMB, savedAt: SAVE_TIME.toISOString(), file: shapeFileText('box.json') });
    await actions.addTile(id, OFFSET);
    expect(session.openObjectId).toBeNull();
  });

  it('a tile with an object open adds its own object and leaves the open one alone', async () => {
    const { document, session, library, actions } = setUp();
    actions.openText(shapeFileText('box.json'), 'box.json');
    session.setOpenObject('o2');
    const openShape = document.scene.shapeOfObject('o2').toData();
    const { id } = await library.save({ name: 'Box', thumb: THUMB, savedAt: SAVE_TIME.toISOString(), file: shapeFileText('box.json') });
    await actions.addTile(id, OFFSET);
    expect(document.scene.objects()).toHaveLength(2);
    expect(session.openObjectId).toBe('o2');
    expect(document.scene.shapeOfObject('o2').toData()).toEqual(openShape);
  });

  it('an unnamed object from a tile takes the tile name', async () => {
    const { document, library, actions } = setUp();
    const { model } = readScene(shapeFileText('box.json'));
    const file = writeScene({ model: { ...model, objects: model.objects.map((object) => ({ ...object, name: '' })) }, view: null });
    const { id } = await library.save({ name: 'Table', thumb: THUMB, savedAt: SAVE_TIME.toISOString(), file });
    await actions.addTile(id, OFFSET);
    expect(document.scene.objects().map((object) => object.name)).toEqual(['Table']);
  });
});
