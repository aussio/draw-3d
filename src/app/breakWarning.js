// The warning after an edit that broke a closed shape: what broke, and how
// strongly it shows. It fades out by itself. It only looks at the document
// after the edit, so no tool takes part and the edit always stays.

// A warning shows this long, in milliseconds, and then fades out.
export const WARNING_MILLISECONDS = 5000;
export const FADE_MILLISECONDS = 800;

// needs:
//   document  from app/document.js
//   jobs      from createWorkerJobs in app/workerJobs.js, with `findBreaks`
//             from modeling/breaks.js as a job. A large shape takes long
//             enough to check that the page would stutter.
//   onFound   called with no arguments when there is a new warning
//   clock     the time in milliseconds, so tests can set it
export function createBreakWarning({ document, jobs, onFound = () => {}, clock = () => performance.now() }) {
  // The document's `lastEdit` that the warning is about, or null.
  let edit = null;
  let found = null;
  let foundAt = 0;
  let cancel = () => {};

  // Any other change ends the warning about the edit before it. A notice with
  // the same edit is about something else, such as a refused change.
  document.onChanged(() => {
    if (document.lastEdit === edit) return;
    edit = document.lastEdit;
    found = null;
    cancel();
    if (edit?.before.length) check(edit);
  });

  async function check(checked) {
    const job = jobs.run('findBreaks', checked);
    cancel = job.cancel;
    const { value, error } = await job.result;
    if (error) console.warn('looking for what the edit broke failed', error);
    if (edit !== checked || !value?.length) return;
    found = Object.freeze({
      objects: value.flatMap(({ shapeId, ...broken }) => document.scene.objectsUsingShape(shapeId).map((objectId) => ({ objectId, ...broken }))),
    });
    foundAt = clock();
    onFound();
  }

  return {
    // What the last edit broke, or null: { objects: [{ objectId, openingLines,
    // crossings }] }, as in modeling/breaks.js.
    get found() {
      return found;
    },
    // From 1 while the warning shows to 0 when it is gone.
    get opacity() {
      if (!found) return 0;
      return Math.min(1, Math.max(0, 1 - (clock() - foundAt - WARNING_MILLISECONDS) / FADE_MILLISECONDS));
    },
  };
}
