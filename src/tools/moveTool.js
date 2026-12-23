// The Move tool: press on a point and drag it. The point follows a line drag
// from where it started, so it snaps and locks to an axis as a new line end
// does. The scene changes live, and the whole drag is one undo step. Let go
// on another point of the same object to join the two.
import { joinPoints, movePoints } from '../doc/edits.js';
import { createLineDrag } from './lineDrag.js';
import { dragStatus, joinsOnly, snapMarkers } from './snapFeedback.js';

const MOVE_LABEL = 'Move point';
const STATUS_VERB = 'Moved';

const EMPTY_FEEDBACK = Object.freeze({ lines: [], plane: null, markers: [], highlight: [], status: '', cursor: 'default' });

// context: { document, session, viewport, picking, snapping }.
export function createMoveTool({ document, session, viewport, picking, snapping }) {
  // The point under the pen while no drag runs, as { tag, position }.
  let hover = null;
  // While the pen is down on a point: { tag, lineDrag }. The line drag holds
  // the point's start position, which every move works from.
  let drag = null;
  // The settings of the last event, for the feedback.
  let settings = session.settings;

  function down(event) {
    settings = event.settings;
    if (drag) return;
    const picked = picking.pointNear(event.screen);
    hover = picked;
    if (!picked) return;
    const start = { position: picked.position, point: picked.tag, snap: 'point' };
    const lineDrag = createLineDrag({ viewport, snapping, start, downAt: event.screen, options: { exclude: [picked.tag] } });
    drag = { tag: picked.tag, lineDrag };
    document.begin(MOVE_LABEL);
  }

  function move(event) {
    settings = event.settings;
    if (!drag) {
      hover = picking.pointNear(event.screen);
      return;
    }
    if (drag.lineDrag.move(event)) placePoint(drag);
  }

  // Puts the point where the drag's end is now. The end is worked out from
  // the start position each time, so the point lands exactly there.
  function placePoint({ tag, lineDrag }) {
    document.update((scene) => {
      const position = scene.space(tag.objectId).toObject(lineDrag.end.position);
      movePoints(scene, { objectId: tag.objectId, moves: [{ pointId: tag.id, position }] });
    });
  }

  function up(event) {
    settings = event.settings;
    if (!drag) return;
    const { tag, lineDrag } = drag;
    drag = null;
    hover = null;
    const target = lineDrag.end?.point;
    if (target && target.objectId === tag.objectId && target.id !== tag.id) {
      document.update((scene) => joinPoints(scene, { objectId: tag.objectId, from: tag.id, into: target.id, detail: event.settings.patchDetail }));
    }
    document.commit();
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
    const joins = joinsOnly(document.scene, drag.tag.objectId);
    const lines = end.alignedWith ? [{ points: [end.alignedWith, end.position], style: 'guide' }] : [];
    return {
      lines,
      plane: settings.showDrawingPlane ? lineDrag.plane() : null,
      markers: snapMarkers(end, joins),
      highlight: [],
      status: dragStatus(STATUS_VERB, start, end, settings.lineDirection, joins),
      cursor: 'default',
    };
  }

  return { name: 'move', start: cancel, stop: cancel, down, move, up, cancel, clear: cancel, feedback };
}
