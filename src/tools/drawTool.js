// The Draw tool: press on the ground or on a point, drag out a line, let go
// to add it. The live line is feedback; only letting go edits the document.
// Every line goes into the open object, and its ends join only points of
// that object. While an object is open, other objects are solid: a line can
// start on, end on and line up with their points, but never joins them.
// A hand-drawn line that ends on its own start point closes, such as a
// circle, and a flat closed line that does not cross itself becomes a face.
// With no object open, a line that starts on a point of an object goes
// into that object, and the object opens. If only the end is on a point of
// an object, the line goes into the end's object. A line with both ends on
// nothing makes a new object, which then opens. With a face chosen, lines
// start and stay on that face's plane in place of the ground. A line that
// starts on a face starts on that face's plane. A hand-drawn line gets its
// plane when the pen goes down, and lands on it whether it ends open or
// closed: the chosen face, else the face under the pen, else the plane
// square to the camera's view through the start.
import { Vector3 } from 'three';
import { CLOSED_LINE_SEGMENTS, curves, isClosedPath } from '../core/curves.js';
import { errorText } from '../core/statusText.js';
import { pathFromWorldPoints } from '../core/strokeFit.js';
import { createScene } from '../doc/scene.js';
import { boxFromThreeLines, drawLine } from '../doc/edits.js';
import { chosenFacePlane, worldFacePlane } from './facePlanes.js';
import { createLineDrag } from './lineDrag.js';
import { dragStatus, goesToPoint, joinsOnly, snapMarkers } from './snapFeedback.js';

// A new line in empty space starts on the ground: the plane y = 0.
const GROUND = Object.freeze({ origin: Object.freeze([0, 0, 0]), normal: Object.freeze([0, 1, 0]) });
// The ground is used only while the camera looks down on it (or up at it)
// by at least this many degrees. A camera that looks across the ground, as
// in the Front and side views, would put the start far behind the scene,
// so the start goes on the plane square to the view through the camera's
// target in place of the ground.
const GROUND_VIEW_MINIMUM_DEGREES = 15;
const GROUND_VIEW_MINIMUM_SINE = Math.sin((GROUND_VIEW_MINIMUM_DEGREES * Math.PI) / 180);
// A view direction whose sine to an axis is below this counts as that axis.
// The Top view looks a hair off straight down, so its curves still lie
// exactly on the floor.
const VIEW_AXIS_SINE = 0.001;
const AXIS_DIRECTIONS = Object.freeze([Object.freeze([1, 0, 0]), Object.freeze([0, 1, 0]), Object.freeze([0, 0, 1])]);
// A straight line needs only its two ends.
const STRAIGHT_SEGMENTS = 1;

const DRAW_LABEL = 'Draw line';
const BOX_LABEL = 'Finished the box from three lines';
const CHOSEN_FACE_STATUS = 'On the chosen face';
const CLOSED_REFUSED_STATUS = errorText('That loop is too small or too thin to close. Draw it bigger.');

const EMPTY_FEEDBACK = Object.freeze({ lines: [], plane: null, markers: [], highlight: [], status: '', cursor: 'crosshair' });

