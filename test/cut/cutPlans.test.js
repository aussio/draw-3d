// The cut plans list: it waits for Manifold, and it keeps a plan while the
// shape and the cut lines near it stay the same.
import { describe, expect, it } from 'vitest';
import { createCutPlans } from '../../src/cut/cutPlans.js';
import { STROKE_SEGMENTS, boxDocument, cutPlansFor, loadManifold } from './cutHelpers.js';

const ACROSS_TOP = { a: [0.5, -0.5, 1], b: [0.5, 1.5, 1] };
// A cut line nowhere near the box.
const FAR_AWAY = { a: [10, 10, 10], b: [11, 10, 10] };
// A line across the top with one bend, so its number of pieces matters.
const BENT_ACROSS_TOP = { a: [0.4, 0, 1], b: [0.4, 1, 1], curve: { type: 'path', n: [0, 0, 1], points: [[0.3, 0.2]] } };
const MORE_SEGMENTS = 2 * STROKE_SEGMENTS;
const MOVED_CORNER = [1.1, 1, 1];

function addCutLine(document, cutLine) {
  document.edit('Cut line', (scene, cuts) => cuts.push(structuredClone(cutLine)));
}

describe('createCutPlans', () => {
  it('has no plans while Manifold loads, and finds them once it has', async () => {
    const document = boxDocument();
    addCutLine(document, ACROSS_TOP);
    const cutPlans = createCutPlans({ doc: document, loadManifold, strokeSegments: () => STROKE_SEGMENTS });
    expect(cutPlans.current()).toEqual({ plans: [], problem: null, loading: true });
    const found = await cutPlans.find();
    expect(found.loading).toBe(false);
    expect(found.plans).toHaveLength(1);
    expect(found.plans[0].cutLineIndexes).toEqual([0]);
  });

  it('gives no plans when there are no cut lines', async () => {
    const found = await cutPlansFor(boxDocument()).find();
    expect(found).toEqual({ plans: [], problem: null, loading: false });
  });

  it('reuses a plan while the shape and the cut lines near it stay the same', async () => {
    const document = boxDocument();
    addCutLine(document, ACROSS_TOP);
    const cutPlans = cutPlansFor(document);
    const [first] = (await cutPlans.find()).plans;
    expect(cutPlans.current().plans[0]).toBe(first);
    // A cut line far from the box does not touch the box's plan.
    addCutLine(document, FAR_AWAY);
    expect(cutPlans.current().plans[0]).toBe(first);
    // A change to the shape raises its version, so the plan is found again.
    document.edit('Move', (scene) => {
      const shape = scene.shapes()[0];
      const corner = shape.points().find((point) => point.position.every((value) => value === 1));
      shape.movePoint(corner.id, MOVED_CORNER);
    });
    const [after] = cutPlans.current().plans;
    expect(after).not.toBe(first);
    expect(after.cutLineIndexes).toEqual([0]);
  });

  it('finds the plan again when the number of pieces of a drawn line changes', async () => {
    const document = boxDocument();
    addCutLine(document, BENT_ACROSS_TOP);
    let segments = STROKE_SEGMENTS;
    const cutPlans = cutPlansFor(document, () => segments);
    const [first] = (await cutPlans.find()).plans;
    expect(first.strokeSegments).toBe(STROKE_SEGMENTS);
    segments = MORE_SEGMENTS;
    const [second] = cutPlans.current().plans;
    expect(second).not.toBe(first);
    expect(second.strokeSegments).toBe(MORE_SEGMENTS);
    expect(second.removedVolume).not.toBe(first.removedVolume);
    expect(cutPlans.current().plans[0]).toBe(second);
  });
});
