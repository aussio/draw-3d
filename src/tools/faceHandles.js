// The two handles of the chosen face: "size" just past its rim, and "tilt" on a
// short stick out of its middle. A drag on one changes the scene live from the
// face as it was at the press, and is one undo step. A drag back to the start
// leaves no trace. Only a flat face has handles.
import { MathUtils, Vector3 } from 'three';
import { SAME_DIRECTION_COSINE } from '../core/tolerances.js';
import { planeFrame } from '../core/planar.js';
import { pointIdsOf } from '../doc/shape.js';
import { turnAndScalePoints } from '../modeling/edits.js';
import { faceBend } from '../modeling/facePlane.js';
import { faceMiddle, faceRim, pointsWithCurves, shortestLine, worldFacePlane } from '../modeling/measure.js';
import { screenDistance } from '../query/viewport.js';
import { AXES, START_MOVE_PIXELS } from './lineDrag.js';
import { EMPTY_FEEDBACK, resizeStatus, tiltStatus } from './snapFeedback.js';

const LABELS = Object.freeze({ size: 'size', tilt: 'tilt' });
const UNDO_LABELS = Object.freeze({ size: 'Resize', tilt: 'Tilt' });

// In screen pixels: how near a press must be to take a handle, how far the size
// handle sits past the rim, and how long the stick and the lean line are.
const HANDLE_RADIUS = 18;
const SIZE_GAP = 28;
const STICK_LENGTH = 60;
const LEAN_LENGTH = 80;

// A drag as long as the face's rim is from its middle doubles the size. On a
// small face that length is never less than this, so a drag stays easy to
// control.
const RIM_PIXELS_MINIMUM = 40;
const SCALE_STEP = 0.1;
const SMALLEST_SCALE = 0.1;
// No line of the face gets shorter than this many meters, because the faces
// beside it would then break.
const SHORTEST_LINE = 0.001;

const DEGREES_PER_PIXEL = 0.5;
const TILT_STEP_DEGREES = 15;

