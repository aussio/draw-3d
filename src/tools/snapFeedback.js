// The feedback that every tool with a line drag shows: the marker where the
// end snapped, and the status text with the direction, length and snap. Draw,
// Cut, Move and Extrude share it, so they read the same on screen.
//
// A tool whose line joins points of only one object passes `joins`:
//   { objectId, objectName(objectId) }
//   objectId    the object whose points the line joins, or null when it
//               joins none, as when no object is open
//   objectName  the name to show for a point of any other object
// A snap to a point of that object reads "point" in orange: the ends join.
// A snap to a point of another object reads "point · Table" in grey: the
// line only lines up with it. Without `joins`, every point joins.
import { distance } from '../core/planar.js';
import { objectName } from '../doc/scene.js';

// The feedback of a tool that shows nothing. Each tool changes only the parts
// it uses.
export const EMPTY_FEEDBACK = Object.freeze({ lines: [], plane: null, markers: [], highlight: [], status: '', cursor: 'default' });

// Lengths in the status line show this many decimals, as in the old app.
const LENGTH_DECIMALS = 2;

// The small label next to a snapped marker, by snap kind.
const SNAP_LABELS = Object.freeze({ point: 'point', grid: 'grid', align: 'level', line: 'on line', halfCircle: 'half circle', limit: 'limit' });
// The end of the status line, by snap kind.
const SNAP_TEXTS = Object.freeze({
  point: 'joined to a point',
  align: 'level with another point',
  grid: 'on the grid',
  line: 'on a line',
  halfCircle: 'a half circle',
  limit: 'stopped before another face',
});
const STEPS_TEXT = 'in steps of';
const PERCENT = 100;
const NO_SNAP_TEXT = 'no snapping';
// The label and status for a point of an object the line does not join.
const LINE_UP_JOINER = ' · ';
const LINE_UP_TEXT_START = 'lined up with a point of';
// The marker tone that the overlay draws in grey.
const LINE_UP_TONE = 'lineUp';

// The `joins` for a line that joins only points of one object of the scene
// (null for none).
export function joinsOnly(scene, objectId) {
  return { objectId, objectName: (otherId) => (scene.hasObject(otherId) ? objectName(scene.object(otherId)) : otherId) };
}

// A marker where the line starts or ends, and the dashed ring of a target
// that is close but not in reach yet. `snapped` is a snap result.
export function snapMarkers(snapped, joins = null) {
  const markers = [];
  if (snapped.near) markers.push({ position: snapped.near.position, kind: 'near', radius: snapped.near.radius });
  const owner = lineUpOwner(snapped, joins);
  if (owner !== null) markers.push({ position: snapped.position, kind: 'snapped', label: `${SNAP_LABELS.point}${LINE_UP_JOINER}${owner}`, tone: LINE_UP_TONE });
  else if (snapped.snap) markers.push({ position: snapped.position, kind: 'snapped', label: SNAP_LABELS[snapped.snap] });
  else markers.push({ position: snapped.position, kind: 'free' });
  return markers;
}

// The line from a snapped end to the point that it is level with, if any.
export function alignmentLines(end) {
  return end.alignedWith ? [{ points: [end.alignedWith, end.position], style: 'guide' }] : [];
}

// The name of the object whose point the snap only lines up with, or null
// when the snap is not to such a point.
function lineUpOwner(snapped, joins) {
  if (!joins || snapped.snap !== 'point' || !snapped.point) return null;
  if (snapped.point.objectId === joins.objectId) return null;
  return joins.objectName(snapped.point.objectId);
}

// Whether the drag goes straight to a point, which only auto direction allows.
export function goesToPoint(end, lineDirection) {
  return end.snap === 'point' && lineDirection === 'auto';
}

// "<verb> along X", "<verb> to a point" or "<verb> freely": the start of the
// status text for a tool that shows the line's direction.
export function directionText(verb, end, lineDirection) {
  if (goesToPoint(end, lineDirection)) return `${verb} to a point`;
  return end.axis ? `${verb} along ${end.axis.toUpperCase()}` : `${verb} freely`;
}

// "Resized to 80% · in steps of 10%". `scale` and `step` are shares of the size
// at the start, and `step` is null while the size runs smoothly.
export function resizeStatus(scale, step) {
  const percent = (share) => `${Math.round(share * PERCENT)}%`;
  return `Resized to ${percent(scale)} · ${stepText(step && percent(step))}`;
}

// "Tilted 30° along Y · in steps of 15°", in degrees. `step` is null while the
// tilt runs smoothly.
export function tiltStatus(degrees, axis, step) {
  return `Tilted ${Math.round(degrees)}° along ${axis.toUpperCase()} · ${stepText(step && `${step}°`)}`;
}

function stepText(step) {
  return step ? `${STEPS_TEXT} ${step}` : NO_SNAP_TEXT;
}

// "<lead> · 1.00 long · on the grid", for a drag from `start` to the snapped
// `end` of a line drag. `lead` is what the tool says first, `joins` is the
// same as for snapMarkers, and `measure` is what the length is, such as 'radius'.
export function dragStatus(lead, start, end, joins = null, measure = 'long') {
  const length = distance(start.position, end.position).toFixed(LENGTH_DECIMALS);
  const owner = lineUpOwner(end, joins);
  const snapText = owner !== null ? `${LINE_UP_TEXT_START} ${owner}` : (SNAP_TEXTS[end.snap] ?? NO_SNAP_TEXT);
  return `${lead} · ${length} ${measure} · ${snapText}`;
}
