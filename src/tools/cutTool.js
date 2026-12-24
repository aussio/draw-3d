// The Cut tool: drag cut lines across the shape, then tap the pink piece a
// cut would remove to cut it out. A drag adds one cut line; a tap on a cut
// plan applies it. Both are one undo step each. Escape with no drag removes
// every cut line. With a face chosen, cut lines start and stay on that
// face's plane, whatever face is nearer the pen.
import { Ray, Vector3 } from 'three';
import { curves } from '../core/curves.js';
import { strokeFromWorldPoints } from '../core/strokeFit.js';
import { errorText } from '../core/statusText.js';
import { ON_SURFACE_TOLERANCE, POINT_DECIMALS, roundToDecimals } from '../core/tolerances.js';
import { cutEdit } from '../cut/apply.js';
import { screenDistance } from '../query/viewport.js';
import { chosenFacePlane, worldFacePlane } from './facePlanes.js';
import { createLineDrag } from './lineDrag.js';

// Screen pixels the pen may move between down and up and still count as a
// tap on a cut plan, the same as a line drag needs before it starts.
const TAP_MOVE_PIXELS = 6;
// A straight cut line needs only its two ends.
const STRAIGHT_SEGMENTS = 1;
// Line lengths in the status line show this many decimals, as Draw does.
const LENGTH_DECIMALS = 2;
// Each removed-piece triangle is nine numbers: three corners of x, y, z.
const TRIANGLE_NUMBERS = 9;
const CORNER_NUMBERS = 3;

const CUT_LINE_LABEL = 'Cut line';
const CUT_LABEL = 'Cut it out. Undo puts it back.';
const CLEAR_LABEL = 'Removed the cut lines.';
const START_HINT = 'Start a cut line on the shape: on a face, on a line, or on the end of another cut line.';
const CHOSEN_FACE_STATUS = 'On the chosen face';

// The small label next to a snapped marker, by snap kind.
const SNAP_LABELS = Object.freeze({ point: 'point', grid: 'grid', align: 'level', line: 'on line' });
// The end of the status line during a drag, by snap kind.
const SNAP_TEXTS = Object.freeze({
  point: 'joined to a point',
  align: 'level with another point',
  grid: 'on the grid',
  line: 'on a line',
});
const NO_SNAP_TEXT = 'no snapping';
// A start that is not on a face must hold on to something on the shape.
const SHAPE_SNAPS = new Set(['point', 'line']);

const EMPTY_FEEDBACK = Object.freeze({ lines: [], plane: null, markers: [], highlight: [], status: '', cursor: 'crosshair' });

