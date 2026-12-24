// The Select tool. Outside the open object, a tap on a point, line or face
// selects the whole connected piece it belongs to. Inside the open object, a
// tap selects only the point, line or face under the pen. One face selected
// on its own is the chosen face. A double-tap on an object opens it, so new
// lines go into it. A tap on nothing empties the selection and closes the
// open object. Shift-tap adds to the selection, or takes out what is all
// selected already: a single item inside the open object, and a whole piece
// outside it. Join needs that, since it works on parts of two or more
// objects. The selection and the open object live in the session, so they
// are not part of undo.

import { screenDistance } from '../query/viewport.js';

// A second tap on the same object within this many milliseconds, and this
// many screen pixels of the first, is a double-tap.
const DOUBLE_TAP_MILLISECONDS = 400;
const DOUBLE_TAP_PIXELS = 12;

const EMPTY_FEEDBACK = Object.freeze({ lines: [], plane: null, markers: [], highlight: [], status: '', cursor: 'default' });

// context: { document, session, viewport, picking, snapping }. Only the
// document, the session and picking are used; the context is the same for
// every tool.
export function createSelectTool({ document, session, picking }) {
  // The last tap on an object, { objectId, screen, time }, to tell a
  // double-tap.
  let lastTap = null;

  // Picking reads the scene data, not what is on screen, so a line behind a
  // face picks even while Show faces hides that face.
  function down(event) {
    const hit = picking.pick(event.screen);
    if (event.keys.shift) {
      lastTap = null;
      if (hit) toggle(tagsFor(hit.tag));
      return;
    }
    if (!hit) {
      lastTap = null;
      clear();
      if (session.openObjectId !== null) session.setOpenObject(null);
      return;
    }
    const objectId = hit.tag.objectId;
    if (isDoubleTap(objectId, event)) {
      lastTap = null;
      session.setOpenObject(objectId);
      return;
    }
    lastTap = { objectId, screen: event.screen, time: event.time };
    session.setSelection(tagsFor(hit.tag));
  }

  // Inside the open object an item is picked on its own, so a single point
  // or line can be moved or erased, and a face can be the chosen face that
  // Draw and Cut work on. Any other object gives its whole piece.
  function tagsFor(tag) {
    return tag.objectId === session.openObjectId ? [tag] : pieceTags(tag);
  }

  function isDoubleTap(objectId, event) {
    if (!lastTap || lastTap.objectId !== objectId) return false;
    return event.time - lastTap.time <= DOUBLE_TAP_MILLISECONDS && screenDistance(event.screen, lastTap.screen) <= DOUBLE_TAP_PIXELS;
  }

  // Shift-tap. When every tag is selected already, they all come out of the
  // selection. Otherwise the missing tags join it. A chosen face stops being
  // chosen once the selection holds anything else.
  function toggle(tags) {
    const selected = new Set(session.selection.map(tagKey));
    const allSelected = tags.every((tag) => selected.has(tagKey(tag)));
    if (allSelected) {
      const removed = new Set(tags.map(tagKey));
      session.setSelection(session.selection.filter((tag) => !removed.has(tagKey(tag))));
      return;
    }
    session.setSelection([...session.selection, ...tags.filter((tag) => !selected.has(tagKey(tag)))]);
  }

  // The tags of every point, line and face that the picked item is joined
  // to. Faces join a hole to its outline, so a tunnel comes with the box.
  function pieceTags({ objectId, kind, id }) {
    const pieces = document.scene.shapeOfObject(objectId).connectedPieces();
    const piece = pieces.find((candidate) => idsOfKind(candidate, kind).includes(id));
    return [
      ...piece.pointIds.map((pointId) => ({ objectId, kind: 'point', id: pointId })),
      ...piece.edgeIds.map((edgeId) => ({ objectId, kind: 'edge', id: edgeId })),
      ...piece.faceIds.map((faceId) => ({ objectId, kind: 'face', id: faceId })),
    ];
  }

  // Escape with no drag running, and a tap on nothing. An empty selection
  // stays as it is, so the view does not draw again for nothing.
  function clear() {
    if (session.selection.length) session.setSelection([]);
  }

  // A tap selects at once, so there is no drag to drop. A tool switch or
  // Escape between two taps keeps them from counting as a double-tap.
  function cancel() {
    lastTap = null;
  }

  return { name: 'select', down, move: () => {}, up: () => {}, cancel, clear, feedback: () => EMPTY_FEEDBACK };
}

function tagKey({ objectId, kind, id }) {
  return `${objectId}/${kind}/${id}`;
}

function idsOfKind(piece, kind) {
  if (kind === 'point') return piece.pointIds;
  if (kind === 'edge') return piece.edgeIds;
  return piece.faceIds;
}