// context: { document, session, viewport, picking, snapping }. Picking
// finds the face under the pen.
export function createDrawTool({ document, session, viewport, picking, snapping }) {
  // The snap result under the pen while no drag runs, for the start marker.
  let hover = null;
  // The line drag while the pen is down.
  let drag = null;
  // The settings of the last event, for the feedback.
  let settings = session.settings;
  // An error text for the last line that did not go in, shown until the
  // pen goes down again.
  let refused = null;

  // The snapped start with the face plane it may lie on: the chosen face,
  // or else the face under the pen. Only the chosen face keeps points off
  // its plane from pulling.
  function startAt(event) {
    const chosen = chosenFacePlane(document.scene, session);
    const face = chosen ?? faceUnder(event.screen);
    const snapAt = (guide) => snapping.snap(event.screen, { settings: event.settings, guide, noSnap: event.keys.shift, preferObjectId: session.openObjectId, onPlane: chosen });
    const found = face ? snapAt({ origin: face.origin, normal: face.normal }) : snapEmptySpace(snapAt);
    return found && { ...found, face };
  }

  function faceUnder(screen) {
    const hit = picking.faceAt(screen);
    return hit ? worldFacePlane(document.scene, hit.tag.objectId, hit.tag.id) : null;
  }

  // In empty space the start goes on the ground while the camera looks
  // down on it, and else, or when the pen points above the horizon, on
  // the plane square to the view through the camera's target.
  function snapEmptySpace(snapAt) {
    const onGround = Math.abs(viewport.lookDirection()[1]) >= GROUND_VIEW_MINIMUM_SINE ? snapAt(GROUND) : null;
    return onGround ?? snapAt({ origin: session.camera.target, normal: facingNormal() });
  }

  // The normal of the plane square to the camera's view, toward the camera.
  // A view that runs along an axis gives that axis exactly.
  function facingNormal() {
    const toCamera = new Vector3(...viewport.lookDirection()).negate();
    const axis = AXIS_DIRECTIONS.find((direction) => new Vector3(...direction).cross(toCamera).length() < VIEW_AXIS_SINE);
    if (!axis) return toCamera.toArray();
    return axis.map((value) => value * Math.sign(toCamera.dot(new Vector3(...axis))));
  }

  // The plane a hand-drawn line lies on, picked at pen-down: the face the
  // start is on, or else the plane square to the view through the start.
  function curvePlaneFor(start) {
    if (start.face && onFacePlane(start.position, start.face)) return { origin: start.face.origin, normal: start.face.normal };
    return { origin: start.position, normal: facingNormal() };
  }

  function down(event) {
    settings = event.settings;
    refused = null;
    if (drag) return;
    const start = startAt(event);
    hover = start;
    if (!start) return;
    const facePlane = chosenFacePlane(document.scene, session);
    const curvePlane = event.settings.handWobble !== 0 ? curvePlaneFor(start) : null;
    drag = createLineDrag({ viewport, snapping, start, downAt: event.screen, options: { preferObjectId: targetObjectId(start, null) }, facePlane, curvePlane, canClose: true });
  }

  function move(event) {
    settings = event.settings;
    if (drag) drag.move(event);
    else hover = startAt(event);
  }

  function up(event) {
    settings = event.settings;
    if (!drag) return;
    const finished = drag;
    drag = null;
    hover = null;
    if (finished.end) addLine(finished, event.settings);
  }

  function cancel() {
    drag = null;
    hover = null;
  }

  // The "Make new object" button belongs to Draw, so it goes with the tool.
  function stop() {
    cancel();
    if (session.looseLine) session.setLooseLine(null);
  }

  // --- the edit ---------------------------------------------------------------

  // Adds the dragged line as one undo step. With box from three lines on, the
  // same step also finishes a box at either end of the line. With nothing
  // open, the object that the line went into opens, whether the line made
  // it or joined it. A line that touched nothing in the open object offers
  // the "Make new object" button. Neither is part of the undo step: the
  // session holds both, and undo leaves the session alone.
  function addLine(finished, lineSettings) {
    const request = lineRequest(finished, lineSettings);
    const wasOpen = session.openObjectId !== null;
    const makesBox = lineSettings.boxFromThreeLines && wouldMakeBox(request, lineSettings.patchDetail);
    const added = document.edit(makesBox ? BOX_LABEL : DRAW_LABEL, (scene) => {
      const firstNewId = wasOpen ? scene.shapeOfObject(request.objectId).nextId : null;
      const drawn = drawLine(scene, request);
      if (drawn && makesBox) finishBox(scene, drawn, lineSettings.patchDetail);
      return drawn && { drawn, loose: !makesBox && firstNewId !== null && touchesNothing(scene, drawn, firstNewId) };
    });
    if (!added) {
      if (finished.end.closed) refused = CLOSED_REFUSED_STATUS;
      return;
    }
    if (!wasOpen) session.setOpenObject(added.drawn.objectId);
    else if (added.loose) session.setLooseLine(added.drawn);
  }

  // The object a line from `start` to `end` goes into, or null for a new
  // object. `end` is null before the drag has an end. The open object always
  // wins. With nothing open, the object of the point under the start wins,
  // then the object of the point under the end.
  function targetObjectId(start, end) {
    if (session.openObjectId !== null) return session.openObjectId;
    return start?.point?.objectId ?? end?.point?.objectId ?? null;
  }

  // Whether a new line and both its points are new, so the line touches
  // nothing that the object held before. The object must hold more than the
  // line, or there is nothing to move it away from.
  function touchesNothing(scene, { objectId, edgeId }, firstNewId) {
    const shape = scene.shapeOfObject(objectId);
    const edge = shape.edge(edgeId);
    return edgeId >= firstNewId && edge.a >= firstNewId && edge.b >= firstNewId && shape.points().some((point) => point.id < firstNewId);
  }

  // The drawLine arguments, in the space of the object the line goes into.
  function lineRequest(finished, lineSettings) {
    const scene = document.scene;
    const { start, end } = finished;
    const objectId = targetObjectId(start, end);
    const space = objectId === null ? null : scene.space(objectId);
    const toObject = (position) => (space ? space.toObject(position) : [...position]);
    const startEnd = lineEnd(start, objectId, toObject);
    const endEnd = lineEnd(end, objectId, toObject);
    const curve = lineCurve(finished, lineSettings, space, toObject(start.position), toObject(end.position));
    return { objectId, start: startEnd, end: endEnd, curve, segments: segmentsFor(curve, lineSettings), detail: lineSettings.patchDetail };
  }

  // An end on a point of the object the line goes into joins it. An end
  // anywhere else, including on a point of another object, is a new
  // position.
  function lineEnd(snapped, objectId, toObject) {
    if (snapped.point && snapped.point.objectId === objectId) return { pointId: snapped.point.id };
    return { position: toObject(snapped.position) };
  }

  // The path from the pen, fitted in object space, or a straight line. The
  // wobble lies on the plane picked at pen-down, or as near it as the two
  // ends allow. A closed line's two ends are the start, so they are one
  // spot bit for bit.
  function lineCurve(finished, lineSettings, space, a, b) {
    const planeNormal = finished.curvePlane?.normal ?? finished.facePlane?.normal ?? null;
    const path = finished.strokePath(lineSettings.handWobble, planeNormal);
    if (!path) return { type: 'line' };
    const toObject = (position) => (space ? space.toObject(position) : position);
    const normal = space ? space.directionToObject(path.normal) : path.normal;
    return pathFromWorldPoints(path.points.map(toObject), a, finished.end.closed ? a : b, {
      normal,
      tolerance: lineSettings.strokeTolerance,
      maximumPoints: lineSettings.maximumStrokePoints,
    });
  }

  // A closed line gets more pieces, so a circle looks round.
  function segmentsFor(curve, lineSettings) {
    if (curve.type === 'line') return STRAIGHT_SEGMENTS;
    return isClosedPath(curve) ? CLOSED_LINE_SEGMENTS : lineSettings.strokeSegments;
  }

  // Tries the line on a copy of the scene, so the undo step can carry the
  // right name before the real edit runs.
  function wouldMakeBox(request, detail) {
    const copy = createScene(document.scene.toData());
    const drawn = drawLine(copy, request);
    return Boolean(drawn) && finishBox(copy, drawn, detail);
  }

  function finishBox(scene, { objectId, edgeId }, detail) {
    const edge = scene.shapeOfObject(objectId).edge(edgeId);
    return boxFromThreeLines(scene, { objectId, pointId: edge.a, detail }) || boxFromThreeLines(scene, { objectId, pointId: edge.b, detail });
  }

  // --- feedback ---------------------------------------------------------------

  // Before the line has an end, a hand-drawn line already shows its plane
  // and its ink.
  function feedback() {
    if (drag?.end) return dragFeedback(drag);
    const shown = drag ? drag.start : hover;
    const status = refused ?? (session.chosenFace ? CHOSEN_FACE_STATUS : '');
    if (!shown) return { ...EMPTY_FEEDBACK, status };
    const early = drag ? { lines: [{ points: drag.inkPath(), style: 'ink' }], plane: settings.showDrawingPlane ? drag.plane() : null } : {};
    return { ...EMPTY_FEEDBACK, ...early, markers: snapMarkers(shown, joins(shown, null)), status };
  }

  // For the snap labels: the line joins only points of the object it goes into.
  function joins(start, end) {
    return joinsOnly(document.scene, targetObjectId(start, end));
  }

  function dragFeedback(current) {
    const { start, end } = current;
    const lines = [{ points: previewPoints(current), style: lineStyle(end) }, { points: current.inkPath(), style: 'ink' }];
    if (end.alignedWith) lines.push({ points: [end.alignedWith, end.position], style: 'guide' });
    const lineJoins = joins(start, end);
    return {
      lines,
      plane: settings.showDrawingPlane ? current.plane() : null,
      markers: snapMarkers(end, lineJoins),
      highlight: [],
      status: dragStatus('Line', start, end, settings.lineDirection, lineJoins),
      cursor: 'crosshair',
    };
  }

  // The live line, sampled the same way the finished line will be.
  function previewPoints(current) {
    const a = current.start.position;
    const b = current.end.position;
    const curve = lineCurve(current, settings, null, a, b);
    return curves[curve.type].sample(curve, a, current.end.closed ? a : b, segmentsFor(curve, settings)).map((sample) => sample.point);
  }

  function onFacePlane(position, face) {
    return Math.abs(new Vector3(...position).sub(new Vector3(...face.origin)).dot(new Vector3(...face.normal))) <= face.reach;
  }

  function lineStyle(end) {
    if (goesToPoint(end, settings.lineDirection)) return 'point';
    return end.axis ?? 'free';
  }

  return { name: 'draw', start: cancel, stop, down, move, up, cancel, clear: cancel, feedback };
}

