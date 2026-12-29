// Real threads for the tests. A Node worker has other calls than a browser
// worker, so these two give it the browser's calls.
import { Worker, parentPort } from 'node:worker_threads';

// A worker that runs the file at `url`.
export function startNodeWorker(url) {
  const worker = new Worker(url);
  // A failed test must not keep the thread, and so the test run, alive.
  worker.unref();
  return {
    postMessage: (message) => worker.postMessage(message),
    terminate: () => worker.terminate(),
    addEventListener: (type, listener) => worker.on(type, (value) => listener(type === 'message' ? { data: value } : { error: value })),
  };
}

// The worker's own side, for `serveJobs`.
export const nodeWorkerPort = Object.freeze({
  postMessage: (message) => parentPort.postMessage(message),
  addEventListener: (type, listener) => parentPort.on(type, (data) => listener({ data })),
});
