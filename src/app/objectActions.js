// The object actions: open and close the object that new lines go into, and
// Join, Separate, Clean up, Delete and "Make new object". They join the
// document and the session. Each action returns the message for the status
// line. Join, Separate, Clean up, Delete and Make new object are one undo
// step each, and the selection follows its points to their new ids. A
// message that says the action did not happen is an error text, so the
// status line flashes. The clean up preview shows what Clean up would
// change at the current Clean up distance.
import { errorText } from '../core/statusText.js';
import { objectName } from '../doc/scene.js';
import { cleanUp as cleanUpObject } from '../modeling/cleanUp.js';
import { previewCleanUp } from '../modeling/cleanUpPreview.js';
import { erase, joinObjects, separate } from '../modeling/edits.js';

const JOIN_LABEL = 'Join objects';
const SEPARATE_LABEL = 'Separate';
const MAKE_NEW_OBJECT_LABEL = 'Make new object';
const CLEAN_UP_LABEL = 'Clean up';
const DELETE_LABEL = 'Delete';

const NOTHING_OPEN = errorText('No object is open.');
const NEXT_LINE_NEW = 'The next line starts a new object, unless it starts or ends on a point of an object.';
const JOIN_NEEDS_TWO = errorText('Select parts of two or more objects to join them.');
const SEPARATE_NEEDS_ONE = errorText('Open an object, or select one, to separate its loose pieces.');
const SEPARATE_ONE_AT_A_TIME = errorText('Select one object at a time to separate it.');
const NO_LOOSE_LINE = errorText('There is no new line to move into its own object.');
const CLEAN_UP_NEEDS_OPEN = errorText('Open an object first, then clean it up.');
const DELETE_NEEDS_OPEN = errorText('Open an object, then select the points, lines or faces to delete.');
const DELETE_NEEDS_SELECTION = errorText('Select a point, line or face in the open object to delete it.');

