// The Extrude tool: press on a flat face and drag it straight out into a new
// section. The scene changes live, and the whole drag is one undo step. When
// the pen lifts, the object opens with the end face selected, so the next
// drag or a move can go on from it.
//
// A face of a closed solid only goes outward. Any other face goes either way,
// because its front does not say which way is outside.
import { Vector3 } from 'three';
import { distance, heightAbove } from '../core/planar.js';
import { errorText } from '../core/statusText.js';
import { POINT_JOIN_DISTANCE } from '../core/tolerances.js';
import { offsetPoints } from '../modeling/edits.js';
import { extrudeFace } from '../modeling/extrude.js';
import { isOnClosedSolid } from '../modeling/faceFinding.js';
import { pointsInWorld, worldFacePlane } from '../modeling/measure.js';
import { screenDistance } from '../query/viewport.js';
import { START_MOVE_PIXELS } from './lineDrag.js';
import { EMPTY_FEEDBACK, alignmentLines, dragStatus, joinsOnly, snapMarkers } from './snapFeedback.js';

const EXTRUDE_LABEL = 'Extrude';
const STATUS_LEAD = 'Extruded';
// When the view looks along the pull to within this angle, a small pen move
// is a very long pull, so the drag waits until the user turns the view.
const VIEW_ANGLE_MINIMUM_DEGREES = 10;
const VIEW_COSINE_MAXIMUM = Math.cos((VIEW_ANGLE_MINIMUM_DEGREES * Math.PI) / 180);
const TURN_VIEW_HINT = errorText('Turn the view, so you can see which way the face goes');
const OUTWARD_ONLY_HINT = errorText('A face of a solid can only be pulled outward');

// context: { document, session, viewport, picking, snapping }.
export function createExtrudeTool({ document, session, viewport, picking, snapping }) {
  // While the pen is down:
  //   objectId, faceId  the face under the pen
  //   start, direction  where the pen went down and the way the face looks,
  //                     in world space
  //   bothWays          whether the face can also go backward
  //   end               the snapped spot, or null while the face is at its start
  //   refusal           the status text that says why the face does not follow
  //                     the pen, or null
  //   pulled            null while the face is at its start, or
  //                     { side, end, points }: the side it went to, 1 or -1,
  //                     and the first end there with the face's points then.
  //                     The document has an open action only while this is set.
  let drag = null;

  function down(event) {
    if (drag) return;
    const picked = picking.faceAt(event.screen);
    if (!picked) return;
    const { objectId, id: faceId } = picked.tag;
    const plane = worldFacePlane(document.scene, objectId, faceId);
    if (!plane) return;
    const bothWays = !isOnClosedSolid(document.scene.shapeOfObject(objectId), faceId);
    drag = { objectId, faceId, start: picked.position, direction: plane.normal, bothWays, end: null, refusal: null, pulled: null };
  }

  function move(event) {
    if (!drag) return;
    const atStart = isAtStart(event.screen);
    const found = atStart || looksAlongPull() ? null : snapToPull(event);
    drag.refusal = atStart || found ? null : TURN_VIEW_HINT;
    if (drag.refusal) return;
    let side = found ? sideOf(found.position) : 0;
    if (side < 0 && !drag.bothWays) {
      drag.refusal = OUTWARD_ONLY_HINT;
      side = 0;
    }
    drag.end = side ? found : null;
    if (drag.pulled && drag.pulled.side !== side) putBack();
    if (!side) return;
    if (drag.pulled) slideEnd();
    else pullOut(side);
  }

  // A pen this close to where it went down is a tap, or a drag that came back.
  function isAtStart(screen) {
    const startScreen = viewport.toScreen(drag.start);
    return startScreen !== null && screenDistance(screen, startScreen) < START_MOVE_PIXELS;
  }

  function looksAlongPull() {
    const view = new Vector3(...viewport.viewDirectionAt(drag.start));
    return Math.abs(view.dot(new Vector3(...drag.direction))) > VIEW_COSINE_MAXIMUM;
  }

  function snapToPull(event) {
    return snapping.snap(event.screen, {
      settings: event.settings,
      guide: { origin: drag.start, direction: drag.direction },
      noSnap: event.keys.shift,
      from: drag.start,
      exclude: (drag.pulled?.points ?? []).map(({ pointId }) => ({ objectId: drag.objectId, kind: 'point', id: pointId })),
      stayOnGuide: true,
    });
  }

  // 1 for a spot in front of the face, -1 for one behind it and 0 for one on
  // it.
  function sideOf(position) {
    const height = heightAbove(position, { origin: drag.start, normal: drag.direction });
    return Math.abs(height) < POINT_JOIN_DISTANCE ? 0 : Math.sign(height);
  }

  // --- the edit ---------------------------------------------------------------

  // Makes the new section. A face that the edit refuses ends the drag, and
  // the document shows why.
  function pullOut(side) {
    const { objectId, faceId, start, end } = drag;
    const space = document.scene.space(objectId);
    const length = distance(space.toObject(start), space.toObject(end.position));
    document.begin(EXTRUDE_LABEL);
    const made = document.update((scene) => extrudeFace(scene, { objectId, faceId, distance: side * length }));
    if (made) drag.pulled = { side, end: end.position, points: pointsInWorld(document.scene, objectId, made.pointIds) };
    else {
      document.cancel();
      drag = null;
    }
  }

  function slideEnd() {
    const { objectId, end, pulled } = drag;
    const offset = end.position.map((value, axis) => value - pulled.end[axis]);
    document.update((scene) => offsetPoints(scene, { objectId, points: pulled.points, offset }));
  }

  function putBack() {
    document.cancel();
    drag.pulled = null;
  }

  function up() {
    if (!drag) return;
    const { objectId, faceId, pulled } = drag;
    drag = null;
    if (!pulled || !document.commit()) return;
    if (objectId !== session.openObjectId) session.setOpenObject(objectId);
    session.setSelection([{ objectId, kind: 'face', id: faceId }]);
  }

  function cancel() {
    if (drag?.pulled) document.cancel();
    drag = null;
  }

  // --- feedback ---------------------------------------------------------------

  function feedback() {
    if (!drag) return EMPTY_FEEDBACK;
    const { start, end, refusal } = drag;
    if (refusal) return { ...EMPTY_FEEDBACK, status: refusal };
    if (!end) return { ...EMPTY_FEEDBACK, markers: [{ position: start, kind: 'snapped' }] };
    // The end joins no point. It only lines up with them.
    const joins = joinsOnly(document.scene, null);
    return {
      ...EMPTY_FEEDBACK,
      lines: alignmentLines(end),
      markers: snapMarkers(end, joins),
      status: dragStatus(STATUS_LEAD, { position: start }, end, joins),
    };
  }

  return { name: 'extrude', start: cancel, stop: cancel, down, move, up, cancel, clear: cancel, feedback };
}
