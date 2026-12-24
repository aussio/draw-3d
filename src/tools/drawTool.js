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
// start and stay on that face's plane in place of the ground.
import { CLOSED_LINE_SEGMENTS, curves, isClosedPath } from '../core/curves.js';
import { errorText } from '../core/statusText.js';
import { pathFromWorldPoints } from '../core/strokeFit.js';
import { createScene } from '../doc/scene.js';
import { boxFromThreeLines, drawLine } from '../doc/edits.js';
import { chosenFacePlane } from './facePlanes.js';
import { createLineDrag } from './lineDrag.js';
import { dragStatus, goesToPoint, joinsOnly, snapMarkers } from './snapFeedback.js';

// A new line starts on the ground: the plane y = 0.
const GROUND = Object.freeze({ origin: Object.freeze([0, 0, 0]), normal: Object.freeze([0, 1, 0]) });
// A straight line needs only its two ends.
const STRAIGHT_SEGMENTS = 1;

const DRAW_LABEL = 'Draw line';
const BOX_LABEL = 'Finished the box from three lines';
const CHOSEN_FACE_STATUS = 'On the chosen face';
const CLOSED_REFUSED_STATUS = errorText('That loop is too small or too thin to close. Draw it bigger.');

const EMPTY_FEEDBACK = Object.freeze({ lines: [], plane: null, markers: [], highlight: [], status: '', cursor: 'crosshair' });

// context: { document, session, viewport, picking, snapping }. Picking is
// not used yet; the context is the same for every tool.
export function createDrawTool({ document, session, viewport, snapping }) {
  // The snap result under the pen while no drag runs, for the start marker.
  let hover = null;
  // The line drag while the pen is down.
  let drag = null;
  // The settings of the last event, for the feedback.
  let settings = session.settings;
  // An error text for the last line that did not go in, shown until the
  // pen goes down again.
  let refused = null;

  // The start snaps on the chosen face's plane, or on the ground.
  function snapStart(event, facePlane) {
    const guide = facePlane ? { origin: facePlane.origin, normal: facePlane.normal } : GROUND;
    return snapping.snap(event.screen, { settings: event.settings, guide, noSnap: event.keys.shift, preferObjectId: session.openObjectId, onPlane: facePlane });
  }

  function down(event) {
    settings = event.settings;
    refused = null;
    if (drag) return;
    const facePlane = chosenFacePlane(document.scene, session);
    const start = snapStart(event, facePlane);
    hover = start;
    if (start) drag = createLineDrag({ viewport, snapping, start, downAt: event.screen, options: { preferObjectId: targetObjectId(start, null) }, facePlane, canClose: true });
  }

  function move(event) {
    settings = event.settings;
    if (drag) drag.move(event);
    else hover = snapStart(event, chosenFacePlane(document.scene, session));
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

  // The path from the pen, fitted in object space, or a straight line. On a
  // chosen face the wobble lies on the face. A closed line's two ends are
  // the start, so they are one spot bit for bit.
  function lineCurve(finished, lineSettings, space, a, b) {
    const path = finished.strokePath(lineSettings.handWobble, finished.facePlane?.normal ?? null);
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

  function feedback() {
    if (drag?.end) return dragFeedback(drag);
    const shown = drag ? drag.start : hover;
    const status = refused ?? (session.chosenFace ? CHOSEN_FACE_STATUS : '');
    if (!shown) return { ...EMPTY_FEEDBACK, status };
    return { ...EMPTY_FEEDBACK, markers: snapMarkers(shown, joins(shown, null)), status };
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

  function lineStyle(end) {
    if (goesToPoint(end, settings.lineDirection)) return 'point';
    return end.axis ?? 'free';
  }

  return { name: 'draw', start: cancel, stop, down, move, up, cancel, clear: cancel, feedback };
}

