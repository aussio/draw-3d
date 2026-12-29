// Finding and applying cuts in a real worker thread: the same result as the
// direct calls on the shapes from bug reports, and what happens to searches
// that are out of date, never end or lose their worker.
import { describe, expect, it, vi } from 'vitest';
import { createBackgroundEdits } from '../../src/app/backgroundEdits.js';
import { createDocument } from '../../src/app/document.js';
import { createWorkerJobs } from '../../src/app/workerJobs.js';
import { FAILED_MESSAGE, cutEdit } from '../../src/cut/apply.js';
import { APPLY_CUT, FIND_CUTS } from '../../src/cut/cutJobs.js';
import { createCutPlans } from '../../src/cut/cutPlans.js';
import { startNodeWorker } from '../app/nodeWorker.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { STROKE_SEGMENTS, boxDocument, cutPlansFor } from './cutHelpers.js';

const CUT_WORKER = new URL('./cutWorker.js', import.meta.url);
const JOBS_WORKER = new URL('../app/jobsWorker.js', import.meta.url);
const SHORT_LIMIT = 100;
// Time for a second search to start, if the cut plans were to start one.
const RETRY_WAIT = 3 * SHORT_LIMIT;
// The biggest shape takes a few seconds to cut.
const BIG_SHAPE_TIMEOUT = 30_000;
const ACROSS_TOP = Object.freeze({ a: [0.5, -0.5, 1], b: [0.5, 1.5, 1] });
const ACROSS_LEFT = Object.freeze({ a: [0.25, -0.5, 1], b: [0.25, 1.5, 1] });
const TEXTS = Object.freeze({ busy: 'Cutting.', cancelled: 'Stopped.', timeLimit: 'Too long.', failed: FAILED_MESSAGE });

function workerJobs(file, timeLimit) {
  return createWorkerJobs({ timeLimit, startWorker: () => startNodeWorker(file) });
}

function plansWith(document, jobs) {
  return createCutPlans({ doc: document, jobs, strokeSegments: () => STROKE_SEGMENTS });
}

function addCutLine(document, cutLine) {
  document.edit('Cut line', (scene, cuts) => cuts.push(structuredClone(cutLine)));
}

describe('a cut in a worker', () => {
  it.each(['cut-circle', 'cut-bent-face', 'cut-corner', 'cut-did-not-work', 'cut-not-work', 'corner-arch', 'thin-walls'])(
    'gives %s the same result as the direct calls',
    async (name) => {
      const { model, view } = readShapeFile(`bugs/${name}.json`);
      const direct = createDocument({ model, cuts: view.cuts });
      const inWorker = createDocument({ model, cuts: view.cuts });
      // Both run at the same time, because the worker is a thread of its own.
      const workerSearch = plansWith(inWorker, workerJobs(CUT_WORKER)).find();
      const directFound = await cutPlansFor(direct).find();
      const found = await workerSearch;
      expect(found).toEqual(directFound);
      if (!found.plans.length) return;
      const start = inWorker.toData();
      const edits = createBackgroundEdits({ document: inWorker, jobs: workerJobs(CUT_WORKER) });
      const workerEdit = edits.run({ label: 'Cut', jobName: APPLY_CUT, input: { plan: found.plans[0], cleanUp: true }, texts: TEXTS });
      direct.edit('Cut', cutEdit(directFound.plans[0], { cleanUp: true }));
      await workerEdit;
      expect(inWorker.toData()).toEqual(direct.toData());
      expect(inWorker.status).toEqual(direct.status);
      inWorker.undo();
      expect(inWorker.toData()).toEqual(start);
    },
    BIG_SHAPE_TIMEOUT,
  );
});

// Jobs whose answers the test gives by hand.
function handJobs() {
  const runs = [];
  return {
    runs,
    run: (name, input) => {
      const job = { name, input, cancel: vi.fn(() => job.answer({ stopped: 'cancelled' })) };
      job.result = new Promise((resolve) => (job.answer = resolve));
      runs.push(job);
      return job;
    },
  };
}

function answerWith(plan) {
  return { value: { plans: [plan], problem: null } };
}

describe('searches', () => {
  it('drops an answer for older cut lines and searches again', async () => {
    const document = boxDocument();
    const jobs = handJobs();
    const cutPlans = plansWith(document, jobs);
    addCutLine(document, ACROSS_TOP);
    expect(cutPlans.current().loading).toBe(true);
    addCutLine(document, ACROSS_LEFT);
    const found = cutPlans.find();
    expect(jobs.runs.map((job) => job.name)).toEqual([FIND_CUTS]);
    jobs.runs[0].answer(answerWith('old'));
    await vi.waitFor(() => expect(jobs.runs).toHaveLength(2));
    expect(cutPlans.current()).toEqual({ plans: [], problem: null, loading: true });
    expect(jobs.runs[1].input.cutLines).toHaveLength(2);
    jobs.runs[1].answer(answerWith('new'));
    expect((await found).plans).toEqual(['new']);
  });

  it('drops an answer for an older shape', async () => {
    const document = boxDocument();
    const jobs = handJobs();
    const cutPlans = plansWith(document, jobs);
    addCutLine(document, ACROSS_TOP);
    cutPlans.current();
    document.edit('Move', (scene) => scene.shapes()[0].movePoint(scene.shapes()[0].points()[0].id, [-1, 0, 0]));
    const found = cutPlans.find();
    jobs.runs[0].answer(answerWith('old'));
    await vi.waitFor(() => expect(jobs.runs).toHaveLength(2));
    jobs.runs[1].answer(answerWith('new'));
    expect((await found).plans).toEqual(['new']);
  });

  it('stops an old search that does not end, and then runs the new one', async () => {
    const document = boxDocument();
    const jobs = handJobs();
    const cutPlans = plansWith(document, jobs);
    addCutLine(document, ACROSS_TOP);
    cutPlans.current();
    addCutLine(document, ACROSS_LEFT);
    cutPlans.current();
    await vi.waitFor(() => expect(jobs.runs).toHaveLength(2), { timeout: 5_000 });
    expect(jobs.runs[0].cancel).toHaveBeenCalledTimes(1);
  });

  // The jobs worker does not know `findCuts`, so its own endless job stands in.
  function stuckJobs() {
    const jobs = workerJobs(JOBS_WORKER, SHORT_LIMIT);
    return { run: vi.fn(() => jobs.run('neverEnds')) };
  }

  it('says that a search which never ends took too long, and does not start it again', async () => {
    const document = boxDocument();
    const jobs = stuckJobs();
    const cutPlans = plansWith(document, jobs);
    addCutLine(document, ACROSS_TOP);
    const found = await cutPlans.find();
    expect(found).toMatchObject({ plans: [], loading: false });
    expect(found.problem).toContain('too long');
    await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT));
    expect(cutPlans.current()).toEqual(found);
    expect(jobs.run).toHaveBeenCalledTimes(1);
  });

  it('says that the cut did not work when the worker crashes', async () => {
    const document = boxDocument();
    const start = document.toData();
    const jobs = workerJobs(JOBS_WORKER);
    const cutPlans = plansWith(document, { run: () => jobs.run('crash') });
    addCutLine(document, ACROSS_TOP);
    expect(await cutPlans.find()).toEqual({ plans: [], problem: FAILED_MESSAGE, loading: false });
    expect(document.toData().model).toEqual(start.model);
  });
});
