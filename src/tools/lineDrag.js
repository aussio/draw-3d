// A line drag: a fixed start and a snapped end. It picks the axis or the
// drawing plane the end moves along, keeps the pen path for a drawn line, and
// gives the data the drawing plane needs. Move uses it, and lineDrawing.js
// uses it for Draw and Cut, each with its own snapping options. On a chosen
// face the end stays on the face's plane. A hand-drawn line gets its plane at
// pen-down, and keeps it whether it ends open or closed.
import { Vector3 } from 'three';
import { distance, planeFrame } from '../core/planar.js';
import { PARALLEL_SINE, POINT_JOIN_DISTANCE } from '../core/tolerances.js';
import { screenDistance } from '../query/viewport.js';

// Screen pixels the pen must move before a drag counts, so a tap does not
// draw and the first direction is clear.
export const START_MOVE_PIXELS = 6;
// In auto direction, a new axis must score this much better than the current
// one to take over, so the line does not flicker between two axes.
const AXIS_STICKINESS = 0.08;
// Screen pixels: how long a step along each axis is when the drag compares
// the pen's direction with the axes on screen.
const AXIS_PROBE_PIXELS = 50;
// A drawn line needs the press, at least one pen spot between and the last spot.
const STROKE_SAMPLE_MINIMUM = 3;
// A hand-drawn line counts as a curve once its pen path strays from the
// straight screen line between its first and last spots by this share of
// that line's length. A quarter circle strays about 0.2, so a bend of about
// 70 degrees or more is a curve. A shaky straight line strays far less, so
// box drawing keeps its axes.
const CURVE_BEND_SHARE = 0.15;
// ... and by at least this many screen pixels, so a short shaky start does
// not count as a curve.
const CURVE_BEND_PIXELS = 12;

export const AXES = Object.freeze({
  x: Object.freeze([1, 0, 0]),
  y: Object.freeze([0, 1, 0]),
  z: Object.freeze([0, 0, 1]),
});
const AXIS_NAMES = Object.keys(AXES);
const LOCKED_DIRECTIONS = new Set(AXIS_NAMES);
// Auto direction on a face needs two axes that lie on the face to choose
// between. With fewer, the line is free on the face.
const AUTO_AXES_MINIMUM = 2;

