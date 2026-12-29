// The Cut tool: drag cut lines across the shape, then tap the pink piece a
// cut would remove to cut it out. How a cut line is drawn is in
// lineDrawing.js, the same as for Draw. This file holds what is Cut's own:
// a cut line starts on the shape, the finished line becomes a cut line, and
// a tap on a cut plan applies it. Both are one undo step each. Escape with no
// drag removes every cut line. Cut works on every object at once, so it does
// not open one.
import { Ray, Vector3 } from 'three';
import { STRAIGHT_TYPE, isGoodClosedCurve } from '../core/curves.js';
import { errorText } from '../core/statusText.js';
import { ON_SURFACE_TOLERANCE, roundPosition } from '../core/tolerances.js';
import { FAILED_MESSAGE } from '../cut/apply.js';
import { APPLY_CUT } from '../cut/cutJobs.js';
import { screenDistance } from '../query/viewport.js';
import { createLineDrawing } from './lineDrawing.js';

// Screen pixels the pen may move between down and up and still count as a
// tap on a cut plan, the same as a line drag needs before it starts.
const TAP_MOVE_PIXELS = 6;
// Each removed-piece triangle is nine numbers: three corners of x, y, z.
const TRIANGLE_NUMBERS = 9;
const CORNER_NUMBERS = 3;

const CUT_LINE_LABEL = 'Cut line';
const CUT_LABEL = 'Cut it out. Undo puts it back.';
const CLEAR_LABEL = 'Removed the cut lines.';
const START_HINT = 'Start a cut line on the shape: on a face, on a line, or on the end of another cut line.';
const FINDING_STATUS = 'Looking for the cut…';
const CUTTING_TEXTS = Object.freeze({
  busy: 'Cutting… Nothing else can change until it is done. Press Escape to stop.',
  cancelled: 'Stopped the cut. Nothing changed.',
  timeLimit: 'That cut took too long, so it stopped. Nothing changed.',
  failed: FAILED_MESSAGE,
});
const LINE_LOOK = Object.freeze({ style: 'cut', lead: 'Cut line' });

// context: { document, session, viewport, picking, snapping } as every tool
// gets, plus cutPlans from cut/cutPlans.js and backgroundEdits from
// app/backgroundEdits.js, which only Cut needs.
export function createCutTool(context) {
  const { document, viewport, picking, cutPlans, backgroundEdits } = context;
  const drawing = createLineDrawing(context, {
    startInEmptySpace,
    snapOptions: () => ({ extraPoints: document.cuts().flatMap((cut) => [cut.a, cut.b]) }),
    joins: () => null,
    look: () => LINE_LOOK,
    finish: addCutLine,
  });
  // The cut plan under the pen while no drag runs.
  let hoverPlan = null;
  // The cut plan the pen went down on, while the pen has not moved away.
  let tap = null;
  // A short hint after a press that could not start a cut line.
  let hint = '';

  function down(event) {
    if (drawing.dragging || tap) return;
    const plan = planAt(event.screen);
    tap = plan ? { plan, downAt: event.screen } : null;
    drawing.down(event);
    hint = drawing.start || plan ? '' : START_HINT;
  }

  function move(event) {
    if (tap && screenDistance(event.screen, tap.downAt) >= TAP_MOVE_PIXELS) tap = null;
    drawing.move(event);
    if (event.pressed) return;
    hoverPlan = planAt(event.screen);
    if (drawing.start || hoverPlan) hint = '';
  }

  function up(event) {
    const tapped = tap;
    tap = null;
    if (!drawing.up(event) && tapped) applyCut(tapped.plan, event.settings);
  }

  function cancel() {
    drawing.cancel();
    tap = null;
    hoverPlan = null;
    hint = '';
  }

  // Escape with no drag: every cut line goes, as one undo step. An arc that
  // waits for its bend has no pen down, and then only the arc goes.
  function clear() {
    const drawingLine = drawing.dragging;
    cancel();
    if (drawingLine) return;
    if (!document.cuts().length) return;
    document.edit(CLEAR_LABEL, (scene, cuts) => {
      cuts.splice(0, cuts.length);
    });
  }

  // Off a face, a cut line starts only on something of the shape: a point, a
  // line, or an end of another cut line.
  function startInEmptySpace(snapAt, viewPlane) {
    const found = snapAt(viewPlane);
    return found && (found.snap === 'point' || found.edge) ? found : null;
  }

  // --- the edits --------------------------------------------------------------

  // Adds the finished line to the cut lines, in world space, and returns
  // whether it went in. A line that closed on its start has `b` equal to `a`.
  // Cut line ends round to the file's decimals when they are made, as points
  // do.
  function addCutLine({ start, end, fit }) {
    const a = roundPosition(start.position);
    const b = end.closed ? [...a] : roundPosition(end.position);
    const { curve } = fit(a, b);
    if (end.closed && !isGoodClosedCurve(curve, a)) return false;
    document.edit(CUT_LINE_LABEL, (scene, cuts) => {
      cuts.push(curve.type === STRAIGHT_TYPE ? { a, b } : { a, b, curve });
    });
    return true;
  }

  // The plan comes from the current answer, so it matches the document the
  // edit runs on. A cut that fails or stops changes nothing and says so.
  function applyCut(plan, cutSettings) {
    backgroundEdits.run({ label: CUT_LABEL, jobName: APPLY_CUT, input: { plan, cleanUp: cutSettings.cleanUpAfterCut }, texts: CUTTING_TEXTS });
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

  // While Cut is on, the status says why a press could not start a line, or
  // why the cut lines give no cut.
  function feedback() {
    const { problem, loading } = cutPlans.current();
    const refusal = hint || problem;
    const shown = drawing.feedback(refusal ? errorText(refusal) : loading ? FINDING_STATUS : null);
    return !drawing.dragging && hoverPlan ? { ...shown, highlight: [hoverPlan], cursor: 'pointer' } : shown;
  }

  return { name: 'cut', start: cancel, stop: cancel, down, move, up, cancel, clear, feedback };
}
