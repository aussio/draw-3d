// The Move tool: press on a point and drag it. The point follows a line drag
// from where it started, so it snaps and locks to an axis as a new line end
// does. The scene changes live, and the whole drag is one undo step. Let go
// on another point of the same object to join the two. The point's object
// opens when the drag is done, by the shared rule in workObject.js.
//
// A drag that starts on a selected point, line or face of the open object
// moves the whole selection in that object: its points, the ends of its
// lines and the corners of its faces. The pen's spot snaps, and every point
// moves by the same offset. Only a grabbed point joins a point it lands on.
import { joinPoints, movePoints } from '../modeling/edits.js';
import { preferredAt } from '../query/snapping.js';
import { createLineDrag } from './lineDrag.js';
import { EMPTY_FEEDBACK, directionText, dragStatus, joinsOnly, snapMarkers } from './snapFeedback.js';
import { workObjectId } from './workObject.js';

const MOVE_LABEL = 'Move point';
const MOVE_SELECTION_LABEL = 'Move selection';
const STATUS_VERB = 'Moved';

// context: { document, session, viewport, picking, snapping }.
export function createMoveTool({ document, session, viewport, picking, snapping }) {
  // The point under the pen while no drag runs, as { tag, position }.
  let hover = null;
  // While the pen is down: { objectId, grabbed, moved, lineDrag }. `grabbed`
  // is the tag of the point under the pen, or null for a grab on a line or a
  // face. `moved` lists { pointId, start } with each start in world space.
  // The line drag holds the pen's start position, which every move works
  // from.
  let drag = null;
  // The settings of the last event, for the feedback.
  let settings = session.settings;

  function down(event) {
    settings = event.settings;
    if (drag) return;
    const picked = pointUnder(event.screen);
    hover = picked;
    if (picked && !isSelectedInOpen(picked.tag)) {
      const start = { position: picked.position, point: picked.tag, snap: 'point' };
      startDrag(event, workObjectId(session, start), picked.tag, [picked.tag.id], start, MOVE_LABEL);
      return;
    }
    const grab = picked ?? picking.edgeNear(event.screen) ?? picking.faceAt(event.screen);
    if (!grab || !isSelectedInOpen(grab.tag)) return;
    const grabbed = grab.tag.kind === 'point' ? grab.tag : null;
    const start = grabbed ? { position: grab.position, point: grabbed, snap: 'point' } : { position: grab.position, point: null, snap: null };
    startDrag(event, grab.tag.objectId, grabbed, selectedPointIds(grab.tag.objectId), start, MOVE_SELECTION_LABEL);
  }

  // The point under the pen, or null. Where points of several objects share
  // one spot, a point of the open object wins, as it does for a drawn line.
  function pointUnder(screen) {
    const picked = picking.pointNear(screen);
    return picked && preferredAt(picking.worldPoints(), picked, session.openObjectId);
  }

  function startDrag(event, objectId, grabbed, pointIds, start, label) {
    const scene = document.scene;
    const shape = scene.shapeOfObject(objectId);
    const space = scene.space(objectId);
    const moved = pointIds.map((pointId) => ({ pointId, start: space.toWorld(shape.pointPosition(pointId)) }));
    const exclude = pointIds.map((pointId) => ({ objectId, kind: 'point', id: pointId }));
    const lineDrag = createLineDrag({ viewport, snapping, start, downAt: event.screen, options: { exclude } });
    drag = { objectId, grabbed, moved, lineDrag };
    document.begin(label);
  }

  function isSelectedInOpen({ objectId, kind, id }) {
    if (objectId !== session.openObjectId) return false;
    return session.selection.some((tag) => tag.objectId === objectId && tag.kind === kind && tag.id === id);
  }

  // The selected points of the object, with the ends of its selected lines
  // and the corners of its selected faces, holes included.
  function selectedPointIds(objectId) {
    const shape = document.scene.shapeOfObject(objectId);
    const pointIds = new Set();
    for (const { kind, id } of session.selection.filter((tag) => tag.objectId === objectId)) {
      if (kind === 'point') pointIds.add(id);
      if (kind === 'edge') {
        const edge = shape.edge(id);
        pointIds.add(edge.a);
        pointIds.add(edge.b);
      }
      if (kind === 'face') shape.face(id).loops.flatMap(shape.loopPoints).forEach((pointId) => pointIds.add(pointId));
    }
    return [...pointIds];
  }

  function move(event) {
    settings = event.settings;
    if (!drag) {
      hover = pointUnder(event.screen);
      return;
    }
    if (drag.lineDrag.move(event)) placePoint(drag);
  }

  // Moves each point by the offset from the drag's start to its end now. The
  // offset is worked out from the start positions each time, so a grabbed
  // point lands exactly on the end.
  function placePoint({ objectId, moved, lineDrag }) {
    const offset = lineDrag.end.position.map((value, axis) => value - lineDrag.start.position[axis]);
    document.update((scene) => {
      const space = scene.space(objectId);
      const moves = moved.map(({ pointId, start }) => ({ pointId, position: space.toObject(start.map((value, axis) => value + offset[axis])) }));
      movePoints(scene, { objectId, moves });
    });
  }

  function up(event) {
    settings = event.settings;
    if (!drag) return;
    const { objectId, grabbed, lineDrag } = drag;
    drag = null;
    hover = null;
    const target = lineDrag.end?.point;
    if (grabbed && target && target.objectId === objectId && target.id !== grabbed.id) {
      document.update((scene) => joinPoints(scene, { objectId, from: grabbed.id, into: target.id, detail: event.settings.patchDetail }));
    }
    document.commit();
    if (lineDrag.end && objectId !== session.openObjectId) session.setOpenObject(objectId);
  }

  // Puts the point back where it started; the document records no step.
  function cancel() {
    if (drag) document.cancel();
    drag = null;
    hover = null;
  }

  // --- feedback ---------------------------------------------------------------

  function feedback() {
    const end = drag?.lineDrag.end;
    if (end) return dragFeedback(drag.lineDrag);
    const shown = drag ? drag.lineDrag.start : hover;
    if (!shown) return EMPTY_FEEDBACK;
    return { ...EMPTY_FEEDBACK, markers: [{ position: shown.position, kind: 'snapped' }] };
  }

  // A moved point joins only points of its own object, so a point of
  // another object gets the grey "point · Table" label.
  function dragFeedback(lineDrag) {
    const { start, end } = lineDrag;
    const joins = joinsOnly(document.scene, drag.objectId);
    const lines = end.alignedWith ? [{ points: [end.alignedWith, end.position], style: 'guide' }] : [];
    return {
      ...EMPTY_FEEDBACK,
      lines,
      plane: settings.showDrawingPlane ? lineDrag.plane() : null,
      markers: snapMarkers(end, joins),
      status: dragStatus(directionText(STATUS_VERB, end, settings.lineDirection), start, end, joins),
    };
  }

  return { name: 'move', start: cancel, stop: cancel, down, move, up, cancel, clear: cancel, feedback };
}
