// Jobs in a worker: a value comes back, and a job that is cancelled, never
// ends, fails or breaks its worker stops with a reason. The next job works
// after each of them. The workers here are real threads.
import { describe, expect, it } from 'vitest';
import { STOPPED, createWorkerJobs } from '../../src/app/workerJobs.js';
import { startNodeWorker } from './nodeWorker.js';

const WORKER_FILE = new URL('./jobsWorker.js', import.meta.url);
const MISSING_FILE = new URL('./noSuchWorker.js', import.meta.url);
// Long enough for a thread to start on a busy computer.
const LONG_LIMIT = 10_000;
const SHORT_LIMIT = 100;

function setup({ timeLimit = LONG_LIMIT, files = [WORKER_FILE] } = {}) {
  const started = [];
  const jobs = createWorkerJobs({
    timeLimit,
    startWorker: () => {
      const file = files[Math.min(started.length, files.length - 1)];
      started.push(file);
      return startNodeWorker(file);
    },
  });
  return { jobs, started };
}

async function expectStillWorks(jobs) {
  expect(await jobs.run('double', 21).result).toEqual({ value: 42 });
}

describe('createWorkerJobs', () => {
  it('gives the value of each job, all from one worker', async () => {
    const { jobs, started } = setup();
    await expectStillWorks(jobs);
    await expectStillWorks(jobs);
    expect(started).toHaveLength(1);
  });

  it('cancels a job that never ends, and the next job works', async () => {
    const { jobs, started } = setup();
    const job = jobs.run('neverEnds');
    job.cancel();
    expect(await job.result).toEqual({ stopped: STOPPED.cancelled });
    expect(started).toHaveLength(2);
    await expectStillWorks(jobs);
  });

  it('stops a job that never ends at the time limit', async () => {
    const { jobs, started } = setup({ timeLimit: SHORT_LIMIT });
    expect(await jobs.run('neverEnds').result).toEqual({ stopped: STOPPED.timeLimit });
    expect(started).toHaveLength(2);
  });

  it('leaves the next job alone when an old job is cancelled late', async () => {
    const { jobs } = setup();
    const old = jobs.run('double', 1);
    await old.result;
    const next = jobs.run('double', 2);
    old.cancel();
    expect(await next.result).toEqual({ value: 4 });
  });

  it('refuses a second job while one runs', () => {
    const { jobs } = setup();
    const job = jobs.run('neverEnds');
    expect(() => jobs.run('double', 1)).toThrow('still running');
    job.cancel();
  });

  it('gives the error of a job that throws, and keeps its worker', async () => {
    const { jobs, started } = setup();
    const outcome = await jobs.run('refuse').result;
    expect(outcome.stopped).toBe(STOPPED.failed);
    expect(outcome.error.message).toBe('no such luck');
    await expectStillWorks(jobs);
    expect(started).toHaveLength(1);
  });

  it('fails the job when the worker crashes, and starts a new worker for the next job', async () => {
    const { jobs, started } = setup();
    const outcome = await jobs.run('crash').result;
    expect(outcome.stopped).toBe(STOPPED.failed);
    expect(outcome.error.message).toBe('the thread broke');
    await expectStillWorks(jobs);
    expect(started).toHaveLength(2);
  });

  it('fails the job when the worker does not load, and tries again for the next job only', async () => {
    const { jobs, started } = setup({ files: [MISSING_FILE, WORKER_FILE] });
    expect((await jobs.run('double', 1).result).stopped).toBe(STOPPED.failed);
    expect(started).toHaveLength(1);
    await expectStillWorks(jobs);
  });

  it('fails the job when no worker can start or the input does not copy', async () => {
    const blocked = createWorkerJobs({
      startWorker: () => {
        throw new Error('workers are blocked');
      },
    });
    expect((await blocked.run('double', 1).result).error.message).toBe('workers are blocked');
    const { jobs } = setup();
    expect((await jobs.run('double', () => {}).result).stopped).toBe(STOPPED.failed);
    await expectStillWorks(jobs);
  });
});
