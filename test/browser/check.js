// The browser check: runs in the app page through window.lineCube, on the
// scene that ?scene=<file> opened. It checks the counts against the file,
// draws a line, undoes and redoes it, then saves and opens the saved text
// again. Each step is one row in STEPS, so a later step adds a row. See
// README.md in this folder for how to run it.

// The line the check draws, on the ground, in meters. It sits off to the
// side of every test shape and on grid points, so grid snapping keeps it.
const LINE_START = Object.freeze([2, 0, -2]);
const LINE_END = Object.freeze([3, 0, -2]);
// The drag passes through this many pen spots, so it looks like a real drag.
const DRAG_SPOTS = 12;

// The steps in order. Each `run(check)` throws on a failure and may return a
// short note. A step with `skip` gives the reason it does not run yet.
export const STEPS = Object.freeze([
  { name: 'counts match the file', run: (check) => expectCounts(check, check.fileCounts) },
  { name: 'draw a line', run: drawLine },
  { name: 'undo the line', run: (check) => undoOrRedo(check, 'undo', check.fileCounts) },
  { name: 'redo the line', run: (check) => undoOrRedo(check, 'redo', check.drawnCounts) },
  { name: 'erase the line', skip: 'the Erase tool comes back in step 8' },
  { name: 'cut through a face', skip: 'the Cut tool comes back in step 9' },
  { name: 'save and open again', run: saveAndOpen },
]);

// Runs every step on the open scene. `fileText` is the text of the file
// that ?scene= opened. Returns { counts, steps: [{ name, result, note }] },
// where result is 'passed', 'failed' or 'skipped'. After a failed step the
// rest are skipped, because they build on it.
export async function runCheck(lineCube, fileText) {
  await lineCube.ready;
  const check = { lineCube, fileCounts: countsInFile(JSON.parse(fileText)), drawnCounts: null };
  const steps = [];
  let failed = false;
  for (const step of STEPS) {
    if (step.skip || failed) {
      steps.push({ name: step.name, result: 'skipped', note: step.skip ?? 'an earlier step failed' });
      continue;
    }
    try {
      steps.push({ name: step.name, result: 'passed', note: (await step.run(check)) ?? '' });
    } catch (error) {
      failed = true;
      steps.push({ name: step.name, result: 'failed', note: error.message });
    }
  }
  return { counts: check.fileCounts, steps };
}

// Fetches the file named by ?scene= in the page, then runs the check.
export async function runCheckOnPage(lineCube, page = globalThis) {
  const path = new URLSearchParams(page.location.search).get('scene');
  if (!path) throw new Error('open the page with ?scene=<file>.json first');
  const response = await fetch(path);
  return runCheck(lineCube, await response.text());
}

// The counts the app should show for a scene file: each object counts its
// shape's points, lines and faces, the same way the status line counts.
export function countsInFile(file) {
  const shapes = new Map(file.model.shapes.map((shape) => [shape.id, shape]));
  const counts = { points: 0, lines: 0, faces: 0, cutLines: file.view?.cuts?.length ?? 0 };
  for (const object of file.model.objects) {
    const shape = shapes.get(object.shape);
    if (!shape) continue;
    counts.points += shape.points?.length ?? 0;
    counts.lines += shape.edges?.length ?? 0;
    counts.faces += shape.faces?.length ?? 0;
  }
  return counts;
}

// --- steps ----------------------------------------------------------------------

function drawLine(check) {
  const { lineCube } = check;
  const start = lineCube.toScreen(LINE_START);
  const end = lineCube.toScreen(LINE_END);
  if (!start || !end) throw new Error('the line spot is off screen');
  const spots = Array.from({ length: DRAG_SPOTS + 1 }, (_, index) => {
    const share = index / DRAG_SPOTS;
    return [start[0] + (end[0] - start[0]) * share, start[1] + (end[1] - start[1]) * share];
  });
  const feedback = lineCube.drag(spots);
  const before = check.fileCounts;
  check.drawnCounts = { ...before, points: before.points + 2, lines: before.lines + 1 };
  expectCounts(check, check.drawnCounts);
  return feedback.status;
}

function undoOrRedo(check, name, expected) {
  check.lineCube.run(name);
  expectCounts(check, expected);
  return check.lineCube.doc.status.message;
}

function saveAndOpen(check) {
  const { lineCube } = check;
  const text = lineCube.sceneText();
  const message = lineCube.openText(text, 'check.json');
  expectCounts(check, check.drawnCounts);
  const again = lineCube.sceneText();
  if (again !== text) throw new Error('saving the opened text gave different text');
  return message;
}

// --- checks ---------------------------------------------------------------------

function expectCounts({ lineCube }, expected) {
  const actual = lineCube.counts();
  const wrong = Object.keys(expected).filter((name) => actual[name] !== expected[name]);
  if (wrong.length) throw new Error(`counts are ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  return JSON.stringify(actual);
}