// needs: { document, session, viewport }.
export function createFaceHandles({ document, session, viewport }) {
  // While the pen is down on a handle:
  //   kind                   'size' or 'tilt'
  //   objectId, faceId       the face
  //   downAt                 where the pen went down on screen
  //   outward                the way from the middle to the size handle
  //   start, center          the face's points, curves and middle at the press,
  //                          in object space
  //   changeFor              gives the change for a pen travel, or null for
  //                          none: { edit, status, lines }
  //   change                 the change now, or null. The document has an open
  //                          action only while this is set.
  let drag = null;

  // Returns whether a handle has the pen.
  function down(event) {
    if (drag) return true;
    const spots = spotsNow();
    if (!spots) return false;
    const [nearest] = Object.keys(LABELS)
      .map((kind) => ({ kind, away: distanceOnScreen(event.screen, spots[kind]) }))
      .filter(({ away }) => away <= HANDLE_RADIUS)
      .sort((first, second) => first.away - second.away);
    if (!nearest) return false;
    const { objectId, faceId } = session.chosenFace;
    const shape = document.scene.shapeOfObject(objectId);
    drag = {
      kind: nearest.kind,
      objectId,
      faceId,
      downAt: event.screen,
      outward: spots.outward,
      start: pointsWithCurves(shape, pointIdsOf(shape, shape.face(faceId))),
      center: faceMiddle(shape, faceId),
      changeFor: nearest.kind === 'size' ? sizeChanges(spots, shape, faceId) : tiltChanges(spots, objectId),
      change: null,
    };
    return true;
  }

  function move(event) {
    if (!drag) return;
    const travel = event.screen.map((value, axis) => value - drag.downAt[axis]);
    const stepped = event.settings.snapToGrid && !event.keys.shift;
    const change = Math.hypot(...travel) < START_MOVE_PIXELS ? null : drag.changeFor(travel, stepped);
    if (change && !drag.change) document.begin(UNDO_LABELS[drag.kind]);
    if (!change && drag.change) document.cancel();
    drag.change = change;
    if (!change) return;
    const { objectId, start, center } = drag;
    document.update((scene) => turnAndScalePoints(scene, { objectId, start, center, ...change.edit }));
  }

  function up() {
    if (drag?.change) document.commit();
    drag = null;
  }

  function cancel() {
    if (drag?.change) document.cancel();
    drag = null;
  }

  // --- where the handles are --------------------------------------------------

  // The face's middle, the way it looks and its handles, in world space, or
  // null when there is nothing to show. A size drag keeps the way from the
  // middle to its handle.
  function spotsNow() {
    const chosen = session.chosenFace;
    if (!chosen) return null;
    const { objectId, faceId } = chosen;
    const shape = document.scene.shapeOfObject(objectId);
    if (!faceBend(shape, faceId)?.slight) return null;
    const space = document.scene.space(objectId);
    const middle = space.toWorld(faceMiddle(shape, faceId));
    if (!viewport.toScreen(middle)) return null;
    const { normal } = worldFacePlane(document.scene, objectId, faceId);
    const outward = drag?.outward ?? besideTheView(normal, middle);
    const rim = space.toWorld(faceRim(shape, faceId, space.directionToObject(outward)));
    return { middle, normal, outward, rim, size: pixelsFrom(rim, outward, SIZE_GAP), tilt: pixelsFrom(middle, normal, STICK_LENGTH) };
  }

  // The direction on the face that the view shows at its full length.
  function besideTheView(normal, middle) {
    const view = new Vector3(...viewport.viewDirectionAt(middle));
    const facing = new Vector3(...normal);
    if (Math.abs(view.dot(facing)) > SAME_DIRECTION_COSINE) return planeFrame(normal).u;
    return view.cross(facing).normalize().toArray();
  }

  // The spot this many screen pixels from another one, for a direction that
  // the view shows at its full length.
  function pixelsFrom(position, direction, pixels) {
    return new Vector3(...position).addScaledVector(new Vector3(...direction), pixels * viewport.pixelSizeAt(position)).toArray();
  }

  function distanceOnScreen(screen, position) {
    const onScreen = viewport.toScreen(position);
    return onScreen ? screenDistance(screen, onScreen) : Infinity;
  }

  // --- what a drag means ------------------------------------------------------

  function sizeChanges({ middle, rim, size }, shape, faceId) {
    const [from, to] = [middle, size].map(viewport.toScreen);
    const length = screenDistance(from, to);
    const rimPixels = Math.max(RIM_PIXELS_MINIMUM, distanceOnScreen(from, rim));
    const smallest = Math.min(1, Math.max(SMALLEST_SCALE, SHORTEST_LINE / shortestLine(shape, faceId)));
    return (travel, stepped) => {
      const along = dot(travel, [to[0] - from[0], to[1] - from[1]]) / length;
      const wanted = 1 + along / rimPixels;
      const scale = stepped ? Math.max(Math.round(wanted / SCALE_STEP), Math.ceil(smallest / SCALE_STEP)) * SCALE_STEP : Math.max(wanted, smallest);
      if (scale === 1) return null;
      return { edit: { scale }, status: resizeStatus(scale, stepped ? SCALE_STEP : null), lines: [] };
    };
  }

  // The face can lean along X, Y or Z, each laid flat on it. A drag picks the
  // one that follows it best on screen. Short ones count as short, so a lean
  // toward the viewer, or one that the face almost looks along, loses.
  function tiltChanges({ middle, normal }, objectId) {
    const facing = new Vector3(...normal);
    const space = document.scene.space(objectId);
    const from = viewport.toScreen(middle);
    const leans = Object.entries(AXES).flatMap(([axis, direction]) => {
      const flat = new Vector3(...direction).projectOnPlane(facing);
      if (Math.abs(facing.dot(new Vector3(...direction))) > SAME_DIRECTION_COSINE) return [];
      const to = viewport.toScreen(pixelsFrom(middle, flat.toArray(), STICK_LENGTH));
      return to ? [{ axis, flat: flat.normalize(), onScreen: [to[0] - from[0], to[1] - from[1]] }] : [];
    });
    return (travel, stepped) => {
      const fit = ({ onScreen }) => Math.abs(dot(travel, onScreen));
      const { axis, flat, onScreen } = leans.reduce((best, lean) => (fit(lean) > fit(best) ? lean : best));
      const wanted = (DEGREES_PER_PIXEL * dot(travel, onScreen)) / (Math.hypot(...onScreen) || 1);
      const degrees = stepped ? Math.round(wanted / TILT_STEP_DEGREES) * TILT_STEP_DEGREES : wanted;
      if (!degrees) return null;
      const side = Math.sign(degrees);
      return {
        edit: { axis: space.directionToObject(facing.clone().cross(flat).toArray()), angle: MathUtils.degToRad(degrees) },
        status: tiltStatus(Math.abs(degrees), axis, stepped ? TILT_STEP_DEGREES : null),
        lines: [{ points: [middle, pixelsFrom(middle, flat.clone().multiplyScalar(side).toArray(), LEAN_LENGTH)], style: axis }],
      };
    };
  }

  // --- feedback ---------------------------------------------------------------

  // A drag shows only its own handle.
  function feedback() {
    const spots = spotsNow();
    if (!spots) return EMPTY_FEEDBACK;
    const kinds = drag ? [drag.kind] : Object.keys(LABELS);
    const stick = kinds.includes('tilt') ? [{ points: [spots.middle, spots.tilt], style: 'point' }] : [];
    return {
      ...EMPTY_FEEDBACK,
      lines: [...stick, ...(drag?.change?.lines ?? [])],
      markers: kinds.map((kind) => ({ position: spots[kind], kind: 'handle', label: LABELS[kind] })),
      status: drag?.change?.status ?? '',
    };
  }

  return { down, move, up, cancel, feedback };
}

function dot(first, second) {
  return first[0] * second[0] + first[1] * second[1];
}