// needs:
//   document  from app/document.js
//   session   from app/session.js: the open object, the selection, the
//             loose line, the face detail setting for Join and the Clean up
//             distance
export function createObjectActions({ document, session }) {
  // The last clean up preview, with what it was made from, so a preview
  // that is asked for each frame runs Clean up again only after a change.
  let lastPreview = null;

  function nameOf(objectId) {
    return objectName(document.scene.object(objectId));
  }

  // The message after an edit that threw: the document put the scene back
  // and holds the reason in its status.
  function failedEdit() {
    return errorText(document.status.message);
  }

  // --- opening and closing ----------------------------------------------------

  function openObject(objectId) {
    session.setOpenObject(objectId);
    return `Drawing in ${nameOf(objectId)}.`;
  }

  // "Done": closes the open object.
  function done() {
    const objectId = session.openObjectId;
    if (objectId === null) return NOTHING_OPEN;
    const name = nameOf(objectId);
    session.setOpenObject(null);
    return `Done with ${name}. ${NEXT_LINE_NEW}`;
  }

  // "New object": closes the open object, so the next line that touches no
  // object makes a new one.
  function newObject() {
    if (session.openObjectId !== null) session.setOpenObject(null);
    return NEXT_LINE_NEW;
  }

  // --- Join ---------------------------------------------------------------------

  // Joins the objects that hold the selection into one. The open object, if
  // it is one of them, keeps its id and stays open; otherwise the first of
  // them in the scene does.
  function join() {
    const objectIds = joinOrder(selectedObjectIds());
    if (objectIds.length < 2) return JOIN_NEEDS_TWO;
    const before = session.selection;
    const joined = document.edit(JOIN_LABEL, (scene) => joinObjects(scene, { objectIds, detail: session.settings.patchDetail }));
    if (!joined) return failedEdit();
    session.setSelection(followTags(before, (tag) => (tag.objectId === joined.objectId ? tag : joined.moved.get(tag.objectId)?.get(tag.id))));
    return `Joined ${objectIds.length} objects into ${nameOf(joined.objectId)}.`;
  }

  function selectedObjectIds() {
    return [...new Set(session.selection.map((tag) => tag.objectId))];
  }

  function joinOrder(objectIds) {
    const inScene = document.scene
      .objects()
      .map((object) => object.id)
      .filter((objectId) => objectIds.includes(objectId));
    const open = session.openObjectId;
    return inScene.includes(open) ? [open, ...inScene.filter((objectId) => objectId !== open)] : inScene;
  }

  // --- Separate -----------------------------------------------------------------

  // Splits the loose pieces of the open object, or else of the one object
  // that holds the selection, into objects of their own.
  function separatePieces() {
    const target = separateTarget();
    if (target.message) return target.message;
    const { objectId } = target;
    const name = nameOf(objectId);
    if (document.scene.shapeOfObject(objectId).connectedPieces().length < 2) return errorText(`${name} is one piece, so there is nothing to separate.`);
    const before = session.selection;
    const separated = document.edit(SEPARATE_LABEL, (scene) => separate(scene, { objectId }));
    if (!separated) return failedEdit();
    session.setSelection(followTags(before, (tag) => (tag.objectId === objectId ? (separated.moved.get(tag.id) ?? tag) : tag)));
    return `Separated ${name} into ${separated.objectIds.length} objects.`;
  }

  function separateTarget() {
    if (session.openObjectId !== null) return { objectId: session.openObjectId };
    const objectIds = selectedObjectIds();
    if (!objectIds.length) return { message: SEPARATE_NEEDS_ONE };
    if (objectIds.length > 1) return { message: SEPARATE_ONE_AT_A_TIME };
    return { objectId: objectIds[0] };
  }

  // --- Clean up -----------------------------------------------------------------

  // Tidies the open object (see modeling/cleanUp.js) at the Clean up distance,
  // and says what went.
  function cleanUp() {
    const objectId = session.openObjectId;
    if (objectId === null) return CLEAN_UP_NEEDS_OPEN;
    const name = nameOf(objectId);
    const weldDistance = session.settings.cleanUpDistance;
    const removed = document.edit(CLEAN_UP_LABEL, (scene) => cleanUpObject(scene, { objectId, weldDistance }));
    if (!removed) return failedEdit();
    if (!removed.changed) return `${name} is already clean, so nothing changed.`;
    const text = removedText(removed);
    return text ? `Cleaned up ${name}: removed ${text}.` : `Cleaned up ${name}.`;
  }

  // --- Delete -------------------------------------------------------------------

  // Removes what is selected in the open object, as one undo step. A face
  // goes alone and its lines stay. Lines and points go the way the Erase
  // tool erases them.
  function deleteSelection() {
    const objectId = session.openObjectId;
    if (objectId === null) return DELETE_NEEDS_OPEN;
    const tags = session.selection.filter((tag) => tag.objectId === objectId);
    if (!tags.length) return DELETE_NEEDS_SELECTION;
    const idsOf = (kind) => tags.filter((tag) => tag.kind === kind).map((tag) => tag.id);
    const ids = { pointIds: idsOf('point'), edgeIds: idsOf('edge'), faceIds: idsOf('face') };
    const name = nameOf(objectId);
    const deleted = document.edit(DELETE_LABEL, (scene) => {
      erase(scene, { objectId, ...ids });
      return true;
    });
    if (!deleted) return failedEdit();
    return `Deleted ${removedText({ points: ids.pointIds.length, lines: ids.edgeIds.length, faces: ids.faceIds.length })} from ${name}.`;
  }

  // What Clean up would change in the open object, from previewCleanUp in
  // modeling/cleanUpPreview.js, or null when nothing is open. The preview runs
  // again only when the open object, its shape or the distance changes.
  function cleanUpPreview() {
    const objectId = session.openObjectId;
    const shapeId = objectId === null ? null : document.scene.object(objectId).shape;
    if (shapeId === null) return null;
    const made = { objectId, shapeId, version: document.shapeVersion(shapeId), weldDistance: session.settings.cleanUpDistance };
    if (!lastPreview || Object.keys(made).some((key) => made[key] !== lastPreview.made[key])) {
      lastPreview = { made, preview: safePreview(objectId, made.weldDistance) };
    }
    return lastPreview.preview;
  }

  // A clean up that would throw shows nothing and gives the reason, as the
  // button would.
  function safePreview(objectId, weldDistance) {
    try {
      return previewCleanUp(document.scene, { objectId, weldDistance });
    } catch (error) {
      return { objectId, points: [], lines: [], faces: [], joins: [], removed: null, error: error.message };
    }
  }

  // The status line text while the preview shows.
  function cleanUpPreviewText() {
    const preview = cleanUpPreview();
    if (!preview) return CLEAN_UP_NEEDS_OPEN;
    const name = nameOf(preview.objectId);
    if (preview.error) return errorText(`Clean up would fail: ${preview.error}`);
    if (!preview.removed.changed) return `${name} is already clean at this distance.`;
    const text = removedText(preview.removed);
    return text ? `Clean up would remove ${text} from ${name}.` : `Clean up would tidy ${name}.`;
  }

  // --- Make new object ----------------------------------------------------------

  // Moves the loose line, which touched nothing in the open object, into an
  // object of its own, and opens that object so the next lines go with it.
  // The new object starts with no name, since it is not the old object.
  function makeNewObject() {
    const line = session.looseLine;
    if (!line) return NO_LOOSE_LINE;
    const before = session.selection;
    const separated = document.edit(MAKE_NEW_OBJECT_LABEL, (scene) => {
      const split = separate(scene, { objectId: line.objectId, edgeId: line.edgeId });
      for (const newId of split.objectIds.slice(1)) scene.updateObject(newId, { name: '' });
      return split;
    });
    if (!separated) return failedEdit();
    const newObjectId = separated.objectIds[1];
    if (newObjectId === undefined) return NO_LOOSE_LINE;
    session.setSelection(followTags(before, (tag) => (tag.objectId === line.objectId ? (separated.moved.get(tag.id) ?? tag) : tag)));
    session.setOpenObject(newObjectId);
    return `Moved the line into ${nameOf(newObjectId)}.`;
  }

  return { openObject, done, newObject, join, separate: separatePieces, cleanUp, cleanUpPreview, cleanUpPreviewText, deleteSelection, makeNewObject };
}

// "2 points, 3 lines and 1 face", leaving out the kinds with none, or null
// when none of them went.
function removedText({ points, lines, faces }) {
  const parts = [
    [points, 'point'],
    [lines, 'line'],
    [faces, 'face'],
  ]
    .filter(([count]) => count > 0)
    .map(([count, word]) => `${count} ${word}${count === 1 ? '' : 's'}`);
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

// The selection after an edit that gave items new ids. `follow(tag)` gives
// the item's new { objectId, id }, or null for an item the edit removed.
// Two tags that now name one item become one.
function followTags(tags, follow) {
  const followed = new Map();
  for (const tag of tags) {
    const moved = follow(tag);
    if (!moved) continue;
    const next = { objectId: moved.objectId, kind: tag.kind, id: moved.id };
    followed.set(`${next.objectId}/${next.kind}/${next.id}`, next);
  }
  return [...followed.values()];
}
