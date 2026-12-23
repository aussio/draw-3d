// The feedback that every tool with a line drag shows: the marker where the
// end snapped, and the status text with the direction, length and snap. Draw
// and Move share it, so the two read the same on screen.

// Lengths in the status line show this many decimals, as in the old app.
const LENGTH_DECIMALS = 2;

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

// A marker where the line starts or ends, and the dashed ring of a target
// that is close but not in reach yet. `snapped` is a snap result.
export function snapMarkers(snapped) {
  const markers = [];
  if (snapped.near) markers.push({ position: snapped.near.position, kind: 'near', radius: snapped.near.radius });
  if (snapped.snap) markers.push({ position: snapped.position, kind: 'snapped', label: SNAP_LABELS[snapped.snap] });
  else markers.push({ position: snapped.position, kind: 'free' });
  return markers;
}

// Whether the drag goes straight to a point, which only auto direction allows.
export function goesToPoint(end, lineDirection) {
  return end.snap === 'point' && lineDirection === 'auto';
}

// "<verb> along X · 1.00 long · on the grid", for a drag from `start` to the
// snapped `end` of a line drag.
export function dragStatus(verb, start, end, lineDirection) {
  const direction = goesToPoint(end, lineDirection) ? 'to a point' : end.axis ? `along ${end.axis.toUpperCase()}` : 'freely';
  const length = distance(start.position, end.position).toFixed(LENGTH_DECIMALS);
  return `${verb} ${direction} · ${length} long · ${SNAP_TEXTS[end.snap] ?? NO_SNAP_TEXT}`;
}

function distance(first, second) {
  return Math.hypot(...first.map((value, axis) => value - second[axis]));
}
