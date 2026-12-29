// The session: live settings, the camera, the selection, the open object, the
// chosen face, the loose line, the last copy and the library save frame. Undo
// leaves all of it alone. Only a setting the user changes goes back to the saved
// preferences.
import { checkSettings, defaultSettings } from '../core/settings.js';

// Where the camera looks from and at before anything sets it, in meters.
// These match the old app's starting view.
const START_CAMERA = Object.freeze({ position: Object.freeze([5, 4, 6.5]), target: Object.freeze([0, 0.6, 0]) });

// The kinds of tag a selection can hold, and how to tell that the item still
// exists in its object's shape. A new kind of pick adds one row here.
const TAG_KINDS = {
  point: (shape, id) => shape.hasPoint(id),
  edge: (shape, id) => shape.hasEdge(id),
  face: (shape, id) => shape.hasFace(id),
};

// needs:
//   prefs     { load(), save(values) } from storage/prefs.js. Neither throws.
//   document  the document from app/document.js. When it changes, the
//             session drops ids that no longer exist.
export function createSession({ prefs, document }) {
  // The values the user chose in the menus, as the preferences hold them.
  let chosen = checkSettings(prefs.load());
  let settings = Object.freeze({ ...defaultSettings(), ...chosen });
  let camera = START_CAMERA;
  let selection = Object.freeze([]);
  let openObjectId = null;
  // null, or { objectIds } while the library save frame is up.
  let saveFrame = null;
  // null, or { objectId, edgeId } of the last line when it touched nothing in
  // the open object, for the "Make new object" button. The next document
  // change, a change of the open object or a tool change drops it.
  let looseLine = null;
  // The scene text of the last copy, or null before the first one.
  let copiedText = null;
  const listeners = new Set();

  function notify() {
    for (const listener of [...listeners]) listener();
  }

  // Calls `listener` with no arguments after every change. Returns a function
  // that stops the calls.
  function onChanged(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  // --- settings ---------------------------------------------------------------

  // A change the user makes in the menus. It is the only change that goes
  // back to the preferences. A value the settings table refuses throws.
  function setSetting(name, value) {
    const good = checkSettings({ [name]: value });
    if (!Object.hasOwn(good, name)) throw new Error(`setting ${name} cannot be ${JSON.stringify(value)}`);
    chosen = { ...chosen, ...good };
    prefs.save(chosen);
    settings = Object.freeze({ ...settings, ...good });
    notify();
  }

  // After Open: the file's `view` (null, or { camera, cuts, settings }). Its
  // settings are laid over the preferences for this session only, after bad
  // values are dropped, so a bad file can never set them. A file without a
  // view keeps the camera. The old selection, open object and save frame
  // name items of the old drawing, so they go.
  function applyFileView(view) {
    settings = Object.freeze({ ...defaultSettings(), ...chosen, ...checkSettings(view?.settings) });
    if (view) camera = cameraOf(view.camera);
    selection = Object.freeze([]);
    openObjectId = null;
    saveFrame = null;
    looseLine = null;
    notify();
  }

  // --- camera -----------------------------------------------------------------

  function setCamera(values) {
    camera = cameraOf(values);
    notify();
  }

  // --- selection, open object and save frame ----------------------------------

  // tags: a list of { objectId, kind, id }, the same tags that picking gives.
  function setSelection(tags) {
    for (const tag of tags) {
      if (!Object.hasOwn(TAG_KINDS, tag.kind)) throw new Error(`a selection cannot hold a ${tag.kind}`);
    }
    selection = Object.freeze(tags.map(({ objectId, kind, id }) => Object.freeze({ objectId, kind, id })));
    notify();
  }

  // Selects every point, line and face of these objects.
  function selectObjects(objectIds) {
    const scene = document.scene;
    setSelection(
      objectIds.filter((objectId) => scene.object(objectId).shape !== null).flatMap((objectId) => {
        const shape = scene.shapeOfObject(objectId);
        const tagsOf = (kind, items) => items.map(({ id }) => ({ objectId, kind, id }));
        return [...tagsOf('point', shape.points()), ...tagsOf('edge', shape.edges()), ...tagsOf('face', shape.faces())];
      }),
    );
  }

  // The objects that hold any part of the selection.
  function selectedObjectIds() {
    return [...new Set(selection.map((tag) => tag.objectId))];
  }

  // The whole objects an action can take: those that hold the selection, or
  // else the open object.
  function targetObjectIds() {
    if (selection.length) return selectedObjectIds();
    return openObjectId === null ? [] : [openObjectId];
  }

  function setCopiedText(text) {
    copiedText = text;
    notify();
  }

  // objectId: the object new lines go into, or null to close it. The
  // "Make new object" button belongs to the old open object, so it goes.
  function setOpenObject(objectId) {
    openObjectId = objectId;
    looseLine = null;
    notify();
  }

  // line: { objectId, edgeId }, or null to hide the "Make new object" button.
  function setLooseLine(line) {
    looseLine = line === null ? null : Object.freeze({ objectId: line.objectId, edgeId: line.edgeId });
    notify();
  }

  // objectIds: the objects the tile will hold, or null to close the frame.
  function setSaveFrame(objectIds) {
    saveFrame = objectIds === null ? null : Object.freeze({ objectIds: Object.freeze([...objectIds]) });
    notify();
  }

  // --- following the document -------------------------------------------------

  // After a document change, the "Make new object" button goes, and the
  // selection, the open object and the save frame keep only what still
  // exists.
  function followDocument() {
    const scene = document.scene;
    const keptTags = selection.filter((tag) => tagExists(scene, tag));
    const keptOpenObject = openObjectId !== null && !scene.hasObject(openObjectId) ? null : openObjectId;
    const keptFrame = saveFrame && keptFrameOf(scene, saveFrame);
    const anyDropped = keptTags.length !== selection.length || keptOpenObject !== openObjectId || keptFrame !== saveFrame || looseLine !== null;
    if (!anyDropped) return;
    selection = Object.freeze(keptTags);
    openObjectId = keptOpenObject;
    saveFrame = keptFrame;
    looseLine = null;
    notify();
  }

  document.onChanged(followDocument);

  return {
    // A frozen copy, safe to hand to a tool with each event.
    get settings() {
      return settings;
    },
    get camera() {
      return camera;
    },
    get selection() {
      return selection;
    },
    get openObjectId() {
      return openObjectId;
    },
    // The face that Draw and Cut work on, as { objectId, faceId }: the
    // selection when it is exactly one face of the open object. Otherwise
    // null. It comes from the selection, so it is never saved.
    get chosenFace() {
      return chosenFaceOf(selection, openObjectId);
    },
    get saveFrame() {
      return saveFrame;
    },
    get looseLine() {
      return looseLine;
    },
    get copiedText() {
      return copiedText;
    },
    selectedObjectIds,
    targetObjectIds,
    onChanged,
    setSetting,
    applyFileView,
    setCamera,
    setSelection,
    selectObjects,
    setCopiedText,
    setOpenObject,
    setLooseLine,
    setSaveFrame,
  };
}

function chosenFaceOf(selection, openObjectId) {
  if (selection.length !== 1) return null;
  const [tag] = selection;
  if (tag.kind !== 'face' || openObjectId === null || tag.objectId !== openObjectId) return null;
  return Object.freeze({ objectId: tag.objectId, faceId: tag.id });
}

function cameraOf({ position, target }) {
  return Object.freeze({ position: Object.freeze([...position]), target: Object.freeze([...target]) });
}

function tagExists(scene, { objectId, kind, id }) {
  if (!scene.hasObject(objectId) || scene.object(objectId).shape === null) return false;
  return TAG_KINDS[kind](scene.shapeOfObject(objectId), id);
}

// The save frame with only the objects that still exist: the same frame if
// none went, null if all went.
function keptFrameOf(scene, frame) {
  const kept = frame.objectIds.filter((objectId) => scene.hasObject(objectId));
  if (kept.length === frame.objectIds.length) return frame;
  return kept.length ? Object.freeze({ objectIds: Object.freeze(kept) }) : null;
}
