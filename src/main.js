// The app's start: makes every part, hands each one what it needs, and joins
// them with the few notices that pass between them. No part reaches for
// another on its own.
import { errorText } from './core/statusText.js';
import { boxCorners, worldBox } from './modeling/measure.js';
import { findOpenings } from './modeling/openings.js';
import { createBackgroundEdits } from './app/backgroundEdits.js';
import { createBreakWarning } from './app/breakWarning.js';
import { createDocument } from './app/document.js';
import { createFileActions } from './app/fileActions.js';
import { createObjectActions } from './app/objectActions.js';
import { createSession } from './app/session.js';
import { createWorkerJobs } from './app/workerJobs.js';
import { createFileIO, readFile } from './storage/fileIO.js';
import { createLibraryDB } from './storage/libraryDB.js';
import { createPrefs } from './storage/prefs.js';
import { createMeshCache } from './mesh/meshCache.js';
import { createCutPlans } from './cut/cutPlans.js';
import { createViewport } from './query/viewport.js';
import { createPicking } from './query/picking.js';
import { createSnapping } from './query/snapping.js';
import { createDrawTool } from './tools/drawTool.js';
import { createSelectTool } from './tools/selectTool.js';
import { createMoveTool } from './tools/moveTool.js';
import { createExtrudeTool } from './tools/extrudeTool.js';
import { createEraseTool } from './tools/eraseTool.js';
import { createCutTool } from './tools/cutTool.js';
import { readPalette } from './view/palette.js';
import { createStage } from './view/stage.js';
import { createSceneView } from './view/sceneView.js';
import { createOverlay } from './view/overlay.js';
import { createCutPreview } from './view/cutPreview.js';
import { createCleanUpPreview } from './view/cleanUpPreview.js';
import { createOpeningsView } from './view/openingsView.js';
import { createClipboard } from './input/clipboard.js';
import { createPointer, isTextField } from './input/pointer.js';
import { command, findCommand, settingValueAfter } from './ui/commands.js';
import { createLibraryPanel, createTileList } from './ui/libraryPanel.js';
import { createMenus } from './ui/menus.js';
import { createObjectBar } from './ui/objectBar.js';
import { createPreviewWatch } from './ui/previewWatch.js';
import { breakText, createStatus, openingsText, sceneCounts } from './ui/status.js';
import { createTooltips } from './ui/tooltips.js';
import { createDebug } from './debug.js';

// The cursor while Space is held, so the user sees that a drag turns the view.
const ORBIT_CURSOR = 'grab';
// Where the saved preferences keep whether the library column is open.
const LIBRARY_PREFS_KEY = 'lineCube.library';

// The tool while the library save frame is up or a background edit runs: the
// pen draws nothing and leaves no marks, and a plain drag turns the view instead.
const LOOK_TOOL = Object.freeze({
  name: 'look',
  down: () => {},
  move: () => {},
  up: () => {},
  cancel: () => {},
  feedback: () => Object.freeze({ lines: [], plane: null, markers: [], status: null, cursor: '' }),
});

const page = globalThis.document;
const view = globalThis.window;

// --- the data and the files -----------------------------------------------------

const doc = createDocument();
const prefs = createPrefs();
const session = createSession({ prefs, document: doc });
const fileIO = createFileIO({ page });
// The library opens its database on first use.
const library = createLibraryDB();
const fileActions = createFileActions({ document: doc, session, fileIO, library });
const objectActions = createObjectActions({ document: doc, session });
const meshCache = createMeshCache({ shapeVersion: doc.shapeVersion });
// The build finds each worker's file from this exact form.
const findJobs = createWorkerJobs({ startWorker: () => new Worker(new URL('./findWorker.js', import.meta.url), { type: 'module' }) });
const editJobs = createWorkerJobs({ startWorker: () => new Worker(new URL('./editWorker.js', import.meta.url), { type: 'module' }) });
const checkJobs = createWorkerJobs({ startWorker: () => new Worker(new URL('./checkWorker.js', import.meta.url), { type: 'module' }) });
const cutPlans = createCutPlans({ doc, jobs: findJobs, strokeSegments: () => session.settings.strokeSegments });
const backgroundEdits = createBackgroundEdits({ document: doc, jobs: editJobs, onRunning: updateRunning });
const breakWarning = createBreakWarning({ document: doc, jobs: checkJobs, onFound: updateOpenings });

// --- what is on screen ----------------------------------------------------------

