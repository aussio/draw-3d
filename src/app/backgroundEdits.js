// Slow edits: a worker makes the change on a copy of the document while the
// page keeps drawing. The document takes no other change until the edit ends,
// so the result always fits the document it was made from.

// needs:
//   document   from app/document.js
//   jobs       from createWorkerJobs in app/workerJobs.js
//   onRunning  called with no arguments when an edit starts and when it ends
export function createBackgroundEdits({ document, jobs, onRunning = () => {} }) {
  // { busyText, cancel } of the edit that runs, or null.
  let running = null;
  let settled = Promise.resolve();

  // Starts one edit, which becomes one undo step with this label. The job
  // gets `input` and the document's `data`, and gives back the changed data.
  //   texts  the status text while it runs, `busy`, and one for each reason
  //          in STOPPED. A stopped edit changes nothing.
  // Resolves when the edit is over.
  function run(edit) {
    settled = runEdit(edit);
    return settled;
  }

  async function runEdit({ label, jobName, input, texts }) {
    const release = document.hold(texts.busy);
    let outcome;
    try {
      const job = jobs.run(jobName, { ...input, data: document.toData() });
      running = { busyText: texts.busy, cancel: job.cancel };
      onRunning();
      outcome = await job.result;
    } finally {
      running = null;
      release();
      onRunning();
    }
    if (outcome.stopped) {
      document.edit(label, () => {
        throw new Error(texts[outcome.stopped], { cause: outcome.error });
      });
    } else document.editWithData(label, outcome.value);
  }

  return {
    run,
    // Stops the edit that runs, if there is one.
    cancel: () => running?.cancel(),
    // What the status line says while an edit runs, or null when none does.
    get busyText() {
      return running?.busyText ?? null;
    },
    // Settles when the last edit that started is over.
    settled: () => settled,
  };
}
