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
//
// The setting `lineKind` can ask for a true circle or arc in place of the
// hand-drawn line. A circle goes from its middle to its edge in one drag, and
// all of it stays on the plane that a hand-drawn line gets. An arc takes two
// steps: a drag from end to end, and then, with the pen up, a move that bends
// it and a click that finishes it. Its ends land where the ends of a line land,
// so they can leave that plane, and the arc then lies on the plane through both
// ends that turns least away from it, as a hand-drawn line does.
import { Vector3 } from 'three';
import { arcPoints, arcTopLine, circlePoints } from '../core/arcs.js';
import { CLOSED_LINE_SEGMENTS, STRAIGHT_CURVE, curvePoints, curves, segmentsForNewLine } from '../core/curves.js';
import { distance } from '../core/planar.js';
import { errorText } from '../core/statusText.js';
import { pathFromWorldPoints } from '../core/strokeFit.js';
import { ON_SURFACE_TOLERANCE, POINT_JOIN_DISTANCE } from '../core/tolerances.js';
import { worldFacePlane } from '../modeling/measure.js';
import { isOnPlane } from '../query/snapping.js';
import { createLineDrag } from './lineDrag.js';
import { EMPTY_FEEDBACK, dragStatus, snapMarkers } from './snapFeedback.js';

// A view direction whose sine to an axis is below this counts as that axis.
// The Top view looks a hair off straight down, so its curves still lie
// exactly on the floor.
const VIEW_AXIS_SINE = 0.001;
const AXIS_DIRECTIONS = Object.freeze([Object.freeze([1, 0, 0]), Object.freeze([0, 1, 0]), Object.freeze([0, 0, 1])]);

