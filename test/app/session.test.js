// The session: settings from the preferences, file settings for this session
// only, a blocked store, and ids that the document no longer has.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { createSession } from '../../src/app/session.js';
import { defaultSettings } from '../../src/core/settings.js';
import { erase } from '../../src/modeling/edits.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { blockedStorage, memoryStorage } from './fakes.js';

const SETTINGS_KEY = 'lineCube.settings';
const BOX_OBJECT = 'o2';
// Line 9 of the box runs from point 5 to point 6, on faces 13 and 26.
const BOX_LINE = 9;
const BOX_POINT = 5;
const OTHER_POINT = 1;
const FRONT_FACE = 13;
const LARGE_SNAP_DISTANCE = 25;
const OUT_OF_RANGE_SNAP_DISTANCE = 999;
const CAMERA = { position: [1, 2, 3], target: [0, 0.5, 0] };

function setUp(storage = memoryStorage()) {
  const document = createDocument({ model: readShapeFile('box.json').model });
  const prefs = createPrefs({ openStorage: () => storage });
  const session = createSession({ prefs, document });
  return { document, session, storage };
}

function savedPrefs(storage) {
  return JSON.parse(storage.getItem(SETTINGS_KEY));
}

describe('settings', () => {
  it('start from the defaults with the good saved preferences on top', () => {
    const storage = memoryStorage({ [SETTINGS_KEY]: JSON.stringify({ gridSize: 1, snapDistance: OUT_OF_RANGE_SNAP_DISTANCE, wobble: 1 }) });
    const { session } = setUp(storage);
    expect(session.settings).toEqual({ ...defaultSettings(), gridSize: 1 });
    expect(Object.isFrozen(session.settings)).toBe(true);
  });

  it('a change the user makes goes to the preferences and sends changed', () => {
    const { session, storage } = setUp();
    let notices = 0;
    session.onChanged(() => (notices += 1));
    session.setSetting('snapDistance', LARGE_SNAP_DISTANCE);
    expect(session.settings.snapDistance).toBe(LARGE_SNAP_DISTANCE);
    expect(savedPrefs(storage)).toEqual({ snapDistance: LARGE_SNAP_DISTANCE });
    expect(notices).toBe(1);
  });

  it('refuses a value the settings table does not allow', () => {
    const { session, storage } = setUp();
    expect(() => session.setSetting('snapDistance', OUT_OF_RANGE_SNAP_DISTANCE)).toThrow('setting snapDistance cannot be 999');
    expect(storage.getItem(SETTINGS_KEY)).toBeNull();
  });

  it('drops bad settings in a file, and never writes file settings to the preferences', () => {
    const { session, storage } = setUp();
    session.setSetting('showFaces', false);
    session.applyFileView({
      camera: CAMERA,
      cuts: [],
      settings: { gridSize: 0.25, snapDistance: OUT_OF_RANGE_SNAP_DISTANCE, tool: 'paint', madeUp: true },
    });
    expect(session.settings).toEqual({ ...defaultSettings(), showFaces: false, gridSize: 0.25 });
    expect(savedPrefs(storage)).toEqual({ showFaces: false });

    session.setSetting('snapToGrid', false);
    expect(savedPrefs(storage)).toEqual({ showFaces: false, snapToGrid: false });
    expect(session.settings.gridSize).toBe(0.25);
  });

  it('a file without a view goes back to the preferences and keeps the camera', () => {
    const { session } = setUp();
    session.setCamera(CAMERA);
    session.applyFileView({ camera: CAMERA, cuts: [], settings: { gridSize: 1 } });
    session.applyFileView(null);
    expect(session.settings).toEqual(defaultSettings());
    expect(session.camera).toEqual(CAMERA);
  });
});

describe('a blocked browser store', () => {
  it('does not stop createSession, and the settings still work', () => {
    const { session } = setUp(blockedStorage());
    expect(session.settings).toEqual(defaultSettings());
    session.setSetting('gridSize', 1);
    expect(session.settings.gridSize).toBe(1);
  });

  it('does not stop createSession when even opening the store throws', () => {
    const document = createDocument();
    const prefs = createPrefs({
      openStorage: () => {
        throw new Error('SecurityError');
      },
    });
    const session = createSession({ prefs, document });
    expect(session.settings).toEqual(defaultSettings());
  });

  it('does not stop createSession when the saved text is not JSON', () => {
    const { session } = setUp(memoryStorage({ [SETTINGS_KEY]: '{not json' }));
    expect(session.settings).toEqual(defaultSettings());
  });
});

