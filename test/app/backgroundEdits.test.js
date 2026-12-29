// Edits that a worker makes: one undo step, no other change until they end,
// and nothing changed when they stop.
import { describe, expect, it } from 'vitest';
import { createBackgroundEdits } from '../../src/app/backgroundEdits.js';
import { createDocument } from '../../src/app/document.js';
import { createWorkerJobs } from '../../src/app/workerJobs.js';
import { drawLine } from '../../src/modeling/edits.js';
import { startNodeWorker } from './nodeWorker.js';

const SHORT_LIMIT = 100;
const CUT_LINE = Object.freeze({ a: [0, 0, 0], b: [1, 0, 0] });
const LINE = Object.freeze({ start: { position: [0, 0, 0] }, end: { position: [1, 0, 0] } });
const TEXTS = Object.freeze({ busy: 'Busy.', cancelled: 'Stopped.', timeLimit: 'Too long.', failed: 'Broken.' });

function setup(timeLimit) {
  const doc = createDocument();
  doc.edit('First line', (scene) => drawLine(scene, LINE));
  const running = [];
  const jobs = createWorkerJobs({ timeLimit, startWorker: () => startNodeWorker(new URL('./jobsWorker.js', import.meta.url)) });
  const edits = createBackgroundEdits({ document: doc, jobs, onRunning: () => running.push(edits.busyText) });
  const start = doc.toData();
  const run = (jobName, input = {}) => edits.run({ label: 'Slow edit', jobName, input, texts: TEXTS });
  return { doc, edits, running, start, run };
}

function expectNothingChanged({ doc, edits, start }, message) {
  expect(doc.toData()).toEqual(start);
  expect(doc.status.message).toBe(message);
  expect(doc.status.error).not.toBeNull();
  expect(edits.busyText).toBeNull();
  // The one step is still the first line, and the document takes edits again.
  doc.undo();
  expect(doc.status.message).toBe('Undo: First line');
  doc.redo();
  expect(doc.toData()).toEqual(start);
}

describe('createBackgroundEdits', () => {
  it('puts the result in as one undo step', async () => {
    const { doc, running, start, run } = setup();
    await run('addCutLine', { cutLine: CUT_LINE });
    expect(running).toEqual([TEXTS.busy, null]);
    expect(doc.toData()).toEqual({ ...start, cuts: [CUT_LINE] });
    expect(doc.status).toEqual({ message: 'Slow edit', error: null });
    doc.undo();
    expect(doc.toData()).toEqual(start);
  });

  it('lets nothing else change the document until it ends', async () => {
    const { doc, edits, start, run } = setup();
    const done = run('neverEnds');
    const tries = {
      edit: () => doc.edit('Edit', (scene, cuts) => cuts.push(CUT_LINE)),
      drag: () => {
        doc.begin('Drag');
        doc.update((scene, cuts) => cuts.push(CUT_LINE));
        doc.commit();
      },
      replace: () => doc.replace('Open', { model: { shapes: [], objects: [] } }),
      undo: () => doc.undo(),
      redo: () => doc.redo(),
    };
    for (const [name, change] of Object.entries(tries)) {
      expect(change(), name).toBeFalsy();
      expect(doc.toData(), name).toEqual(start);
      expect(doc.status.message, name).toBe(TEXTS.busy);
    }
    edits.cancel();
    await done;
  });

  it('drops a drag that was open when it starts', async () => {
    const { doc, start, run } = setup();
    doc.begin('Drag');
    doc.update((scene, cuts) => cuts.push(CUT_LINE));
    await run('addCutLine', { cutLine: CUT_LINE });
    expect(doc.toData()).toEqual({ ...start, cuts: [CUT_LINE] });
  });

  it('changes nothing when it is cancelled', async () => {
    const parts = setup();
    const done = parts.run('neverEnds');
    parts.edits.cancel();
    await done;
    expectNothingChanged(parts, TEXTS.cancelled);
  });

  it('changes nothing when it runs past the time limit', async () => {
    const parts = setup(SHORT_LIMIT);
    await parts.run('neverEnds');
    expectNothingChanged(parts, TEXTS.timeLimit);
  });

  it.each(['refuse', 'crash'])('changes nothing after the job %s', async (jobName) => {
    const parts = setup();
    await parts.run(jobName);
    expectNothingChanged(parts, TEXTS.failed);
  });
});
