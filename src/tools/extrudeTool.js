// The Extrude tool: press on a flat or slightly bent face and drag it
// straight out into a new section. The scene changes live, and the whole drag is
// one undo step. When the pen lifts, the object opens with the end face selected, so the next
// drag or a move can go on from it. A tap on such a face selects it too. The
// handles in faceHandles.js resize and tilt the selected face, and a press on
// one of them wins over the face behind it.
//
// A face of a closed solid can go in only where that makes a dent, such as a
// circle drawn on a box side. It stops before it meets another face. Any other
// face goes either way with no limit, because its front does not say which way
// is outside. Only a face that lies on a side of a solid never goes into it.
import { Vector3 } from 'three';
import { distance, heightAbove, mix } from '../core/planar.js';
import { errorText } from '../core/statusText.js';
import { POINT_JOIN_DISTANCE } from '../core/tolerances.js';
import { edgeIdsOf } from '../doc/shape.js';
import { offsetPoints } from '../modeling/edits.js';
import { extrudeFace } from '../modeling/extrude.js';
import { isOnClosedSolid } from '../modeling/faceFinding.js';
import { faceBend } from '../modeling/facePlane.js';
import { goesIntoSolidBelow, linesWithWall, pointsInWorld, roomBehindFace, worldFacePlane } from '../modeling/measure.js';
import { screenDistance } from '../query/viewport.js';
import { createFaceHandles } from './faceHandles.js';
import { START_MOVE_PIXELS } from './lineDrag.js';
import { EMPTY_FEEDBACK, alignmentLines, dragStatus, joinsOnly, snapMarkers } from './snapFeedback.js';

const EXTRUDE_LABEL = 'Extrude';
const STATUS_LEAD = 'Extruded';
// When the view looks along the pull to within this angle, a small pen move
// is a very long pull, so the drag waits until the user turns the view.
const VIEW_ANGLE_MINIMUM_DEGREES = 10;
const VIEW_COSINE_MAXIMUM = Math.cos((VIEW_ANGLE_MINIMUM_DEGREES * Math.PI) / 180);
const TURN_VIEW_HINT = errorText('Turn the view, so you can see which way the face goes');
const WALLS_HINT = errorText('This face already has walls on that side. Use Move instead');
const EDGE_HINT = errorText('This face reaches the edge of its side, so it cannot go in. Use Move for a whole side');
const LOOSE_HINT = errorText('This shape is not part of the side it lies on, so it cannot go in. Erase it, then draw it inside a flat side');
const NO_ROOM_HINT = errorText('There is no room behind this face');
// The snap kind of an end that stopped at the limit.
const LIMIT_SNAP = 'limit';

// context: { document, session, viewport, picking, snapping }.
export function createExtrudeTool({ document, session, viewport, picking, snapping }) {
  const handles = createFaceHandles({ document, session, viewport });
  // While the pen is down on a face:
  //   objectId, faceId  the face under the pen
  //   start, direction  where the pen went down and the way the face looks,
  //                     in world space
  //   reach             how far the face can go to each side, 1 or -1, from
  //                     reachToward. A side comes in when the pen first goes
  //                     there, because the room behind a face takes a while.
  //   end               the snapped spot, or null while the face is at its start
  //   refusal           the status text that says why the face does not follow
  //                     the pen, or null
  //   pulled            null while the face is at its start, or
  //                     { side, end, points }: the side it went to, 1 or -1,
  //                     and the first end there with the face's points then.
  //                     The document has an open action only while this is set.
  let drag = null;

  function down(event) {
    if (drag || handles.down(event)) return;
    const picked = picking.faceAt(event.screen);
    if (!picked) return;
    const { objectId, id: faceId } = picked.tag;
    const plane = worldFacePlane(document.scene, objectId, faceId);
    if (!plane) return;
    drag = { objectId, faceId, start: picked.position, direction: plane.normal, reach: {}, end: null, refusal: null, pulled: null };
  }

  function move(event) {
    handles.move(event);
    if (!drag) return;
    const atStart = isAtStart(event.screen);
    const found = atStart || looksAlongPull() ? null : snapToPull(event);
    drag.refusal = atStart || found ? null : TURN_VIEW_HINT;
    if (drag.refusal) return;
    const side = found ? sideOf(found.position) : 0;
    if (drag.pulled && drag.pulled.side !== side) putBack();
    drag.end = null;
    if (!side) return;
    // The shape is as it was at the press here, unless this side is known.
    drag.reach[side] ??= reachToward(document.scene.shapeOfObject(drag.objectId), drag.faceId, side);
    const { room, refusal } = drag.reach[side];
    if (refusal) {
      drag.refusal = refusal;
      return;
    }
    drag.end = withinRoom(found, room);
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

  // The end, or the spot at the limit when the end is past it. `room` is in
  // object space.
  function withinRoom(end, room) {
    const length = lengthTo(end.position);
    return length <= room ? end : { position: mix(drag.start, end.position, room / length), snap: LIMIT_SNAP };
  }

  // How far a spot is from where the pen went down, in object space.
  function lengthTo(position) {
    const space = document.scene.space(drag.objectId);
    return distance(space.toObject(drag.start), space.toObject(position));
  }

  // --- the edit ---------------------------------------------------------------

  // Makes the new section. A face that the edit refuses ends the drag, and
  // the document shows why.
  function pullOut(side) {
    const { objectId, faceId, end } = drag;
    const length = lengthTo(end.position);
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

  function up(event) {
    handles.up();
    if (!drag) return;
    const { objectId, faceId, pulled } = drag;
    const tapped = !pulled && isAtStart(event.screen) && faceBend(document.scene.shapeOfObject(objectId), faceId)?.slight;
    drag = null;
    if (!tapped && !(pulled && document.commit())) return;
    if (objectId !== session.openObjectId) session.setOpenObject(objectId);
    session.setSelection([{ objectId, kind: 'face', id: faceId }]);
  }

  function cancel() {
    handles.cancel();
    if (drag?.pulled) document.cancel();
    drag = null;
  }

  // --- feedback ---------------------------------------------------------------

  function feedback() {
    if (!drag) return handles.feedback();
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

// How far a face can go to one side, 1 for the way it looks and -1 for back:
// { room } in object space, or { refusal } with the status text when it cannot
// go that way. A face with walls all round in front, such as the bottom of a
// dent, does not come back out. That holds for a pit with sloping walls too,
// where the new walls would not lie on the old ones.
// A round face gets no limit here, because the edit refuses it and says why.
function reachToward(shape, faceId, side) {
  const free = { room: Infinity };
  if (!faceBend(shape, faceId)?.slight) return free;
  if (!isOnClosedSolid(shape, faceId)) return goesIntoSolidBelow(shape, faceId, side) ? { refusal: LOOSE_HINT } : free;
  const walls = linesWithWall(shape, faceId, side).length;
  if (side > 0) return walls === edgeIdsOf(shape.face(faceId)).length ? { refusal: WALLS_HINT } : free;
  if (walls) return { refusal: EDGE_HINT };
  const room = roomBehindFace(shape, faceId);
  return room > POINT_JOIN_DISTANCE ? { room } : { refusal: NO_ROOM_HINT };
}