const viewport = createViewport();
const picking = createPicking({ document: doc, meshCache, viewport });
const snapping = createSnapping({ picking, viewport });
const palette = readPalette(page.documentElement);
// The pointer replays its last move after the camera moves. The stage is
// made first, so it calls through this name, set below.
let pointer = null;
const appElement = page.getElementById('app');
const stage = createStage({
  container: appElement,
  view,
  palette,
  session,
  viewport,
  onCameraChange: () => pointer?.replay(),
});
const sceneView = createSceneView({ stage, palette, document: doc, session, meshCache, viewport });
// A flat canvas on top of the 3D view, for the pen ink and the markers.
const inkCanvas = page.createElement('canvas');
inkCanvas.id = 'ink';
appElement.append(inkCanvas);
const overlay = createOverlay({ stage, palette, viewport, canvas: inkCanvas, view });
const cutPreview = createCutPreview({ stage, palette, document: doc, session, cutPlans });
const cleanUpPreview = createCleanUpPreview({ stage, palette, document: doc, meshCache });
const openingsView = createOpeningsView({ stage, palette, document: doc });
const breaksView = createOpeningsView({ stage, palette, document: doc });

// --- tools and input ------------------------------------------------------------

// Every tool gets the same context; Cut also gets the cut plans and the
// background edits.
const toolContext = { document: doc, session, viewport, picking, snapping };
const tools = {
  draw: createDrawTool(toolContext),
  select: createSelectTool(toolContext),
  move: createMoveTool(toolContext),
  extrude: createExtrudeTool(toolContext),
  cut: createCutTool({ ...toolContext, cutPlans, backgroundEdits }),
  erase: createEraseTool(toolContext),
};
let activeTool = null;

// While this is true, a plain drag turns the view, as Space-drag does.
function onlyLooking() {
  return session.saveFrame !== null || backgroundEdits.busyText !== null;
}

function currentTool() {
  const tool = onlyLooking() ? LOOK_TOOL : (tools[session.settings.tool] ?? tools.draw);
  if (tool !== activeTool) {
    activeTool?.stop?.();
    activeTool = tool;
    activeTool.start?.();
  }
  return activeTool;
}

function updateOrbit() {
  stage.setOrbitEnabled(pointer.orbiting || onlyLooking());
}

// A drag that turned the view must not go on as a drag of the tool that
// comes back.
function updateRunning() {
  pointer.cancel();
  updateOrbit();
}

pointer = createPointer({ element: stage.canvas, view, currentTool, session, orbit: { setOrbitEnabled: updateOrbit } });

// --- the menus, the status line and the tooltips --------------------------------

const status = createStatus({
  barElement: page.getElementById('status'),
  textElement: page.getElementById('statusText'),
  countsElement: page.getElementById('counts'),
});
const menusElement = page.getElementById('menus');
const menus = createMenus({
  element: menusElement,
  page,
  view,
  session,
  targets: objectActions.targets,
  onCommand: run,
  onSetting: changeSetting,
});
createTooltips({ element: menusElement, page, view });
// While the pointer is over the Clean up button or the Clean up distance
// slider, or the slider moves, the scene shows what Clean up would change.
const previewWatch = createPreviewWatch({ element: menusElement, view });
const tileList = createTileList({ library, fileActions, document: doc, session });
const libraryPanel = createLibraryPanel({
  page,
  view,
  frameAfter: appElement,
  tileList,
  session,
  prefs: createPrefs({ key: LIBRARY_PREFS_KEY }),
  viewSize: () => stage.size,
  takePicture: stage.takePicture,
  onCommand: run,
  showMessage: status.showMessage,
});
const objectBar = createObjectBar({ page, parent: page.body, document: doc, session, viewport, onCommand: run });

function changeSetting(name, value) {
  try {
    session.setSetting(name, value);
  } catch (error) {
    status.showMessage(errorText(error.message));
  }
}

// --- commands -------------------------------------------------------------------

// What each command does, by name. A setting row with no entry here
// changes its setting.
const ACTIONS = {
  view3d: () => stage.setPreset('iso'),
  viewFront: () => stage.setPreset('front'),
  viewTop: () => stage.setPreset('top'),
  viewSide: () => stage.setPreset('side'),
  undo: () => {
    pointer.cancel();
    doc.undo();
  },
  redo: () => {
    pointer.cancel();
    doc.redo();
  },
  clear: () => {
    // The old app did nothing on an empty scene, so there is no empty undo step.
    if (!doc.scene.objects().length && !doc.cuts().length) return;
    pointer.cancel();
    doc.replace('Clear', { model: { shapes: [], objects: [] }, cuts: [] });
  },
  // The file always holds the whole document, even while the save frame
  // shows only part of it.
  saveFile: () => status.showMessage(fileActions.save()),
  openFile: () => openFile(),
  saveToLibrary: () => libraryPanel.saveToLibrary(),
  saveTile: () => libraryPanel.saveTile(),
  closeSaveFrame: () => fileActions.cancelSaveFrame(),
  escape: () => {
    if (backgroundEdits.busyText !== null) return backgroundEdits.cancel();
    return session.saveFrame ? fileActions.cancelSaveFrame() : pointer.escape();
  },
  // The object actions. Join, Separate, Clean up, Delete and Make new
  // object are edits, so the line or drag the pen is making stops first.
  done: () => status.showMessage(objectActions.done()),
  join: () => objectEdit(objectActions.join),
  separate: () => objectEdit(objectActions.separate),
  cleanUp: () => objectEdit(objectActions.cleanUp),
  deleteSelection: () => objectEdit(objectActions.deleteSelection),
  makeNewObject: () => objectEdit(objectActions.makeNewObject),
  // The buttons. The keys come in through the clipboard events below.
  copy: () => copyWithButton(),
  paste: () => pasteObjects(),
};