// needs:
//   viewport  from query/viewport.js
//   snapping  from query/snapping.js
//   start     the snap result where the line starts
//   downAt    the screen position where the pen went down
//   options   passed on to each snap call: { exclude, extraPoints, lines }
//   facePlane the chosen face's plane { origin, normal, reach } in world
//             space, or null. The end then moves on that plane. A line can
//             lie along an axis only when the axis lies on the plane; other
//             lines are free on the plane.
//   canClose  the end may snap back onto the start, which closes the line,
//             such as a drawn circle. Only a hand-drawn line can close, so
//             it never happens while hand wobble is 0.
//   curvePlane the plane { origin, normal } that a curved line lies on,
//             picked at pen-down, or null. It holds the start, and it shows
//             from the press. While hand wobble is above 0, the end follows
//             the pen on this plane once the pen path bends into a curve,
//             unless a locked axis keeps it on that axis. A loop lies on it,
//             and an open line lies on the plane that holds both ends and
//             turns least away from it.
export function createLineDrag({ viewport, snapping, start, downAt, options = {}, facePlane = null, canClose = false, curvePlane = null }) {
  const axisNames = facePlane ? axesOnPlane(facePlane.normal) : AXIS_NAMES;
  const faceDrawingPlane = facePlane && drawingPlaneOnFace(facePlane, axisNames);
  const startNormal = curvePlane && new Vector3(...curvePlane.normal).normalize();
  // The normal of the plane that the curved line lies on. It changes only when
  // the end moves, so it stays put if the view turns after the pen lifts.
  let curveNormal = startNormal?.toArray() ?? null;
  const penScreens = [downAt];
  // The axis that auto direction chose, kept while the pen moves.
  let inferredAxis = null;
  let lastDirection = null;
  // Whether the end can follow the pen on the curve plane, as of the last move.
  let onCurvePlane = Boolean(curvePlane);
  // Whether the pen path has bent into a curve. Once it has, it stays a
  // curve for the rest of the drag, so the end does not jump back to an axis.
  let curved = false;
  // { ...snap result, axis, planeAxis } once the end has a good position.
  let end = null;

  // event: { screen, settings, keys: { shift } } from input/pointer.js.
  // Returns whether the end moved.
  function move(event) {
    addPenScreens(event.samples ?? [event.screen]);
    const direction = event.settings.lineDirection;
    if (direction !== lastDirection) inferredAxis = null;
    lastDirection = direction;
    onCurvePlane = Boolean(curvePlane) && event.settings.handWobble !== 0;
    curved = curved || (onCurvePlane && penPathBends());
    if (!end && screenDistance(event.screen, downAt) < START_MOVE_PIXELS) return false;
    const axis = curved && !LOCKED_DIRECTIONS.has(direction) ? null : axisFor(direction, event.screen);
    if (axis === undefined) return false;
    const planeAxis = facePlane ? null : drawingPlaneAxis(axis);
    const closing = canClose && event.settings.handWobble !== 0;
    const found = snapping.snap(event.screen, {
      ...options,
      closingPoint: closing ? { tag: start.point ?? null, position: start.position } : null,
      settings: event.settings,
      guide: guideFor(axis, planeAxis),
      noSnap: event.keys.shift,
      from: start.position,
      stayOnGuide: axis !== null && LOCKED_DIRECTIONS.has(direction),
      onPlane: facePlane,
    });
    if (!found) return false;
    const onStart = distance(found.position, start.position) < POINT_JOIN_DISTANCE;
    if (onStart && !(closing && found.snap === 'point')) return false;
    end = { ...found, axis, planeAxis, closed: onStart };
    if (curvePlane) curveNormal = curveNormalAtEnd();
    return true;
  }

  // An axis through the start, the chosen face's plane, the curve plane,
  // or the axis-aligned plane through the start.
  function guideFor(axis, planeAxis) {
    if (axis) return { origin: start.position, direction: AXES[axis] };
    if (facePlane) return { origin: facePlane.origin, normal: facePlane.normal };
    if (onCurvePlane) return { origin: curvePlane.origin, normal: curvePlane.normal };
    return { origin: start.position, normal: AXES[planeAxis] };
  }

  // Whether the pen path strays far enough from the straight screen line
  // between its first and last spots to count as a curve.
  function penPathBends() {
    const first = penScreens[0];
    const last = penScreens[penScreens.length - 1];
    const length = screenDistance(first, last);
    const stray = Math.max(0, ...penScreens.map((screen) => distanceToScreenSegment(screen, first, last)));
    return stray >= CURVE_BEND_PIXELS && stray >= length * CURVE_BEND_SHARE;
  }

  // A replayed event repeats its spot, which the pen path does not need twice.
  function addPenScreens(screens) {
    for (const screen of screens) {
      const last = penScreens[penScreens.length - 1];
      if (screen[0] !== last[0] || screen[1] !== last[1]) penScreens.push(screen);
    }
  }

  // 'x', 'y' or 'z' for a line along an axis, null for a free line, and
  // undefined while auto direction cannot tell yet. On a face, an axis that
  // leaves the face gives a free line.
  function axisFor(direction, screen) {
    if (LOCKED_DIRECTIONS.has(direction)) return axisNames.includes(direction) ? direction : null;
    if (direction === 'free') return null;
    if (axisNames.length < AUTO_AXES_MINIMUM) return null;
    inferredAxis = inferAxis(screen) ?? inferredAxis;
    return inferredAxis ?? undefined;
  }

  // The axis whose direction on screen best matches the pen's drag from the
  // start, or null if the drag is still too short.
  function inferAxis(screen) {
    const startScreen = viewport.toScreen(start.position);
    if (!startScreen || screenDistance(screen, startScreen) < START_MOVE_PIXELS) return null;
    const drag = new Vector3(screen[0] - startScreen[0], screen[1] - startScreen[1], 0).normalize();
    const probe = viewport.pixelSizeAt(start.position) * AXIS_PROBE_PIXELS;
    const scores = Object.fromEntries(axisNames.map((axis) => [axis, axisScore(axis, drag, startScreen, probe)]));
    const best = axisNames.reduce((winner, axis) => (scores[axis] > scores[winner] ? axis : winner));
    if (inferredAxis && scores[inferredAxis] > scores[best] - AXIS_STICKINESS) return inferredAxis;
    return best;
  }

  function axisScore(axis, drag, startScreen, probe) {
    const stepScreen = viewport.toScreen(new Vector3(...start.position).addScaledVector(new Vector3(...AXES[axis]), probe).toArray());
    if (!stepScreen) return 0;
    const step = new Vector3(stepScreen[0] - startScreen[0], stepScreen[1] - startScreen[1], 0);
    if (step.length() < PARALLEL_SINE) return 0;
    return Math.abs(drag.dot(step.normalize()));
  }

  // The axis-aligned plane that faces the camera most and holds the line's
  // axis, named by its normal axis.
  function drawingPlaneAxis(axis) {
    const view = viewport.viewDirectionAt(start.position);
    const choices = AXIS_NAMES.filter((name) => name !== axis);
    return choices.reduce((best, name) => (Math.abs(view[AXIS_NAMES.indexOf(name)]) > Math.abs(view[AXIS_NAMES.indexOf(best)]) ? name : best));
  }

  // The drawing plane for the feedback: the line, the plane's normal and two
  // directions across it, and the axis the line slides along (the rail). A
  // curved line shows the plane it will land on from the press, before
  // it has an end.
  function plane() {
    if (!end && !curvePlane) return null;
    const rail = end?.axis && end.snap !== 'point' ? end.axis : null;
    return {
      start: start.position,
      end: end?.position ?? start.position,
      ...(faceDrawingPlane ?? (curvePlane ? curveDrawingPlane(rail) : axisDrawingPlane(end.closed ? facingAxis() : end.planeAxis))),
      rail,
      railDirection: rail ? AXES[rail] : null,
    };
  }

  // The normal of the curve plane, or of the plane that holds both ends and
  // turns least away from it. On a face the end is on the curve plane already.
  // A line straight away from the camera has no such plane.
  function curveNormalAtEnd() {
    if (end.closed || facePlane) return startNormal.toArray();
    const startVector = new Vector3(...start.position);
    const chord = new Vector3(...end.position).sub(startVector);
    return (openPathNormal(startNormal.toArray(), startVector, chord) ?? startNormal).toArray();
  }

  // The plane a curved line lands on. Its grid follows the rail when there is
  // one.
  function curveDrawingPlane(rail) {
    const frame = planeFrame(curveNormal, start.position, rail ? AXES[rail] : null);
    return { normal: frame.normal, u: frame.u, v: frame.v };
  }

  // The pen path as world points for a drawn line from start to end, with
  // its plane's normal, or null for a straight line. The path lies on a plane
  // that holds the line and faces the camera, or, when `planeNormal` is
  // given, on the plane that holds the line and turns least away from the
  // plane with that normal. lineDrawing.js passes its curve plane's normal,
  // so a wobble that starts on a face stays on it. It is stretched so its
  // two ends land on the line's ends, and its side offsets scale by
  // `handWobble`. A closed line lies on `planeNormal`'s plane or on the axis
  // plane that faces the camera most, through the start. It keeps the pen's
  // size, and only moves so the pen's first spot lands on the start.
  function strokePath(handWobble, planeNormal = null) {
    if (!end || handWobble === 0 || penScreens.length < STROKE_SAMPLE_MINIMUM) return null;
    if (end.closed) return closedPath(planeNormal);
    const startVector = new Vector3(...start.position);
    const chord = new Vector3(...end.position).sub(startVector);
    const normal = openPathNormal(planeNormal, startVector, chord);
    if (!normal) return null;
    const onPlane = penOnPlane(normal, startVector);
    if (onPlane.length < STROKE_SAMPLE_MINIMUM) return null;
    const penStart = onPlane[0];
    const penChord = onPlane[onPlane.length - 1].clone().sub(penStart);
    if (penChord.length() < POINT_JOIN_DISTANCE) return null;
    const penSide = new Vector3().crossVectors(normal, penChord).normalize();
    const lineSide = new Vector3().crossVectors(normal, chord).normalize();
    const points = onPlane.slice(1, -1).map((spot) => {
      const offset = spot.clone().sub(penStart);
      const t = offset.dot(penChord) / penChord.lengthSq();
      const side = (offset.dot(penSide) / penChord.length()) * handWobble;
      return startVector.clone().addScaledVector(chord, t).addScaledVector(lineSide, side * chord.length()).toArray();
    });
    return { points, normal: normal.toArray() };
  }

  function closedPath(planeNormal) {
    const startVector = new Vector3(...start.position);
    const normal = new Vector3(...(planeNormal ?? AXES[facingAxis()])).normalize();
    const onPlane = penOnPlane(normal, startVector);
    if (onPlane.length < STROKE_SAMPLE_MINIMUM) return null;
    const shift = startVector.clone().sub(onPlane[0]);
    const points = onPlane.slice(1, -1).map((spot) => spot.clone().add(shift).toArray());
    return { points, normal: normal.toArray() };
  }

  // The axis whose plane faces the camera most at the start, named by its
  // normal axis.
  function facingAxis() {
    const view = viewport.viewDirectionAt(start.position);
    return AXIS_NAMES.reduce((best, name, index) => (Math.abs(view[index]) > Math.abs(view[AXIS_NAMES.indexOf(best)]) ? name : best));
  }

  // The normal of an open line's plane: the plane that holds the line and
  // turns least away from `planeNormal`'s plane, or faces the camera most
  // when there is no such normal or it runs along the line.
  function openPathNormal(planeNormal, startVector, chord) {
    return (planeNormal && acrossLine(new Vector3(...planeNormal), chord)) ?? facingNormal(startVector, chord);
  }

  // The normal of the plane that holds the line and faces the camera most.
  function facingNormal(startVector, chord) {
    const middle = startVector.clone().addScaledVector(chord, 1 / 2).toArray();
    return acrossLine(new Vector3(...viewport.viewDirectionAt(middle)), chord);
  }

  // The part of `direction` across the line, as a unit vector, or null when
  // the direction runs along the line.
  function acrossLine(direction, chord) {
    const along = chord.clone().normalize();
    const normal = direction.addScaledVector(along, -direction.dot(along));
    return normal.length() < PARALLEL_SINE ? null : normal.normalize();
  }

  // Each pen spot where its ray meets the plane through `origin`.
  function penOnPlane(normal, origin) {
    const spots = [];
    for (const screen of penScreens) {
      const ray = viewport.rayAt(screen);
      const direction = new Vector3(...ray.direction);
      const facing = normal.dot(direction);
      if (Math.abs(facing) < PARALLEL_SINE) continue;
      const rayOrigin = new Vector3(...ray.origin);
      spots.push(rayOrigin.clone().addScaledVector(direction, origin.clone().sub(rayOrigin).dot(normal) / facing));
    }
    return spots;
  }

  // The raw pen path as world points, so it draws over the exact spots the
  // pen went. A hand-drawn line's ink lies on its curve plane, so it stays
  // where the line lands if the view turns. Other ink lies on the plane
  // through the start that faces the camera.
  function inkPath() {
    const normal = startNormal ?? new Vector3(...viewport.viewDirectionAt(start.position));
    return penOnPlane(normal, new Vector3(...start.position)).map((spot) => spot.toArray());
  }

  return {
    start,
    facePlane,
    curvePlane,
    get curveNormal() {
      return curveNormal;
    },
    get end() {
      return end;
    },
    move,
    plane,
    strokePath,
    inkPath,
  };
}