describe('camera, selection, open object and save frame', () => {
  it('each change sends changed', () => {
    const { session } = setUp();
    let notices = 0;
    session.onChanged(() => (notices += 1));
    session.setCamera(CAMERA);
    session.setSelection([{ objectId: BOX_OBJECT, kind: 'point', id: BOX_POINT }]);
    session.setOpenObject(BOX_OBJECT);
    session.setSaveFrame([BOX_OBJECT]);
    expect(notices).toBe(4);
    expect(session.camera).toEqual(CAMERA);
    expect(session.openObjectId).toBe(BOX_OBJECT);
    expect(session.saveFrame).toEqual({ objectIds: [BOX_OBJECT] });
  });

  it('refuses a tag of a kind it does not know', () => {
    const { session } = setUp();
    expect(() => session.setSelection([{ objectId: BOX_OBJECT, kind: 'corner', id: 1 }])).toThrow('cannot hold a corner');
  });

  it('applying a file view clears the selection, the open object and the save frame', () => {
    const { session } = setUp();
    session.setSelection([{ objectId: BOX_OBJECT, kind: 'point', id: BOX_POINT }]);
    session.setOpenObject(BOX_OBJECT);
    session.setSaveFrame([BOX_OBJECT]);
    session.applyFileView({ camera: CAMERA, cuts: [], settings: {} });
    expect(session.selection).toEqual([]);
    expect(session.openObjectId).toBeNull();
    expect(session.saveFrame).toBeNull();
    expect(session.camera).toEqual(CAMERA);
  });
});

describe('following the document', () => {
  it('drops erased ids from the selection and keeps the rest', () => {
    const { document, session } = setUp();
    session.setSelection([
      { objectId: BOX_OBJECT, kind: 'edge', id: BOX_LINE },
      { objectId: BOX_OBJECT, kind: 'face', id: FRONT_FACE },
      { objectId: BOX_OBJECT, kind: 'point', id: OTHER_POINT },
    ]);
    let notices = 0;
    session.onChanged(() => (notices += 1));
    document.edit('Erase', (scene) => erase(scene, { objectId: BOX_OBJECT, pointIds: [BOX_POINT] }));
    expect(session.selection).toEqual([{ objectId: BOX_OBJECT, kind: 'point', id: OTHER_POINT }]);
    expect(notices).toBe(1);
  });

  it('drops a removed object from the open object and the save frame', () => {
    const { document, session } = setUp();
    session.setOpenObject(BOX_OBJECT);
    session.setSaveFrame([BOX_OBJECT]);
    session.setSelection([{ objectId: BOX_OBJECT, kind: 'point', id: BOX_POINT }]);
    document.edit('Erase', (scene) => erase(scene, { objectId: BOX_OBJECT, pointIds: scene.shapeOfObject(BOX_OBJECT).points().map((point) => point.id) }));
    expect(document.scene.hasObject(BOX_OBJECT)).toBe(false);
    expect(session.openObjectId).toBeNull();
    expect(session.saveFrame).toBeNull();
    expect(session.selection).toEqual([]);
  });

  it('sends no notice when nothing is dropped', () => {
    const { document, session } = setUp();
    session.setSelection([{ objectId: BOX_OBJECT, kind: 'point', id: OTHER_POINT }]);
    let notices = 0;
    session.onChanged(() => (notices += 1));
    document.edit('Erase', (scene) => erase(scene, { objectId: BOX_OBJECT, edgeIds: [BOX_LINE] }));
    expect(notices).toBe(0);
  });
});

describe('the loose line', () => {
  it('goes with the next document change, a change of the open object or a file view', () => {
    const { document, session } = setUp();
    const line = { objectId: BOX_OBJECT, edgeId: BOX_LINE };
    session.setOpenObject(BOX_OBJECT);
    session.setLooseLine(line);
    expect(session.looseLine).toEqual(line);
    expect(Object.isFrozen(session.looseLine)).toBe(true);
    document.edit('Erase', (scene) => erase(scene, { objectId: BOX_OBJECT, edgeIds: [BOX_LINE] }));
    expect(session.looseLine).toBeNull();
    session.setLooseLine(line);
    session.setOpenObject(null);
    expect(session.looseLine).toBeNull();
    session.setLooseLine(line);
    session.applyFileView(null);
    expect(session.looseLine).toBeNull();
  });
});

describe('the chosen face', () => {
  const frontFaceTag = { objectId: BOX_OBJECT, kind: 'face', id: FRONT_FACE };

  it('is the one selected face of the open object', () => {
    const { session } = setUp();
    session.setOpenObject(BOX_OBJECT);
    session.setSelection([frontFaceTag]);
    expect(session.chosenFace).toEqual({ objectId: BOX_OBJECT, faceId: FRONT_FACE });
  });

  it('is null with no object open, or with any other selection', () => {
    const { session } = setUp();
    session.setSelection([frontFaceTag]);
    expect(session.chosenFace).toBeNull();
    session.setOpenObject(BOX_OBJECT);
    session.setSelection([]);
    expect(session.chosenFace).toBeNull();
    session.setSelection([{ objectId: BOX_OBJECT, kind: 'point', id: BOX_POINT }]);
    expect(session.chosenFace).toBeNull();
    session.setSelection([frontFaceTag, { objectId: BOX_OBJECT, kind: 'edge', id: BOX_LINE }]);
    expect(session.chosenFace).toBeNull();
  });

  it('goes when the object closes or the face is erased', () => {
    const { document, session } = setUp();
    session.setOpenObject(BOX_OBJECT);
    session.setSelection([frontFaceTag]);
    session.setOpenObject(null);
    expect(session.chosenFace).toBeNull();
    session.setOpenObject(BOX_OBJECT);
    document.edit('Erase', (scene) => erase(scene, { objectId: BOX_OBJECT, pointIds: [BOX_POINT] }));
    expect(session.chosenFace).toBeNull();
  });
});
