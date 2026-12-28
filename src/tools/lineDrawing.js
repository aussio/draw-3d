// How a line is drawn, the same for every tool that draws lines: where it
// starts, what it snaps to, the plane it lies on, how it closes, the curve
// it gets, and everything it shows until the pen lifts. A tool adds only its
// own rules. Draw makes a line of the scene, and Cut makes a cut line.
//
// The start is on the chosen face, or else on the face under the pen, or
// else where the tool's rule for empty space puts it. A hand-drawn line gets
// its plane when the pen goes down: the face the start is on, or else the
// plane square to the camera's view through the start. It lands on that plane
// whether it ends open or closed. A hand-drawn line that ends on its own
// start closes, such as a circle.
import { Vector3 } from 'three';
import { STRAIGHT_CURVE, curvePoints, segmentsForNewLine } from '../core/curves.js';
import { distance } from '../core/planar.js';
import { errorText } from '../core/statusText.js';
import { pathFromWorldPoints } from '../core/strokeFit.js';
import { ON_SURFACE_TOLERANCE } from '../core/tolerances.js';
import { worldFacePlane } from '../modeling/measure.js';
import { isOnPlane } from '../query/snapping.js';
import { createLineDrag } from './lineDrag.js';
import { EMPTY_FEEDBACK, dragStatus, snapMarkers } from './snapFeedback.js';

// A view direction whose sine to an axis is below this counts as that axis.
// The Top view looks a hair off straight down, so its curves still lie
// exactly on the floor.
const VIEW_AXIS_SINE = 0.001;
const AXIS_DIRECTIONS = Object.freeze([Object.freeze([1, 0, 0]), Object.freeze([0, 1, 0]), Object.freeze([0, 0, 1])]);

const CHOSEN_FACE_STATUS = 'On the chosen face';
const CLOSED_REFUSED_STATUS = errorText('That loop is too small or too thin to close. Draw it bigger.');

