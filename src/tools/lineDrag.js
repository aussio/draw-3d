// A line drag: a fixed start and a snapped end. It picks the axis or the
// drawing plane the end moves along, keeps the pen path for the stroke, and
// gives the data the drawing plane needs. Draw uses it now; Cut and Move
// will pass their own snapping options.
import { Vector3 } from 'three';
import { PARALLEL_SINE, POINT_JOIN_DISTANCE } from '../core/tolerances.js';
import { screenDistance } from '../query/viewport.js';

// Screen pixels the pen must move before a drag counts, so a tap does not
// draw and the first direction is clear.
const START_MOVE_PIXELS = 6;
// In auto direction, a new axis must score this much better than the current
// one to take over, so the line does not flicker between two axes.
const AXIS_STICKINESS = 0.08;
// Screen pixels: how long a step along each axis is when the drag compares
// the pen's direction with the axes on screen.
const AXIS_PROBE_PIXELS = 50;
// A stroke needs the press, at least one pen spot between and the last spot.
const STROKE_SAMPLE_MINIMUM = 3;

export const AXES = Object.freeze({
  x: Object.freeze([1, 0, 0]),
  y: Object.freeze([0, 1, 0]),
  z: Object.freeze([0, 0, 1]),
});
const AXIS_NAMES = Object.keys(AXES);
const LOCKED_DIRECTIONS = new Set(AXIS_NAMES);

// needs:
//   viewport  from query/viewport.js
//   snapping  from query/snapping.js
//   start     the snap result where the line starts
//   downAt    the screen position where the pen went down
//   options   passed on to each snap call: { exclude, extraPoints, lines }
export function createLineDrag({ viewport, snapping, start, downAt, options = {} }) {
  const penScreens = [downAt];
  // The axis that auto direction chose, kept while the pen moves.
  let inferredAxis = null;
  let lastDirection = null;
  // { ...snap result, axis, planeAxis } once the end has a good position.
  let end = null;

  // event: { screen, settings, keys: { shift } } from input/pointer.js.
  // Returns whether the end moved.
  function move(event) {
    addPenScreens(event.samples ?? [event.screen]);
    const direction = event.settings.lineDirection;
    if (direction !== lastDirection) inferredAxis = null;
    lastDirection = direction;
    if (!end && screenDistance(event.screen, downAt) < START_MOVE_PIXELS) return false;
    const axis = axisFor(direction, event.screen);
    if (axis === undefined) return false;
    const planeAxis = drawingPlaneAxis(axis);
    const found = snapping.snap(event.screen, {
      ...options,
      settings: event.settings,
      guide: axis ? { origin: start.position, direction: AXES[axis] } : { origin: start.position, normal: AXES[planeAxis] },
      noSnap: event.keys.shift,
      from: start.position,
      stayOnGuide: LOCKED_DIRECTIONS.has(direction),
    });
    if (!found || distance(found.position, start.position) < POINT_JOIN_DISTANCE) return false;
    end = { ...found, axis, planeAxis };
    return true;
  }

  // A replayed event repeats its spot, which the pen path does not need twice.
  function addPenScreens(screens) {
    for (const screen of screens) {
      const last = penScreens[penScreens.length - 1];
      if (screen[0] !== last[0] || screen[1] !== last[1]) penScreens.push(screen);
    }
  }

  // 'x', 'y' or 'z' for a line along an axis, null for a free line, and
  // undefined while auto direction cannot tell yet.
  function axisFor(direction, screen) {
    if (LOCKED_DIRECTIONS.has(direction)) return direction;
    if (direction === 'free') return null;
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
    const scores = Object.fromEntries(AXIS_NAMES.map((axis) => [axis, axisScore(axis, drag, startScreen, probe)]));
    const best = AXIS_NAMES.reduce((winner, axis) => (scores[axis] > scores[winner] ? axis : winner));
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
  // directions across it, and the axis the line slides along (the rail).
  function plane() {
    if (!end) return null;
    const across = AXIS_NAMES.filter((name) => name !== end.planeAxis);
    const rail = end.axis && end.snap !== 'point' ? end.axis : null;
    return {
      start: start.position,
      end: end.position,
      normal: AXES[end.planeAxis],
      u: AXES[across[0]],
      v: AXES[across[1]],
      rail,
      railDirection: rail ? AXES[rail] : null,
    };
  }

  // The pen path as world points for a stroke from start to end, with its
  // stroke normal, or null for a straight line. The path lies on a plane
  // that holds the line and faces the camera, or on the plane with
  // `planeNormal` when one is given, as Cut does so a cut line's wobble
  // stays on its face. It is stretched so its two ends land on the line's
  // ends, and its side offsets scale by `handWobble`.
  function strokePath(handWobble, planeNormal = null) {
    if (!end || handWobble === 0 || penScreens.length < STROKE_SAMPLE_MINIMUM) return null;
    const startVector = new Vector3(...start.position);
    const chord = new Vector3(...end.position).sub(startVector);
    const normal = planeNormal ? acrossLine(new Vector3(...planeNormal), chord) : facingNormal(startVector, chord);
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

  // The raw pen path as world points on the plane through the start that
  // faces the camera, so it draws over the exact spots the pen went.
  function inkPath() {
    const normal = new Vector3(...viewport.viewDirectionAt(start.position));
    return penOnPlane(normal, new Vector3(...start.position)).map((spot) => spot.toArray());
  }

  return {
    start,
    get end() {
      return end;
    },
    move,
    plane,
    strokePath,
    inkPath,
  };
}

function distance(first, second) {
  return new Vector3(...first).distanceTo(new Vector3(...second));
}