function objectEdit(action) {
  pointer.cancel();
  status.showMessage(action());
}

// Copies the objects and returns their text for the clipboard, or null.
function copyObjects() {
  const { text, message } = fileActions.copy();
  status.showMessage(message);
  return text;
}

// Pastes the clipboard's text, or the last copy when there is none given, and
// makes sure that the new objects are in view.
function pasteObjects(text) {
  objectEdit(() => {
    const { objectIds, message } = fileActions.paste(text);
    const box = worldBox(doc.scene, objectIds);
    if (box) stage.showPositions(boxCorners(box));
    return message;
  });
}

async function copyWithButton() {
  const text = copyObjects();
  if (text === null) return;
  try {
    await clipboard.write(text);
  } catch {
    status.showMessage(errorText('The browser blocked the clipboard, so only the Paste button in this window has this copy.'));
  }
}

const clipboard = createClipboard({ page, view, onCopy: copyObjects, onPaste: pasteObjects });

function run(name) {
  const row = command(name);
  if (ACTIONS[name]) return ACTIONS[name]();
  if (!row.setting) throw new Error(`command ${name} has no action`);
  if (row.setting === 'tool') pointer.cancel();
  return changeSetting(row.setting, settingValueAfter(row, session.settings[row.setting]));
}

async function openFile() {
  pointer.cancel();
  const message = await fileActions.open();
  if (message === null) return;
  stage.applySessionCamera();
  status.showMessage(message);
}

// Opens a scene file's text, as Open file does, and moves the camera to the
// file's view.
function openText(text, name) {
  pointer.cancel();
  const message = fileActions.openText(text, name);
  stage.applySessionCamera();
  status.showMessage(message);
  return message;
}

view.addEventListener('keydown', (keyEvent) => {
  // A focused list uses its own keys, as in the old app.
  if (keyEvent.target?.tagName === 'SELECT') return;
  const row = findCommand(keyEvent);
  if (!row || row.browserEvent) return;
  // In a text box, most keys type. Escape also leaves the box.
  const typing = isTextField(keyEvent.target);
  if (typing && !row.whileTyping) return;
  if (typing && row.name === 'escape') keyEvent.target.blur();
  keyEvent.preventDefault();
  run(row.name);
});

// --- notices between the parts --------------------------------------------------

// While Show openings is on, the scene draws the lines with 1 face and with
// 3 or more faces, and the status line counts them. They are found again
// only after a change to the document or to the switch, not each frame. They
// hide while the save frame is up, so the tile picture leaves them out. What
// the last edit broke hides then too, and leaves out the openings that
// already show.
function updateOpenings() {
  const framing = session.saveFrame !== null;
  const found = session.settings.showOpenings && !framing ? findOpenings(doc.scene) : null;
  openingsView.show(found);
  status.setSteadyText(found ? openingsText(found) : '');
  const broken = framing ? null : breakWarning.found;
  breaksView.show(found && broken ? { objects: broken.objects.map((object) => ({ ...object, openingLines: [] })) } : broken);
}

doc.onChanged(() => {
  sceneView.rebuild();
  cutPreview.rebuild();
  menus.sync();
  objectBar.sync();
  status.setCounts(sceneCounts(doc.scene, doc.cuts()));
  updateOpenings();
  // A status with an error comes from an edit that failed and was put back.
  if (doc.status.message) status.showMessage(doc.status.error ? errorText(doc.status.message) : doc.status.message);
  pointer.replay();
});