// The first argument is the context that every tool gets. `rules` holds what
// one tool does its own way:
//   startInEmptySpace(snapAt, viewPlane)
//             the start when no face is chosen or under the pen, or null when
//             no line can start there. `snapAt(plane)` gives the snap result
//             on a plane, and `viewPlane` is square to the camera's view
//             through the camera's target.
//   snapOptions(start)
//             which points the line joins, as options for snapping.snap.
//             `start` is null before the pen goes down.
//   joins(start, end)
//             the `joins` for the snap labels (see snapFeedback.js), or null
//             when every point joins. `end` is null before there is one.
//   look(end, settings)
//             { style, lead }: the live line's style, and the start of its
//             status text.
//   finish(line, settings)
//             makes something of the finished line, and returns whether it
//             did. `line` is { start, end, fit }. `fit(a, b, space)` gives
//             { curve, segments } for the ends a and b, in an object's space,
//             or in world space without `space`.
// Each start and end is a snap result, plus `faceTag`, the tag of the face it
// is on or null. A start also has `face`, the plane of that face, and
// `chosen`, which tells whether it is the chosen face.
export function createLineDrawing({ document, session, viewport, picking, snapping }, rules) {
  // The start under the pen while no drag runs, for the start marker.
  let hover = null;
  // The line drag while the pen is down on a good start.
  let drag = null;
  // The face that the drag's end lies on, as a tag, or null.
  let endFaceTag = null;
  // The settings of the last event, for the feedback.
  let settings = session.settings;
  // Whether the last loop was too small to close, shown until the pen goes
  // down again.
  let refused = false;

  function down(event) {
    settings = event.settings;
    if (drag) return;
    refused = false;
    const start = startAt(event);
    hover = start;
    if (!start) return;
    endFaceTag = null;
    drag = createLineDrag({
      viewport,
      snapping: { snap: snapPen },
      start,
      downAt: event.screen,
      options: rules.snapOptions(start),
      facePlane: start.chosen ? start.face : null,
      curvePlane: settings.handWobble !== 0 ? curvePlaneFor(start) : null,
      canClose: true,
    });
  }

  function move(event) {
    settings = event.settings;
    if (!drag) {
      if (!event.pressed) hover = startAt(event);
      return;
    }
    if (drag.move(event)) endFaceTag = faceTouching(drag.end.position);
  }

  // Returns whether the drag had become a line, so a tool can tell it from
  // a tap.
  function up(event) {
    settings = event.settings;
    const finished = drag;
    const end = dragEnd();
    drag = null;
    hover = null;
    if (!end) return false;
    const fit = (a, b, space = null) => fitLine(finished, event.settings, a, b, space);
    const made = rules.finish({ start: finished.start, end, fit }, event.settings);
    refused = !made && end.closed;
    return true;
  }

  function cancel() {
    drag = null;
    hover = null;
    refused = false;
  }

  // --- the start and the snapping ---------------------------------------------

  // The snapped start under the pen, or null. Only the chosen face keeps
  // points and lines off its plane from pulling.
  function startAt(event) {
    const chosen = chosenFacePlane(document.scene, session);
    const faceTag = chosen ? null : (picking.faceAt(event.screen)?.tag ?? null);
    const face = chosen ?? (faceTag && worldFacePlane(document.scene, faceTag.objectId, faceTag.id));
    const snapAt = (guide) => snapPen(event.screen, { ...rules.snapOptions(null), settings: event.settings, guide, noSnap: event.keys.shift, onPlane: chosen });
    const found = face ? snapAt(face) : rules.startInEmptySpace(snapAt, { origin: session.camera.target, normal: facingNormal() });
    return found && { ...found, face, faceTag, chosen: Boolean(chosen) };
  }

  // Lines pull like points do, with two limits. A line hidden behind a face
  // does not pull. A more exact spot that lies on the line, such as a grid
  // spot, wins over the spot nearest the pen.
  function snapPen(screen, options) {
    const found = snapping.snap(screen, { ...options, lines: true });
    if (found?.snap !== 'line') return found;
    const withoutLines = snapping.snap(screen, { ...options, lines: false });
    if (!options.onPlane && options.settings.showFaces && isBehindFace(found.position)) return withoutLines;
    if (!withoutLines?.snap) return found;
    const { position, ...edge } = picking.closestOnEdge(found.edge.tag, withoutLines.position);
    return distance(position, withoutLines.position) < ON_SURFACE_TOLERANCE ? { ...withoutLines, edge } : found;
  }

  function isBehindFace(position) {
    const screen = viewport.toScreen(position);
    const face = screen && picking.faceAt(screen);
    return Boolean(face) && face.depth < distance(viewport.rayAt(screen).origin, position) - ON_SURFACE_TOLERANCE;
  }

  // The tag of the face that a position lies on, as the camera sees it. A
  // face that is only behind the position on screen does not count.
  function faceTouching(position) {
    const screen = viewport.toScreen(position);
    const face = screen && picking.faceAt(screen);
    return face && distance(face.position, position) < ON_SURFACE_TOLERANCE ? face.tag : null;
  }

  // --- the plane and the curve ------------------------------------------------

  // The normal of the plane square to the camera's view, toward the camera.
  // A view that runs along an axis gives that axis exactly.
  function facingNormal() {
    const toCamera = new Vector3(...viewport.lookDirection()).negate();
    const axis = AXIS_DIRECTIONS.find((direction) => new Vector3(...direction).cross(toCamera).length() < VIEW_AXIS_SINE);
    if (!axis) return toCamera.toArray();
    return axis.map((value) => value * Math.sign(toCamera.dot(new Vector3(...axis))));
  }

  function curvePlaneFor({ position, face }) {
    if (face && isOnPlane(position, face)) return { origin: face.origin, normal: face.normal };
    return { origin: position, normal: facingNormal() };
  }

  // The curve from a to b and its number of pieces. A closed line's two ends
  // are the start, so they are one spot bit for bit.
  function fitLine(drawn, lineSettings, a, b, space) {
    const curve = fitCurve(drawn, lineSettings, a, drawn.end.closed ? a : b, space);
    return { curve, segments: segmentsForNewLine(curve, lineSettings.strokeSegments) };
  }

  // The path from the pen, or a straight line. The wobble lies on the plane
  // picked at pen-down, or as near it as the two ends allow.
  function fitCurve(drawn, lineSettings, a, b, space) {
    const planeNormal = drawn.curvePlane?.normal ?? drawn.facePlane?.normal ?? null;
    const path = drawn.strokePath(lineSettings.handWobble, planeNormal);
    if (!path) return STRAIGHT_CURVE;
    return pathFromWorldPoints(space ? path.points.map(space.toObject) : path.points, a, b, {
      normal: space ? space.directionToObject(path.normal) : path.normal,
      tolerance: lineSettings.strokeTolerance,
      maximumPoints: lineSettings.maximumStrokePoints,
    });
  }

  // --- feedback ---------------------------------------------------------------

  // The drag's end with the face it lies on, or null before it has one.
  function dragEnd() {
    return drag?.end ? { ...drag.end, faceTag: endFaceTag } : null;
  }

  // `problem` is the tool's own error text to show while no line is drawn, or
  // null. Before the line has an end, a hand-drawn line already shows its
  // plane and its ink.
  function feedback(problem = null) {
    const end = dragEnd();
    if (end) return dragFeedback(end);
    const shown = drag ? drag.start : hover;
    return {
      ...EMPTY_FEEDBACK,
      lines: drag ? [inkLine()] : [],
      plane: shownPlane(),
      markers: shown ? snapMarkers(shown, rules.joins(shown, null)) : [],
      status: idleStatus(problem),
      cursor: 'crosshair',
    };
  }

  function idleStatus(problem) {
    if (refused) return CLOSED_REFUSED_STATUS;
    return problem ?? (session.chosenFace ? CHOSEN_FACE_STATUS : '');
  }

  function dragFeedback(end) {
    const { style, lead } = rules.look(end, settings);
    const joins = rules.joins(drag.start, end);
    const guide = end.alignedWith ? [{ points: [end.alignedWith, end.position], style: 'guide' }] : [];
    return {
      ...EMPTY_FEEDBACK,
      lines: [{ points: previewPoints(), style }, inkLine(), ...guide],
      plane: shownPlane(),
      markers: snapMarkers(end, joins),
      status: dragStatus(lead, drag.start, end, joins),
      cursor: 'crosshair',
    };
  }

  function inkLine() {
    return { points: drag.inkPath(), style: 'ink' };
  }

  function shownPlane() {
    return drag && settings.showDrawingPlane ? drag.plane() : null;
  }

  // The live line, sampled the same way the finished line will be.
  function previewPoints() {
    const a = drag.start.position;
    const b = drag.end.closed ? a : drag.end.position;
    const { curve, segments } = fitLine(drag, settings, a, b, null);
    return curvePoints(curve, a, b, segments);
  }

  return {
    // Whether the pen is down on a good start.
    get dragging() {
      return drag !== null;
    },
    // Where the line starts, or would start, or null when it cannot.
    get start() {
      return drag ? drag.start : hover;
    },
    down,
    move,
    up,
    cancel,
    feedback,
  };
}

// The plane of the session's chosen face, or null when no face is chosen.
function chosenFacePlane(scene, session) {
  const chosen = session.chosenFace;
  return chosen ? worldFacePlane(scene, chosen.objectId, chosen.faceId) : null;
}
