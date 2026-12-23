// The browser check: runs in the app page through window.lineCube, on the
// scene that ?scene=<file> opened. It checks the counts against the file,
// draws a line, undoes and redoes it, erases it and undoes the erase, cuts
// a hole through a box of its own, saves and opens the saved text again,
// then saves a library tile, adds it and undoes it. Each step is one row in
// STEPS, so a later step adds a row. See README.md in this folder for how to
// run it. The library steps write to the page's own library, so run the
// check in a page with its own browser storage.

// The line the check draws, on the ground, in meters. It sits off to the
// side of every test shape and on grid points, so grid snapping keeps it.
const LINE_START = Object.freeze([2, 0, -2]);
const LINE_END = Object.freeze([3, 0, -2]);
// The drag passes through this many pen spots, so it looks like a real drag.
const DRAG_SPOTS = 12;
// The Erase scrub crosses the line at its middle, from one side to the other.
const ERASE_START = Object.freeze([2.5, 0, -2.25]);
const ERASE_END = Object.freeze([2.5, 0, -1.75]);

// The cut step adds box.json at this offset, clear of every test shape and
// of the line above, then draws a square of cut lines on its top face.
const CUT_BOX_FILE = '/test/shapes/box.json';
const CUT_BOX_OFFSET = Object.freeze([2, 0, -1.5]);
const CUT_SQUARE = Object.freeze([
  [2.25, 1, -1.25],
  [2.75, 1, -1.25],
  [2.75, 1, -0.75],
  [2.25, 1, -0.75],
]);
const CUT_SQUARE_MIDDLE = Object.freeze([2.5, 1, -1]);
// The cut makes a square tunnel: 8 more points, 12 more lines, 4 more faces.
const TUNNEL_GROWTH = Object.freeze({ points: 8, lines: 12, faces: 4 });
// Shift keeps the cut line ends where the pen is, so no grid or line pulls
// them off the square.
const NO_SNAP = Object.freeze({ shift: true });

// The steps in order. Each `run(check)` throws on a failure and may return a
// short note. A step with `skip` gives the reason it does not run yet.
export const STEPS = Object.freeze([
  { name: 'counts match the file', run: (check) => expectCounts(check, check.fileCounts) },
  { name: 'draw a line', run: drawLine },
  { name: 'undo the line', run: (check) => undoOrRedo(check, 'undo', check.fileCounts) },
  { name: 'redo the line', run: (check) => undoOrRedo(check, 'redo', check.drawnCounts) },
  { name: 'erase the line', run: eraseLine },
  { name: 'undo the erase', run: (check) => undoOrRedo(check, 'undo', check.drawnCounts) },
  { name: 'cut through a face', run: cutThroughFace },
  { name: 'save and open again', run: saveAndOpen },
  { name: 'open the save frame', run: openSaveFrame },
  { name: 'save a tile and list it', run: saveTile },
  { name: 'add the tile', run: addTile },
  { name: 'undo the tile', run: (check) => undoOrRedo(check, 'undo', check.drawnCounts) },
  { name: 'delete the tile', run: deleteTile },
]);

