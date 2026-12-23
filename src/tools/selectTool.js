// The Select tool: tap a point, line or face to select the whole connected
// shape it belongs to. A tap on nothing empties the selection. The selection
// lives in the session as tags, so it is not part of undo.

const EMPTY_FEEDBACK = Object.freeze({ lines: [], plane: null, markers: [], highlight: [], status: '', cursor: 'default' });

// context: { document, session, viewport, picking, snapping }. Only the
// document, the session and picking are used; the context is the same for
// every tool.
export function createSelectTool({ document, session, picking }) {
  // Picking reads the scene data, not what is on screen, so a line behind a
  // face picks even while Show faces hides that face.
  function down(event) {
    const hit = picking.pick(event.screen);
    if (hit) session.setSelection(pieceTags(hit.tag));
    else clear();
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

  // A tap selects at once, so there is no drag to drop.
  function cancel() {}

  return { name: 'select', down, move: () => {}, up: () => {}, cancel, clear, feedback: () => EMPTY_FEEDBACK };
}

function idsOfKind(piece, kind) {
  if (kind === 'point') return piece.pointIds;
  if (kind === 'edge') return piece.edgeIds;
  return piece.faceIds;
}
