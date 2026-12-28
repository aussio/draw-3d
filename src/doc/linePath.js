// Where a line of a shape runs, as points. The mesh, the face rules and Cut
// all read a line from here, so they agree on its place. The points follow
// the line's curve, in its own `segments` pieces. For a line that is not in a
// shape yet, use `curvePoints` in core/curves.js.
import { curvePoints } from '../core/curves.js';

// The points of a line from its point `a` to its point `b`.
export function linePoints(shape, edge) {
  return curvePoints(edge.curve, shape.pointPosition(edge.a), shape.pointPosition(edge.b), edge.segments);
}

// The points of one loop entry, in the direction that the loop runs it. Code
// that reads many loops can pass `lineSamples`, the shape's `sampleLines`
// table from mesh/meshing.js, so each line is worked out once.
export function entryPath(shape, entry, lineSamples = null) {
  const edgeId = Math.abs(entry);
  const points = lineSamples ? lineSamples.get(edgeId) : linePoints(shape, shape.edge(edgeId));
  return entry > 0 ? points : [...points].reverse();
}

// The points around a loop, each point once: an entry's last point starts
// the next entry, so it is left out.
export function loopPath(shape, loop, lineSamples = null) {
  return loop.flatMap((entry) => entryPath(shape, entry, lineSamples).slice(0, -1));
}