// The axes that lie on a plane with this normal, such as X and Z on a
// face that looks up.
function axesOnPlane(normal) {
  const unitNormal = new Vector3(...normal).normalize();
  return AXIS_NAMES.filter((name) => Math.abs(unitNormal.dot(new Vector3(...AXES[name]))) < PARALLEL_SINE);
}

// The drawing plane named by its normal axis, with the other two axes
// across it.
function axisDrawingPlane(planeAxis) {
  const across = AXIS_NAMES.filter((name) => name !== planeAxis);
  return { normal: AXES[planeAxis], u: AXES[across[0]], v: AXES[across[1]] };
}

// The drawing plane on a face: its normal, and directions across it that
// follow an axis on the face when there is one.
function drawingPlaneOnFace(facePlane, axisNames) {
  const frame = planeFrame(facePlane.normal, facePlane.origin, axisNames.length ? AXES[axisNames[0]] : null);
  return { normal: frame.normal, u: frame.u, v: frame.v };
}

// The pixels from a screen spot to the screen segment from `first` to `last`.
function distanceToScreenSegment(screen, first, last) {
  const along = [last[0] - first[0], last[1] - first[1]];
  const lengthSquared = along[0] * along[0] + along[1] * along[1];
  const share = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((screen[0] - first[0]) * along[0] + (screen[1] - first[1]) * along[1]) / lengthSquared));
  return screenDistance(screen, [first[0] + along[0] * share, first[1] + along[1] * share]);
}