// A circle or arc stores this many steps for each straight piece that it draws
// with. The pieces then still end on the true curve when a cut or a new point
// splits the line into parts with other pieces.
const STEPS_PER_PIECE = 4;
const CIRCLE = 'circle';
const ARC = 'arc';
// The start of the status text, by line kind. A hand-drawn line has the
// tool's own text.
const KIND_LEADS = Object.freeze({ [CIRCLE]: 'Circle', [ARC]: 'Arc' });
const CIRCLE_MEASURE = 'radius';
const ARC_MEASURE = 'high';
const BEND_HINT = 'Move to bend the arc, then click to finish it';
const BEND_FINISH = 'click to finish';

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
//             did. `line` is { press, start, end, fit }. `press` is where
//             the pen went down, which is the start, or the middle of a
//             circle. `fit(a, b, space)` gives { curve, segments } for the
//             ends a and b, in an object's space, or in world space without
//             `space`.
// Each start and end is a snap result, plus `faceTag`, the tag of the face it
// is on or null. The press also has `face`, the plane of that face, and
// `chosen`, which tells whether it is the chosen face.
export function createLineDrawing({ document, session, viewport, picking, snapping }, rules) {
  // The start under the pen while no drag runs, for the start marker.
  let hover = null;
  // The line drag from a good start, until the line is finished. An arc keeps
  // it while the pen is up and bends it.
  let drag = null;
  // The line kind of the drag, as the pen went down.
  let kind = null;
  // While an arc waits for its bend: { line, top }. `line` is what
  // arcTopLine gives, and `top` is the snapped top, or null before it has one.
  let bend = null;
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
    kind = settings.lineKind;
    const plane = curvePlaneFor(start);
    drag = createLineDrag({
      viewport,
      snapping: { snap: snapPen },
      start,
      downAt: event.screen,
      options: rules.snapOptions(start),
      facePlane: start.chosen || kind === CIRCLE ? plane : null,
      curvePlane: isTrueCurve() || settings.handWobble !== 0 ? plane : null,
      canClose: !isTrueCurve(),
    });
  }

  function move(event) {
    settings = event.settings;
    if (!drag) {
      if (!event.pressed) hover = startAt(event);
      return;
    }
    if (bend) {
      moveTop(event);
      return;
    }
    if (drag.move(dragEvent(event))) endFaceTag = faceTouching(drag.end.position);
  }

  // Returns whether the drag had become a line, so a tool can tell it from
  // a tap.
  function up(event) {
    settings = event.settings;
    const end = dragEnd();
    if (kind === ARC && end && !bend) {
      bend = { line: arcTopLine(drag.start.position, end.position, drag.curveNormal), top: null };
      moveTop(event);
      return true;
    }
    if (bend) {
      moveTop(event);
      // A click before the arc bends does not finish it.
      if (!isBent()) return true;
    }
    const finished = { drag, kind, top: bend?.top ?? null };
    stopDrag();
    if (!end) return false;
    const fit = (a, b, space = null) => fitLine(finished, event.settings, a, b, space);
    const start = finished.kind === CIRCLE ? end : finished.drag.start;
    const made = rules.finish({ press: finished.drag.start, start, end, fit }, event.settings);
    refused = !made && end.closed;
    return true;
  }

  function cancel() {
    stopDrag();
    refused = false;
  }

  function stopDrag() {
    drag = null;
    kind = null;
    bend = null;
    hover = null;
  }

  // --- true circles and arcs ----------------------------------------------------

  function isTrueCurve() {
    return kind === CIRCLE || kind === ARC;
  }

  // The drag's event. A circle has no direction, so its edge goes anywhere on
  // the plane.
  function dragEvent(event) {
    if (kind !== CIRCLE) return event;
    return { ...event, settings: { ...event.settings, lineDirection: 'free' } };
  }

  // Moves the top of the arc along its line. The top is no point of the
  // finished line, so it lines up with points and never joins one.
  function moveTop(event) {
    const { origin, direction, halfCircleTops } = bend.line;
    const options = rules.snapOptions(drag.start);
    const found = snapping.snap(event.screen, {
      ...options,
      extraPoints: [...(options.extraPoints ?? []), ...halfCircleTops],
      settings: event.settings,
      guide: { origin, direction, normal: drag.curveNormal },
      noSnap: event.keys.shift,
      stayOnGuide: true,
    });
    if (!found) return;
    const isHalfCircle = found.snap !== null && halfCircleTops.some((top) => distance(top, found.position) < POINT_JOIN_DISTANCE);
    const snap = found.snap === 'point' ? 'align' : found.snap;
    bend.top = { ...found, point: null, snap: isHalfCircle ? 'halfCircle' : snap };
  }

  // Whether the waiting arc is bent enough to be an arc.
  function isBent() {
    return bend.top !== null && distance(bend.top.position, bend.line.origin) >= ON_SURFACE_TOLERANCE;
  }

  // The curve of a finished or live circle or arc, or a straight line while
  // it has no size.
  function trueCurve(drawn, lineSettings, a, b, space) {
    const { start, end, curveNormal } = drawn.drag;
    const steps = (drawn.kind === CIRCLE ? CLOSED_LINE_SEGMENTS : lineSettings.strokeSegments) * STEPS_PER_PIECE;
    const points =
      drawn.kind === CIRCLE
        ? circlePoints(start.position, end.position, curveNormal, steps)
        : drawn.top && arcPoints(start.position, end.position, drawn.top.position, steps);
    if (!points) return STRAIGHT_CURVE;
    return curves.path.fromWorldPoints(space ? points.map(space.toObject) : points, a, b, {
      normal: space ? space.directionToObject(curveNormal) : curveNormal,
    });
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

  // The plane { origin, normal, reach } that a line from this start lies on.
  function curvePlaneFor({ position, face, chosen }) {
    if (face && (chosen || isOnPlane(position, face))) return face;
    return { origin: position, normal: facingNormal(), reach: ON_SURFACE_TOLERANCE };
  }

  // The curve from a to b and its number of pieces. A closed line's two ends
  // are the start, so they are one spot bit for bit. `drawn` is { drag, kind,
  // top }, with the snapped top of an arc.
  function fitLine(drawn, lineSettings, a, b, space) {
    const fitKind = drawn.kind === CIRCLE || drawn.kind === ARC ? trueCurve : fitCurve;
    const curve = fitKind(drawn, lineSettings, a, drawn.kind === CIRCLE || drawn.drag.end.closed ? a : b, space);
    return { curve, segments: segmentsForNewLine(curve, lineSettings.strokeSegments) };
  }

  // The path from the pen, or a straight line. The wobble lies on the plane
  // picked at pen-down, or as near it as the two ends allow.
  function fitCurve({ drag: drawn }, lineSettings, a, b, space) {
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
    return drag?.end ? { ...drag.end, faceTag: endFaceTag, closed: kind === CIRCLE || drag.end.closed } : null;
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
      lines: drag && !isTrueCurve() ? [inkLine()] : [],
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
    const shown = bend?.top ?? end;
    const guides = shown.alignedWith ? [guideLine(shown.alignedWith, shown.position)] : [];
    if (kind === CIRCLE) guides.push(guideLine(drag.start.position, end.position));
    if (bend?.top) guides.push(guideLine(bend.line.origin, bend.top.position));
    return {
      ...EMPTY_FEEDBACK,
      lines: [{ points: previewPoints(end), style }, ...(isTrueCurve() ? [] : [inkLine()]), ...guides],
      plane: shownPlane(),
      markers: snapMarkers(shown, joins),
      status: bend ? bendStatus() : dragStatus(KIND_LEADS[kind] ?? lead, drag.start, end, joins, kind === CIRCLE ? CIRCLE_MEASURE : undefined),
      cursor: 'crosshair',
    };
  }

  function bendStatus() {
    if (!isBent()) return `${KIND_LEADS[ARC]} · ${BEND_HINT}`;
    return `${dragStatus(KIND_LEADS[ARC], { position: bend.line.origin }, bend.top, null, ARC_MEASURE)} · ${BEND_FINISH}`;
  }

  function guideLine(from, to) {
    return { points: [from, to], style: 'guide' };
  }

  function inkLine() {
    return { points: drag.inkPath(), style: 'ink' };
  }

  function shownPlane() {
    return drag && settings.showDrawingPlane ? drag.plane() : null;
  }

  // The live line, sampled the same way the finished line will be.
  function previewPoints(end) {
    const a = kind === CIRCLE ? end.position : drag.start.position;
    const b = end.closed ? a : end.position;
    const { curve, segments } = fitLine({ drag, kind, top: bend?.top ?? null }, settings, a, b, null);
    return curvePoints(curve, a, b, segments);
  }

  return {
    // Whether a line is on its way: the pen is down on a good start, or an
    // arc waits for its bend.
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
