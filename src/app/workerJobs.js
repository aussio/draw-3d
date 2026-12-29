// Runs one job at a time in a worker, a second thread of the browser, so
// the page keeps drawing while the job runs. A job stops when it is
// cancelled or runs past the time limit. A thread that is busy cannot listen,
// so stopping a job ends its worker and starts a new one.

// A job that takes longer than this stops, in milliseconds.
export const JOB_TIME_LIMIT = 20_000;

// Why a job stopped before it gave a value.
export const STOPPED = Object.freeze({ cancelled: 'cancelled', timeLimit: 'timeLimit', failed: 'failed' });

// The page's side.
//   startWorker  () => a new Worker whose file calls `serveJobs`
//   timeLimit    in milliseconds, so tests can use a short one
export function createWorkerJobs({ startWorker, timeLimit = JOB_TIME_LIMIT }) {
  let worker = null;
  // Ends the running job with an outcome, or null when no job runs.
  let finishJob = null;

  // The worker starts before the first job, so what it loads is ready then.
  openWorker();

  // Runs the job `name` on a copy of `input`. `result` never rejects. It
  // resolves to { value }, or to { stopped, error } with a reason from
  // STOPPED. `cancel` does nothing once the job is over.
  function run(name, input) {
    if (finishJob) throw new Error(`a job is still running, so "${name}" cannot start`);
    let resolveResult;
    const result = new Promise((resolve) => (resolveResult = resolve));
    const timer = setTimeout(() => stop(STOPPED.timeLimit), timeLimit);
    const finish = (outcome) => {
      clearTimeout(timer);
      finishJob = null;
      resolveResult(outcome);
    };
    finishJob = finish;

    function stop(reason) {
      if (finishJob !== finish) return;
      closeWorker();
      finish({ stopped: reason });
      openWorker();
    }

    try {
      if (!worker) openWorker();
      worker?.postMessage({ name, input });
    } catch (error) {
      finish({ stopped: STOPPED.failed, error });
    }
    return { result, cancel: () => stop(STOPPED.cancelled) };
  }

  function openWorker() {
    let opened;
    try {
      opened = startWorker();
    } catch (error) {
      fail(error);
      return;
    }
    worker = opened;
    // A message can still arrive from a worker that was ended.
    const whileOpen = (listener) => (event) => {
      if (worker === opened) listener(event);
    };
    opened.addEventListener('message', whileOpen(({ data }) => finishJob?.(data)));
    const crashed = whileOpen((event) => {
      closeWorker();
      fail(event.error ?? new Error(event.message || 'the worker did not load or crashed'));
    });
    opened.addEventListener('error', crashed);
    opened.addEventListener('messageerror', crashed);
  }

  function closeWorker() {
    worker?.terminate();
    worker = null;
  }

  // The next job starts a new worker. Starting one here would go on forever
  // when the worker's file does not load.
  function fail(error) {
    finishJob?.({ stopped: STOPPED.failed, error });
  }

  return { run };
}

// The worker's side: answers each job with the handler of its name.
//   port      the worker's own global scope, or a stand-in with the same calls
//   handlers  { name: (input) => value or a promise of it }
export function serveJobs(port, handlers) {
  port.addEventListener('message', async ({ data: { name, input } }) => {
    let outcome;
    try {
      outcome = { value: await handlers[name](input) };
    } catch (error) {
      // Only plain errors are sure to copy to the page.
      outcome = { stopped: STOPPED.failed, error: new Error(error?.message ?? String(error)) };
    }
    port.postMessage(outcome);
  });
}