// context: { document, session, viewport, picking, snapping } as every tool
// gets, plus cutPlans from cut/cutPlans.js, which only Cut needs.
export function createCutTool({ document, session, viewport, picking, snapping, cutPlans }) {
  // The start under the pen while no drag runs, for the start marker.
  let hover = null;
  // The cut plan under the pen while no drag runs.
  let hoverPlan = null;
  // The line drag while the pen is down on a good start.
  let drag = null;
  // The cut plan the pen went down on, while the pen has not moved away.
  let tap = null;
  // A short hint after a press that could not start a cut line.
  let hint = '';
  // The settings of the last event, for the feedback.
  let settings = session.settings;

  function down(event) {
    settings = event.settings;
    if (drag || tap) return;
    const plan = planAt(event.screen);
    tap = plan ? { plan, downAt: event.screen } : null;
    const start = startAt(event);
    hover = start;
    hint = start || plan ? '' : START_HINT;
    if (start) drag = createLineDrag({ viewport, snapping, start, downAt: event.screen, options: snapOptions(), facePlane: start.chosen ? start.face : null });
  }

  function move(event) {
    settings = event.settings;
    if (tap && screenDistance(event.screen, tap.downAt) >= TAP_MOVE_PIXELS) tap = null;
    if (drag) {
      drag.move(event);
      return;
    }
    if (event.pressed) return;
    hover = startAt(event);
    hoverPlan = planAt(event.screen);
    if (hover || hoverPlan) hint = '';
  }

  function up(event) {
    settings = event.settings;
    const finished = drag;
    const tapped = tap;
    drag = null;
    tap = null;
    hover = null;
    if (finished?.end) addCutLine(finished, event.settings);
    else if (tapped) applyCut(tapped.plan, event.settings);
  }

  function cancel() {
    drag = null;
    tap = null;
    hover = null;
    hoverPlan = null;
    hint = '';
  }

  // Escape with no drag: every cut line goes, as one undo step.
  function clear() {
    cancel();
    if (!document.cuts().length) return;
    document.edit(CLEAR_LABEL, (scene, cuts) => {
      cuts.splice(0, cuts.length);
    });
  }

  // --- where a cut line starts ------------------------------------------------

  // The ends of the cut lines snap like points, and lines snap, so cut
  // lines can meet each other and the shape's lines.
  function snapOptions() {
    return { extraPoints: document.cuts().flatMap((cut) => [cut.a, cut.b]), lines: true };
  }

  // The snapped start under the pen with the face it is on, or null when
  // the pen is not on the shape. On a chosen face, the start is anywhere on
  // that face's plane, and only points and lines on it pull.
  function startAt(event) {
    const chosen = chosenFacePlane(document.scene, session);
    const face = chosen ?? faceUnder(event.screen);
    const guide = face ? { origin: face.origin, normal: face.normal } : facingGuide(event.screen);
    const found = snapping.snap(event.screen, { ...snapOptions(), settings: event.settings, guide, noSnap: event.keys.shift, onPlane: chosen });
    if (!found) return null;
    if (!face && !SHAPE_SNAPS.has(found.snap)) return null;
    return { ...found, face, chosen: Boolean(chosen) };
  }

  // The plane in world space of the face under the pen, or null.
  function faceUnder(screen) {
    const hit = picking.faceAt(screen);
    return hit ? worldFacePlane(document.scene, hit.tag.objectId, hit.tag.id) : null;
  }

  // Off a face, the start can only be a point or a line. The guide is then
  // a plane that faces the camera through the line under the pen, so the
  // line snap finds it.
  function facingGuide(screen) {
    const near = picking.edgeNear(screen, { radius: settings.snapDistance });
    const origin = near ? near.position : viewport.rayAt(screen).origin;
    return { origin, normal: viewport.viewDirectionAt(origin) };
  }

  // --- the edits --------------------------------------------------------------

  // Adds the dragged line to the cut lines, in world space. Its wobble lies
  // on the start's face when the whole line is on that face.
  function addCutLine(finished, lineSettings) {
    const a = roundedPosition(finished.start.position);
    const b = roundedPosition(finished.end.position);
    const curve = cutLineCurve(finished, lineSettings, a, b);
    const cutLine = curve.type === 'line' ? { a, b } : { a, b, curve };
    document.edit(CUT_LINE_LABEL, (scene, cuts) => {
      cuts.push(cutLine);
    });
  }

  function cutLineCurve(current, lineSettings, a, b) {
    const path = current.strokePath(lineSettings.handWobble, faceNormalOf(current));
    if (!path) return { type: 'line' };
    return strokeFromWorldPoints(path.points, a, b, {
      normal: path.normal,
      tolerance: lineSettings.strokeTolerance,
      maximumPoints: lineSettings.maximumStrokePoints,
    });
  }

  // The normal of the start's face when the end lies on that face too. On a
  // chosen face the end always does.
  function faceNormalOf({ start, end }) {
    const face = start.face;
    if (!face) return null;
    if (start.chosen) return face.normal;
    const offset = new Vector3(...end.position).sub(new Vector3(...face.origin));
    return Math.abs(offset.dot(new Vector3(...face.normal))) < ON_SURFACE_TOLERANCE ? face.normal : null;
  }

  // The plan comes from the current answer, so it matches the scene the
  // edit runs on. A failed cut puts the scene back and says so.
  function applyCut(plan, cutSettings) {
    document.edit(CUT_LABEL, cutEdit(plan, { strokeSegments: cutSettings.strokeSegments, cleanUp: cutSettings.cleanUpAfterCut }));
    hoverPlan = null;
  }

  // --- the cut plan under the pen ---------------------------------------------

  // The nearest cut plan under the pen whose removed piece is not behind a
  // face of the shape, or null. The face the outline lies on never hides its
  // own plan: on a bent face the removed piece is flat, so it sits a little
  // behind the drawn face.
  function planAt(screen) {
    const { plans } = cutPlans.current();
    if (!plans.length) return null;
    const { origin, direction } = viewport.rayAt(screen);
    const ray = new Ray(new Vector3(...origin), new Vector3(...direction));
    let best = null;
    for (const plan of plans) {
      const depth = nearestHit(ray, plan.removedTriangles);
      if (depth !== null && (!best || depth < best.depth)) best = { plan, depth };
    }
    if (!best) return null;
    const face = picking.faceAt(screen);
    if (face && face.depth < best.depth - ON_SURFACE_TOLERANCE && !isOutlineFace(best.plan, face.tag)) return null;
    return best.plan;
  }

  function isOutlineFace(plan, { objectId, id }) {
    return objectId === plan.objectId && plan.outlineFaceIds.includes(id);
  }

  // How far along the ray it first meets the triangles, or null.
  function nearestHit(ray, triangles) {
    const corners = [new Vector3(), new Vector3(), new Vector3()];
    const target = new Vector3();
    let nearest = null;
    for (let start = 0; start < triangles.length; start += TRIANGLE_NUMBERS) {
      corners.forEach((corner, index) => corner.fromArray(triangles, start + index * CORNER_NUMBERS));
      if (!ray.intersectTriangle(...corners, false, target)) continue;
      const depth = ray.origin.distanceTo(target);
      if (nearest === null || depth < nearest) nearest = depth;
    }
    return nearest;
  }

  // --- feedback ---------------------------------------------------------------

  function feedback() {
    if (drag?.end) return dragFeedback(drag);
    const shown = drag ? drag.start : hover;
    const highlight = !drag && hoverPlan ? [hoverPlan] : [];
    return {
      ...EMPTY_FEEDBACK,
      markers: shown ? snapMarkers(shown) : [],
      highlight,
      status: hint ? errorText(hint) : idleStatus(),
      cursor: highlight.length ? 'pointer' : 'crosshair',
    };
  }

  // While Cut is on, the status says why the cut lines give no cut, as an
  // error text, or that cut lines go on the chosen face.
  function idleStatus() {
    const { problem } = cutPlans.current();
    if (problem) return errorText(problem);
    return session.chosenFace ? CHOSEN_FACE_STATUS : '';
  }

  function dragFeedback(current) {
    const { end } = current;
    const lines = [{ points: previewPoints(current), style: 'cut' }, { points: current.inkPath(), style: 'ink' }];
    if (end.alignedWith) lines.push({ points: [end.alignedWith, end.position], style: 'guide' });
    return {
      lines,
      plane: settings.showDrawingPlane ? current.plane() : null,
      markers: snapMarkers(end),
      highlight: [],
      status: statusText(current),
      cursor: 'crosshair',
    };
  }

  // The live cut line, sampled the same way the cut line will be drawn.
  function previewPoints(current) {
    const a = current.start.position;
    const b = current.end.position;
    const curve = cutLineCurve(current, settings, a, b);
    const segments = curve.type === 'line' ? STRAIGHT_SEGMENTS : settings.strokeSegments;
    return curves[curve.type].sample(curve, a, b, segments).map((sample) => sample.point);
  }

  // A marker where the cut line starts or ends, and the dashed ring of a
  // target that is close but not in reach yet.
  function snapMarkers(snapped) {
    const markers = [];
    if (snapped.near) markers.push({ position: snapped.near.position, kind: 'near', radius: snapped.near.radius });
    if (snapped.snap) markers.push({ position: snapped.position, kind: 'snapped', label: SNAP_LABELS[snapped.snap] });
    else markers.push({ position: snapped.position, kind: 'free' });
    return markers;
  }

  function statusText({ start, end }) {
    const length = new Vector3(...start.position).distanceTo(new Vector3(...end.position)).toFixed(LENGTH_DECIMALS);
    return `Cut line · ${length} long · ${SNAP_TEXTS[end.snap] ?? NO_SNAP_TEXT}`;
  }

  return { name: 'cut', start: cancel, stop: cancel, down, move, up, cancel, clear, feedback };
}

// Cut line ends round to the file's decimals when they are made, as points do.
function roundedPosition(position) {
  return position.map((value) => roundToDecimals(value, POINT_DECIMALS));
}