// Show faces, show lines, show points, the selection, the open object and the
// save frame decide what the 3D scene shows, so a change to any of them rebuilds it.
// While the frame is up, the grid and the axis lines hide and a plain drag turns the view.
let shownFaces = session.settings.showFaces;
let shownLines = session.settings.showLines;
let shownPoints = session.settings.showPoints;
let shownSelection = session.selection;
let shownFrame = session.saveFrame;
let shownOpenObject = session.openObjectId;
let shownOpenings = session.settings.showOpenings;
session.onChanged(() => {
  menus.sync();
  libraryPanel.sync();
  objectBar.sync();
  stage.setGridSize(session.settings.gridSize);
  const frameChanged = session.saveFrame !== shownFrame;
  const openChanged = session.openObjectId !== shownOpenObject;
  const facesChanged = session.settings.showFaces !== shownFaces;
  const linesChanged = session.settings.showLines !== shownLines;
  const pointsChanged = session.settings.showPoints !== shownPoints;
  if (facesChanged || linesChanged || pointsChanged || session.selection !== shownSelection || frameChanged || openChanged) {
    shownFaces = session.settings.showFaces;
    shownLines = session.settings.showLines;
    shownPoints = session.settings.showPoints;
    shownSelection = session.selection;
    shownFrame = session.saveFrame;
    shownOpenObject = session.openObjectId;
    sceneView.rebuild();
  }
  if (frameChanged || session.settings.showOpenings !== shownOpenings) {
    shownOpenings = session.settings.showOpenings;
    updateOpenings();
  }
  if (frameChanged) {
    cutPreview.rebuild();
    stage.setHelpersVisible(session.saveFrame === null);
    updateOrbit();
  }
  pointer.replay();
});

// Each frame, before the scene draws: give the tool the pen's moves, grow the
// points near the pen, draw the tool's feedback and the clean up preview, and
// show the status and cursor. The preview's text takes the place of the
// tool's while it shows.
stage.onFrame(() => {
  pointer.frame();
  const feedback = currentTool().feedback();
  const previewing = previewWatch.shown === 'cleanUp' && session.saveFrame === null;
  sceneView.frame(pointer.hoverScreen);
  cutPreview.frame(feedback.highlight ?? []);
  cleanUpPreview.show(previewing ? objectActions.cleanUpPreview() : null);
  cleanUpPreview.frame();
  openingsView.frame();
  breaksView.frame(breakWarning.opacity);
  objectBar.frame();
  overlay.draw(feedback, { gridSize: session.settings.gridSize, hideMarkers: pointer.orbiting });
  status.setLiveText(backgroundEdits.busyText ?? (previewing ? objectActions.cleanUpPreviewText() : (feedback.status ?? '')));
  status.setWarning(breakWarning.opacity > 0 ? breakText(breakWarning.found) : '');
  status.render();
  const cursor = pointer.orbiting ? ORBIT_CURSOR : (feedback.cursor ?? '');
  if (stage.canvas.style.cursor !== cursor) stage.canvas.style.cursor = cursor;
});

// --- dropping a file ------------------------------------------------------------

// A file dropped anywhere on the window is added to the scene. dragenter and
// dragleave fire for every element the file passes over, so a count says
// when the file really left the window.
let dragDepth = 0;
view.addEventListener('dragenter', (dragEvent) => {
  if (!dragEvent.dataTransfer?.types.includes('Files')) return;
  dragDepth += 1;
  page.body.classList.add('dropping');
});
view.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) page.body.classList.remove('dropping');
});
view.addEventListener('dragover', (dragEvent) => dragEvent.preventDefault());
view.addEventListener('drop', async (dragEvent) => {
  dragEvent.preventDefault();
  dragDepth = 0;
  page.body.classList.remove('dropping');
  const file = dragEvent.dataTransfer?.files[0];
  if (!file) return;
  pointer.cancel();
  const { name, text } = await readFile(file);
  status.showMessage(fileActions.insertText(text, name));
});

// --- start-up -------------------------------------------------------------------

menus.sync();
objectBar.sync();
sceneView.rebuild();
cutPreview.rebuild();
status.setCounts(sceneCounts(doc.scene, doc.cuts()));
updateOpenings();
// Cut plans come from a worker, so the preview draws again when they arrive.
cutPlans.onAnswer(() => {
  cutPreview.rebuild();
  pointer.replay();
});

// ?scene=<path>.json opens that file at start-up, as Open file does.
async function openStartScene() {
  const path = new URLSearchParams(view.location.search).get('scene');
  if (!path) return;
  try {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    openText(await response.text(), path.split('/').pop());
  } catch (error) {
    status.showMessage(errorText(`Could not open ${path}: ${error.message}`));
  }
}

createDebug({ view, doc, session, fileActions, objectActions, libraryPanel, viewport, picking, snapping, cutPlans, backgroundEdits, currentTool, run, openText, ready: openStartScene() });