// Runs every step on the open scene. `fileText` is the text of the file
// that ?scene= opened. Returns { counts, steps: [{ name, result, note }] },
// where result is 'passed', 'failed' or 'skipped'. After a failed step the
// rest are skipped, because they build on it.
export async function runCheck(lineCube, fileText) {
  await lineCube.ready;
  const check = { lineCube, fileCounts: countsInFile(JSON.parse(fileText)), drawnCounts: null, tile: null };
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

// No object is open after a file opens, so the line makes a new object and
// opens it.
function drawLine(check) {
  const { lineCube } = check;
  const objectsBefore = lineCube.doc.scene.objects().map((object) => object.id);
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
  const openId = lineCube.session.openObjectId;
  if (openId === null || objectsBefore.includes(openId)) throw new Error(`the open object is ${openId}, expected the new line's object`);
  return feedback.status;
}

// Scrubs across the line with Erase, then goes back to Draw. The line was
// its own object, so erasing it leaves the counts in the file.
function eraseLine(check) {
  const { lineCube } = check;
  const start = lineCube.toScreen(ERASE_START);
  const end = lineCube.toScreen(ERASE_END);
  if (!start || !end) throw new Error('the erase spot is off screen');
  lineCube.run('eraseTool');
  lineCube.drag(spotsBetween(start, end));
  lineCube.run('drawTool');
  expectCounts(check, check.fileCounts);
  return lineCube.doc.status.message;
}

// Adds a box beside the scene, draws a square of cut lines on its top face
// with the Cut tool, taps the pink cut plan and checks the tunnel. Undo then
// takes back the cut, the cut lines and the box, so later steps see the
// drawn scene again.
async function cutThroughFace(check) {
  const { lineCube } = check;
  const before = lineCube.counts();
  const boxText = await (await fetch(CUT_BOX_FILE)).text();
  lineCube.fileActions.insertText(boxText, 'box.json', CUT_BOX_OFFSET);
  const withBox = lineCube.counts();
  lineCube.run('cutTool');
  try {
    CUT_SQUARE.forEach((corner, index) => lineCube.drag(dragSpots(lineCube, corner, CUT_SQUARE[(index + 1) % CUT_SQUARE.length]), NO_SNAP));
    expectCounts(check, { ...withBox, cutLines: before.cutLines + CUT_SQUARE.length });
    const { plans, problem } = await lineCube.cutPlans.find();
    if (!plans.length) throw new Error(`the cut lines give no cut plan: ${problem}`);
    const middle = lineCube.toScreen(CUT_SQUARE_MIDDLE);
    lineCube.drag([middle, middle]);
  } finally {
    lineCube.run('drawTool');
  }
  const cutCounts = {
    points: withBox.points + TUNNEL_GROWTH.points,
    lines: withBox.lines + TUNNEL_GROWTH.lines,
    faces: withBox.faces + TUNNEL_GROWTH.faces,
    cutLines: before.cutLines,
  };
  expectCounts(check, cutCounts);
  const message = lineCube.doc.status.message;
  // One undo each for the cut, the four cut lines and the added box.
  for (let step = 0; step < CUT_SQUARE.length + 2; step++) lineCube.run('undo');
  expectCounts(check, before);
  return `${message} ${JSON.stringify(cutCounts)}`;
}

// The pen spots of a drag from one world point to another, on screen.
function dragSpots(lineCube, from, to) {
  const start = lineCube.toScreen(from);
  const end = lineCube.toScreen(to);
  if (!start || !end) throw new Error(`the drag from ${from} to ${to} is off screen`);
  return spotsBetween(start, end);
}

// DRAG_SPOTS + 1 screen spots from start to end, evenly spaced.
function spotsBetween(start, end) {
  return Array.from({ length: DRAG_SPOTS + 1 }, (_, index) => {
    const share = index / DRAG_SPOTS;
    return [start[0] + (end[0] - start[0]) * share, start[1] + (end[1] - start[1]) * share];
  });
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

// ⌘S puts the frame up around every object. The document stays whole, so
// Save file (⇧⌘S) still writes the whole scene.
async function openSaveFrame(check) {
  const { lineCube } = check;
  const before = lineCube.sceneText();
  await lineCube.run('saveToLibrary');
  const frame = lineCube.session.saveFrame;
  const objectIds = lineCube.doc.scene.objects().map((object) => object.id);
  if (!frame || frame.objectIds.join() !== objectIds.join()) throw new Error(`the frame holds ${JSON.stringify(frame)}, expected ${objectIds}`);
  expectCounts(check, check.drawnCounts);
  if (lineCube.sceneText() !== before) throw new Error('the save frame changed the scene text');
  return `frame holds ${objectIds.join(', ')}`;
}

// Enter saves the tile with the default name and the picture in the frame.
async function saveTile(check) {
  const { lineCube } = check;
  await lineCube.libraryPanel.loaded;
  const tilesBefore = lineCube.libraryPanel.tiles.length;
  const message = await lineCube.run('saveTile');
  if (lineCube.session.saveFrame !== null) throw new Error(`the frame is still up: ${message}`);
  const [tile] = lineCube.libraryPanel.tiles;
  if (lineCube.libraryPanel.tiles.length !== tilesBefore + 1) throw new Error(`the list has ${lineCube.libraryPanel.tiles.length} tiles`);
  if (!tile.thumb.startsWith('data:image/')) throw new Error('the tile has no picture');
  const { cutLines, ...tileCounts } = countsInFile(JSON.parse(tile.file));
  const { cutLines: drawnCutLines, ...drawnCounts } = check.drawnCounts;
  if (JSON.stringify(tileCounts) !== JSON.stringify(drawnCounts) || cutLines) {
    throw new Error(`the tile holds ${JSON.stringify(tileCounts)} and ${cutLines} cut lines, expected ${JSON.stringify(drawnCounts)} and none`);
  }
  check.tile = tile;
  return message;
}

// Adding the tile copies every object beside the scene, and no cut lines.
// The tile comes in as its own closed objects: with an object open, that
// object stays open and gains nothing.
async function addTile(check) {
  const { lineCube } = check;
  const openId = lineCube.doc.scene.objects()[0].id;
  lineCube.session.setOpenObject(openId);
  const openPoints = lineCube.doc.scene.shapeOfObject(openId).points().length;
  const message = await lineCube.libraryPanel.addTile(check.tile.id);
  const drawn = check.drawnCounts;
  expectCounts(check, { points: drawn.points * 2, lines: drawn.lines * 2, faces: drawn.faces * 2, cutLines: drawn.cutLines });
  const stillOpen = lineCube.session.openObjectId;
  lineCube.session.setOpenObject(null);
  if (stillOpen !== openId) throw new Error(`the open object is ${stillOpen} after adding the tile, expected ${openId}`);
  if (lineCube.doc.scene.shapeOfObject(openId).points().length !== openPoints) throw new Error('the tile joined the open object');
  return message;
}

// Leaves the library as the check found it.
async function deleteTile(check) {
  const { libraryPanel } = check.lineCube;
  const message = await libraryPanel.deleteTile(check.tile.id);
  if (libraryPanel.tiles.some((tile) => tile.id === check.tile.id)) throw new Error('the tile is still in the list');
  return message;
}

// --- checks ---------------------------------------------------------------------

function expectCounts({ lineCube }, expected) {
  const actual = lineCube.counts();
  const wrong = Object.keys(expected).filter((name) => actual[name] !== expected[name]);
  if (wrong.length) throw new Error(`counts are ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  return JSON.stringify(actual);
}
