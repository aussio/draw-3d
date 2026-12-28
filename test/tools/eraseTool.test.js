// The Erase tool: a tap or a scrub erases points and lines live, and the
// whole scrub is one undo step.
import { describe, expect, it } from 'vitest';
import { drawLine } from '../../src/modeling/edits.js';
import { createEraseTool } from '../../src/tools/eraseTool.js';
import { sceneCounts } from '../../src/ui/status.js';
import { dragBetween, penEvent, tapAt, toolSetup } from './toolSetup.js';

// Two lines side by side on the ground, away from everything else, so one
// scrub across the middle passes over both.
const PARALLEL_LINES = Object.freeze([
  [
    [3, 0, 0],
    [4, 0, 0],
  ],
  [
    [3, 0, 0.5],
    [4, 0, 0.5],
  ],
]);
const SCRUB_FROM = Object.freeze([3.5, 0, -0.25]);
const SCRUB_TO = Object.freeze([3.5, 0, 0.75]);

function withParallelLines(setup) {
  setup.doc.edit('Draw two lines', (scene) => {
    for (const [start, end] of PARALLEL_LINES) drawLine(scene, { objectId: 'o2', start: { position: start }, end: { position: end } });
  });
  return setup;
}

function counts(setup) {
  return sceneCounts(setup.doc.scene, setup.doc.cuts());
}

describe('erase tool', () => {
  it('erases two lines in one scrub as one undo step', () => {
    const setup = withParallelLines(toolSetup('box.json', createEraseTool));
    const before = counts(setup);
    dragBetween(setup, SCRUB_FROM, SCRUB_TO);
    expect(counts(setup)).toMatchObject({ lines: before.lines - 2, points: before.points - 4 });
    expect(setup.doc.status.message).toBe('Erase');
    setup.doc.undo();
    expect(counts(setup)).toEqual(before);
    expect(setup.doc.status.message).toBe('Undo: Erase');
  });

  it('erases while the pen is still down, before any step is recorded', () => {
    const setup = withParallelLines(toolSetup('box.json', createEraseTool));
    const before = counts(setup);
    dragBetween(setup, SCRUB_FROM, SCRUB_TO, { lift: false });
    expect(counts(setup).lines).toBe(before.lines - 2);
    expect(setup.doc.status.message).toBe('Draw two lines');
  });

  it('puts every erased line back and records no step on cancel', () => {
    const setup = withParallelLines(toolSetup('box.json', createEraseTool));
    const before = setup.doc.toData();
    dragBetween(setup, SCRUB_FROM, SCRUB_TO, { lift: false });
    setup.tool.cancel();
    setup.tool.up(penEvent(setup, setup.viewport.toScreen(SCRUB_TO), false));
    expect(setup.doc.toData()).toEqual(before);
    expect(setup.doc.status.message).toBe('Draw two lines');
  });

  it('erases a tapped point with its lines and their faces', () => {
    const setup = toolSetup('box.json', createEraseTool);
    tapAt(setup, [1, 1, 1]);
    expect(counts(setup)).toMatchObject({ points: 7, lines: 9, faces: 3 });
  });

  it('records no step for a tap on nothing', () => {
    const setup = toolSetup('box.json', createEraseTool);
    tapAt(setup, [3, 0, 3]);
    expect(setup.doc.canUndo).toBe(false);
  });

  it('marks the point under the pen while it hovers', () => {
    const setup = toolSetup('box.json', createEraseTool);
    setup.tool.move(penEvent(setup, setup.viewport.toScreen([1, 1, 1]), false));
    expect(setup.tool.feedback().markers).toEqual([{ position: [1, 1, 1], kind: 'snapped' }]);
  });
});
