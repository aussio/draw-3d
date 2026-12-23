// The Draw tool: press on the ground or on a point, drag out a line, let go
// to add it. The live line is feedback; only letting go edits the document.
import { curves } from '../core/curves.js';
import { strokeFromWorldPoints } from '../core/strokeFit.js';
import { createScene } from '../doc/scene.js';
import { boxFromThreeLines, drawLine } from '../doc/edits.js';
import { createLineDrag } from './lineDrag.js';

// A new line starts on the ground: the plane y = 0.
const GROUND = Object.freeze({ origin: Object.freeze([0, 0, 0]), normal: Object.freeze([0, 1, 0]) });
// A straight line needs only its two ends.
const STRAIGHT_SEGMENTS = 1;
// Line lengths in the status line show this many decimals, as in the old app.
const LENGTH_DECIMALS = 2;

const DRAW_LABEL = 'Draw line';
const BOX_LABEL = 'Finished the box from three lines';

// The small label next to a snapped marker, by snap kind.
const SNAP_LABELS = Object.freeze({ point: 'point', grid: 'grid', align: 'level', line: 'on line' });
// The end of the status line, by snap kind.
const SNAP_TEXTS = Object.freeze({
  point: 'joined to a point',
  align: 'level with another point',
  grid: 'on the grid',
  line: 'on a line',
});
const NO_SNAP_TEXT = 'no snapping';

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

  function snapStart(event) {
    return snapping.snap(event.screen, { settings: event.settings, guide: GROUND, noSnap: event.keys.shift });
  }

  function down(event) {
    settings = event.settings;
    if (drag) return;
    const start = snapStart(event);
    hover = start;
    if (start) drag = createLineDrag({ viewport, snapping, start, downAt: event.screen });
  }

  function move(event) {
    settings = event.settings;
    if (drag) drag.move(event);
    else hover = snapStart(event);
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

  // --- the edit ---------------------------------------------------------------

  // Adds the dragged line as one undo step. With box from three lines on, the
  // same step also finishes a box at either end of the line.
  function addLine(finished, lineSettings) {
    const request = lineRequest(finished, lineSettings);
    const makesBox = lineSettings.boxFromThreeLines && wouldMakeBox(request, lineSettings.patchDetail);
    document.edit(makesBox ? BOX_LABEL : DRAW_LABEL, (scene) => {
      const drawn = drawLine(scene, request);
      if (drawn && makesBox) finishBox(scene, drawn, lineSettings.patchDetail);
      return drawn;
    });
  }

  // The drawLine arguments, in the target object's space.
  function lineRequest(finished, lineSettings) {
    const scene = document.scene;
    const { start, end } = finished;
    const objectId = targetObject(scene, start, end);
    const space = objectId === null ? null : scene.space(objectId);
    const toObject = (position) => (space ? space.toObject(position) : [...position]);
    const startEnd = lineEnd(start, objectId, toObject);
    const endEnd = lineEnd(end, objectId, toObject);
    const curve = lineCurve(finished, lineSettings, space, toObject(start.position), toObject(end.position));
    const segments = curve.type === 'line' ? STRAIGHT_SEGMENTS : lineSettings.strokeSegments;
    return { objectId, start: startEnd, end: endEnd, curve, segments, detail: lineSettings.patchDetail };
  }

  // The object a new line goes into: the object of a point it joins, else the
  // open object, else the first object, else a new one (null).
  function targetObject(scene, start, end) {
    const joined = start.point?.objectId ?? end.point?.objectId;
    if (joined !== undefined) return joined;
    if (session.openObjectId !== null) return session.openObjectId;
    return scene.objects().find((object) => object.shape !== null)?.id ?? null;
  }

  function lineEnd(snapped, objectId, toObject) {
    if (snapped.point && snapped.point.objectId === objectId) return { pointId: snapped.point.id };
    return { position: toObject(snapped.position) };
  }

  // The stroke from the pen path, fitted in object space, or a straight line.
  function lineCurve(finished, lineSettings, space, a, b) {
    const path = finished.strokePath(lineSettings.handWobble);
    if (!path) return { type: 'line' };
    const toObject = (position) => (space ? space.toObject(position) : position);
    const normal = space ? space.directionToObject(path.normal) : path.normal;
    return strokeFromWorldPoints(path.points.map(toObject), a, b, {
      normal,
      tolerance: lineSettings.strokeTolerance,
      maximumPoints: lineSettings.maximumStrokePoints,
    });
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
    if (!shown) return EMPTY_FEEDBACK;
    return { ...EMPTY_FEEDBACK, markers: snapMarkers(shown) };
  }

  function dragFeedback(current) {
    const { start, end } = current;
    const lines = [{ points: previewPoints(current), style: lineStyle(end) }, { points: current.inkPath(), style: 'ink' }];
    if (end.alignedWith) lines.push({ points: [end.alignedWith, end.position], style: 'guide' });
    return {
      lines,
      plane: settings.showDrawingPlane ? current.plane() : null,
      markers: snapMarkers(end),
      highlight: [],
      status: statusText(start, end),
      cursor: 'crosshair',
    };
  }

  // The live line, sampled the same way the finished line will be.
  function previewPoints(current) {
    const a = current.start.position;
    const b = current.end.position;
    const curve = lineCurve(current, settings, null, a, b);
    const segments = curve.type === 'line' ? STRAIGHT_SEGMENTS : settings.strokeSegments;
    return curves[curve.type].sample(curve, a, b, segments).map((sample) => sample.point);
  }

  function lineStyle(end) {
    if (end.snap === 'point' && settings.lineDirection === 'auto') return 'point';
    return end.axis ?? 'free';
  }

  // A marker where the line starts or ends, and the dashed ring of a target
  // that is close but not in reach yet.
  function snapMarkers(snapped) {
    const markers = [];
    if (snapped.near) markers.push({ position: snapped.near.position, kind: 'near', radius: snapped.near.radius });
    if (snapped.snap) markers.push({ position: snapped.position, kind: 'snapped', label: SNAP_LABELS[snapped.snap] });
    else markers.push({ position: snapped.position, kind: 'free' });
    return markers;
  }

  function statusText(start, end) {
    const toPoint = end.snap === 'point' && settings.lineDirection === 'auto';
    const direction = toPoint ? 'to a point' : end.axis ? `along ${end.axis.toUpperCase()}` : 'freely';
    const length = distance(start.position, end.position).toFixed(LENGTH_DECIMALS);
    return `Line ${direction} · ${length} long · ${SNAP_TEXTS[end.snap] ?? NO_SNAP_TEXT}`;
  }

  return { name: 'draw', start: cancel, stop: cancel, down, move, up, cancel, clear: cancel, feedback };
}

function distance(first, second) {
  return Math.hypot(...first.map((value, axis) => value - second[axis]));
}
