// The file actions: Save and Open a scene file, add a dropped file, save or
// add a library tile, and copy and paste objects as scene text. They join the
// document, the session and storage. Each action returns the message for the status line. A message that says
// the action failed is an error text, so the status line flashes.
import { errorText } from '../core/statusText.js';
import { createScene, objectName } from '../doc/scene.js';
import { readScene, writeScene } from '../format/sceneFormat.js';
import { insertSceneData } from '../modeling/edits.js';
import { besideOffset, worldBox } from '../modeling/measure.js';

// Saved files are named like line-cube-2026-12-23-1405.json, as in the old app.
const FILE_NAME_START = 'line-cube';
const FILE_NAME_END = '.json';
const DATE_PART_DIGITS = 2;

const PASTE_LABEL = 'Paste';
const NOTHING_TO_COPY = errorText('Select or open an object to copy it.');
const NOTHING_TO_PASTE = errorText('Copy an object first, then paste it.');
const NOT_OBJECTS = errorText('What you copied last is not a Line Cube object, so there is nothing to paste.');

// needs:
//   document  from app/document.js
//   session   from app/session.js
//   fileIO    { download(fileName, text), pickFile() } from storage/fileIO.js
//   library   { save(tile), get(id) } from storage/libraryDB.js
//   now       the current date, so tests can fix it
export function createFileActions({ document, session, fileIO, library, now = () => new Date() }) {
  // --- scene files ------------------------------------------------------------

  // The text of a scene file: the document, plus the session's camera and
  // settings as the view.
  function sceneText() {
    const { model, cuts } = document.toData();
    return writeScene({ model, view: { camera: session.camera, cuts, settings: session.settings } });
  }

  function save() {
    const fileName = sceneFileName(now());
    fileIO.download(fileName, sceneText());
    return `Saved ${fileName} to your Downloads folder.`;
  }

  // Replaces the document with the file, as one undo step, and applies the
  // file's camera and settings to the session.
  function openText(text, name) {
    const data = readSceneText(text);
    if (!data.scene) return errorText(`Could not open ${name}: ${data.problem}`);
    const { model, view } = data.scene;
    const opened = document.replace(`Open ${name}`, { model, cuts: view?.cuts ?? [] });
    if (!opened) return errorText(`Could not open ${name}: ${document.status.message}`);
    session.applyFileView(view);
    return `Opened ${name}.`;
  }

  // Lets the user pick a file and opens it. Resolves to the status message, or
  // to null if the user picked nothing.
  async function open() {
    const picked = await fileIO.pickFile();
    return picked ? openText(picked.text, picked.name) : null;
  }

  // Adds the objects of a file to the scene, as one undo step. Dropping a
  // file and adding a tile both come here. The file's view is ignored.
  // `offset` moves every new object, in meters. The new objects come in as
  // their own closed objects: nothing opens, and nothing joins the open
  // object. With `objectName`, new objects that have no name take it.
  function insertText(text, name, offset, objectName = null) {
    const data = readSceneText(text);
    if (!data.scene) return errorText(`Could not add ${name}: ${data.problem}`);
    const added = document.edit(`Add ${name}`, (scene) => {
      const inserted = insertSceneData(scene, { model: data.scene.model, offset });
      if (objectName) nameObjects(scene, inserted.objectIds, objectName);
      return inserted;
    });
    if (!added) return errorText(`Could not add ${name}: ${document.status.message}`);
    return `Added ${name}.`;
  }

  // --- library tiles ----------------------------------------------------------

  // The text of a tile or a copy: only these objects and their shapes, with
  // no view.
  function objectsText(objectIds) {
    return writeScene({ model: document.scene.extract(objectIds), view: null });
  }

  // Puts up the library save frame around these objects, every object when
  // none are given. The scene view hides the rest; the document stays whole.
  function startSaveFrame(objectIds = document.scene.objects().map((object) => object.id)) {
    session.setSaveFrame(objectIds);
  }

  function cancelSaveFrame() {
    session.setSaveFrame(null);
  }

  // Saves the objects in the save frame as a tile, then closes the frame.
  // `thumb` is the picture, taken by the camera helper.
  async function saveTile({ name, thumb }) {
    const frame = session.saveFrame;
    if (!frame || !frame.objectIds.length) return errorText('There is nothing in the frame to save.');
    const file = objectsText(frame.objectIds);
    try {
      await library.save({ name, thumb, savedAt: now().toISOString(), file });
    } catch (error) {
      return errorText(`Could not save ${name} to the library: ${error.message}`);
    }
    session.setSaveFrame(null);
    return `Saved ${name} to the library.`;
  }

  async function addTile(tileId, offset) {
    const tile = await library.get(tileId);
    if (!tile) return errorText('That tile is no longer in the library.');
    return insertText(tile.file, tile.name, offset, tile.name);
  }

  // --- copy and paste ---------------------------------------------------------

  // Copies the whole objects that are selected, or else the open object.
  // Returns { text, message }, with `text` null when there is nothing to
  // copy; the earlier copy then stays.
  function copy() {
    const objectIds = session.targetObjectIds();
    if (!objectIds.length) return { text: null, message: NOTHING_TO_COPY };
    const text = objectsText(objectIds);
    session.setCopiedText(text);
    return { text, message: `Copied ${namesText(objectIds)}.` };
  }

  // Adds the objects of a copy as one undo step, in the first free place to
  // the right of where they were copied, and selects them. The Move tool
  // drags a whole selection only in the open object, so one pasted object
  // opens. Several come in closed, as a tile does. Returns { objectIds,
  // message }, with no ids when nothing was pasted.
  function paste(text = session.copiedText) {
    if (!text) return { objectIds: [], message: NOTHING_TO_PASTE };
    const { scene: copied } = readSceneText(text);
    if (!copied?.model.objects.length) return { objectIds: [], message: NOT_OBJECTS };
    const pasted = document.edit(PASTE_LABEL, (scene) => insertSceneData(scene, { model: copied.model, offset: freeOffset(scene, copied.model) }));
    if (!pasted) return { objectIds: [], message: errorText(document.status.message) };
    const { objectIds } = pasted;
    if (text !== session.copiedText) session.setCopiedText(text);
    // An open save frame shows only its own objects, so it would hide these.
    if (session.saveFrame) cancelSaveFrame();
    session.selectObjects(objectIds);
    if (objectIds.length === 1) session.setOpenObject(objectIds[0]);
    return { objectIds, message: `Pasted ${namesText(objectIds)}.` };
  }

  function freeOffset(scene, model) {
    const box = worldBox(createScene(model));
    const boxes = scene.objects().map((object) => worldBox(scene, [object.id]));
    return box ? besideOffset(boxes.filter(Boolean), box) : undefined;
  }

  // "Table" for one object, or "3 objects".
  function namesText(objectIds) {
    return objectIds.length === 1 ? objectName(document.scene.object(objectIds[0])) : `${objectIds.length} objects`;
  }

  return { sceneText, save, openText, open, insertText, objectsText, startSaveFrame, cancelSaveFrame, saveTile, addTile, copy, paste };
}

// A tile's objects take the tile's name when they have none, so a snap to
// one of them reads "point · Table".
function nameObjects(scene, objectIds, name) {
  for (const objectId of objectIds) {
    if (!scene.object(objectId).name) scene.updateObject(objectId, { name });
  }
}

// { scene } from the text, or { problem } with the reader's message.
function readSceneText(text) {
  try {
    return { scene: readScene(text) };
  } catch (error) {
    return { problem: error.message };
  }
}

function sceneFileName(date) {
  const pad = (value) => String(value).padStart(DATE_PART_DIGITS, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${FILE_NAME_START}-${day}-${pad(date.getHours())}${pad(date.getMinutes())}${FILE_NAME_END}`;
}
