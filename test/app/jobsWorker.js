// The worker file of the job tests: jobs that end, fail, crash or never end.
import { serveJobs } from '../../src/app/workerJobs.js';
import { nodeWorkerPort } from './nodeWorker.js';

serveJobs(nodeWorkerPort, {
  double: (number) => number * 2,
  refuse: () => {
    throw new Error('no such luck');
  },
  crash: () =>
    new Promise(() => {
      setTimeout(() => {
        throw new Error('the thread broke');
      });
    }),
  neverEnds: () => {
    for (;;);
  },
  addCutLine: ({ data, cutLine }) => ({ ...data, cuts: [...data.cuts, cutLine] }),
});
