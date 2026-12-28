// Where a line runs, as points: along its curve, in its own number of pieces,
// and round a loop.
import { describe, expect, it } from 'vitest';
import { entryPath, linePoints, loopPath } from '../../src/doc/linePath.js';
import { createShape } from '../../src/doc/shape.js';
import { sampleLines } from '../../src/mesh/meshing.js';

const A = [0, 0, 0];
const B = [2, 0, 0];
const C = [2, 2, 0];
const BEND = [1, 1, 0];
// From A to B through BEND. The two halves have the same length.
const BENT_CURVE = { type: 'path', n: [0, 0, 1], points: [[0.5, 0.5]] };

// A triangle with one bent line of 2 pieces.
function bentTriangle() {
  const shape = createShape({ id: 's1' });
  const [a, b, c] = [A, B, C].map((position) => shape.addPoint(position));
  const bent = shape.addEdge({ a, b, curve: BENT_CURVE, segments: 2 });
  const side = shape.addEdge({ a: b, b: c });
  const back = shape.addEdge({ a, b: c });
  return { shape, bent, loop: [bent, side, -back] };
}

describe('linePath', () => {
  it('follows the curve of a line, not the straight line between its ends', () => {
    const { shape, bent } = bentTriangle();
    expect(linePoints(shape, shape.edge(bent))).toEqual([A, BEND, B]);
  });

  it('gives a loop entry in the direction that the loop runs it', () => {
    const { shape, bent } = bentTriangle();
    expect(entryPath(shape, bent)).toEqual([A, BEND, B]);
    expect(entryPath(shape, -bent)).toEqual([B, BEND, A]);
  });

  it('gives each point of a loop once', () => {
    const { shape, loop } = bentTriangle();
    expect(loopPath(shape, loop)).toEqual([A, BEND, B, C]);
  });

  it('gives the same points from a table of sampled lines, and leaves the table as it was', () => {
    const { shape, bent, loop } = bentTriangle();
    const lineSamples = sampleLines(shape);
    expect(loopPath(shape, loop, lineSamples)).toEqual(loopPath(shape, loop));
    expect(entryPath(shape, -bent, lineSamples)).toEqual([B, BEND, A]);
    expect(lineSamples.get(bent)).toEqual([A, BEND, B]);
  });
});
