// The app's start: makes every part, hands each one what it needs, and joins
// them with the few notices that pass between them. No part reaches for
// another on its own.
import Module from 'manifold-3d';
import manifoldWasmUrl from 'manifold-3d/manifold.wasm?url';
import { createDocument } from './app/document.js';
import { createFileActions } from './app/fileActions.js';
import { createSession } from './app/session.js';
import { createFileIO, readFile } from './storage/fileIO.js';
import { createLibraryDB } from './storage/libraryDB.js';
import { createPrefs } from './storage/prefs.js';
import { createMeshCache } from './mesh/meshCache.js';
import { createCutPlans } from './cut/cutPlans.js';
import { createViewport } from './query/viewport.js';
import { createPicking } from './query/picking.js';
import { createSnapping } from './query/snapping.js';
import { createDrawTool } from './tools/drawTool.js';
import { createCutTool } from './tools/cutTool.js';
import { readPalette } from './view/palette.js';
import { createStage } from './view/stage.js';
import { createSceneView } from './view/sceneView.js';
import { createOverlay } from './view/overlay.js';
import { createCutPreview } from './view/cutPreview.js';
import { createPointer, isTextField } from './input/pointer.js';
import { command, findCommand, settingValueAfter } from './ui/commands.js';
import { createLibraryPanel, createTileList } from './ui/libraryPanel.js';
import { createPanel } from './ui/panel.js';
import { createStatus, sceneCounts } from './ui/status.js';
import { createTooltips } from './ui/tooltips.js';
import { createDebug } from './debug.js';

// The cursor while Space is held, so the user sees that a drag turns the view.
const ORBIT_CURSOR = 'grab';
// Where the saved preferences keep whether the library column is open.
const LIBRARY_PREFS_KEY = 'lineCube.library';

// The tool while the library save frame is up: the pen draws nothing and
// leaves no marks, and a plain drag turns the view instead.
const FRAME_TOOL = Object.freeze({
  name: 'saveFrame',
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
const meshCache = createMeshCache({ shapeVersion: doc.shapeVersion });
const cutPlans = createCutPlans({ doc, loadManifold });

// Manifold, the solid math library Cut uses, loads its WebAssembly file
// from the address the build gives it.
async function loadManifold() {
  const wasm = await Module({ locateFile: () => manifoldWasmUrl });
  wasm.setup();
  return wasm;
}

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

// --- tools and input ------------------------------------------------------------

// Select, Move and Erase come back in a later step. Until then any other
// tool setting falls back to Draw. Every tool gets the same context; Cut
// also gets the cut plans.
const toolContext = { document: doc, session, viewport, picking, snapping };
const tools = { draw: createDrawTool(toolContext) };
tools.cut = createCutTool({ ...toolContext, cutPlans });
let activeTool = null;

function currentTool() {
  const tool = session.saveFrame ? FRAME_TOOL : (tools[session.settings.tool] ?? tools.draw);
  if (tool !== activeTool) {
    activeTool?.stop?.();
    activeTool = tool;
    activeTool.start?.();
  }
  return activeTool;
}

// While the save frame is up, a plain drag turns the view, as Space-drag does.
function updateOrbit() {
  stage.setOrbitEnabled(pointer.orbiting || session.saveFrame !== null);
}

// The view draws the tool's feedback each frame, so a tool call needs no
// extra step.
pointer = createPointer({ element: stage.canvas, view, currentTool, session, orbit: { setOrbitEnabled: updateOrbit }, afterToolCall: () => {} });

// --- the panel, the status line and the tooltips --------------------------------

const status = createStatus({ textElement: page.getElementById('statusText'), countsElement: page.getElementById('counts') });
const panelElement = page.getElementById('panel');
const panel = createPanel({ element: panelElement, page, session, onCommand: run, onSetting: changeSetting });
createTooltips({ panel: panelElement, page, view });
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

function changeSetting(name, value) {
  try {
    session.setSetting(name, value);
  } catch (error) {
    status.showMessage(error.message);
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
  escape: () => (session.saveFrame ? fileActions.cancelSaveFrame() : pointer.escape()),
};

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
  if (!row) return;
  // In a text box, most keys type. Escape also leaves the box.
  const typing = isTextField(keyEvent.target);
  if (typing && !row.whileTyping) return;
  if (typing && row.name === 'escape') keyEvent.target.blur();
  keyEvent.preventDefault();
  run(row.name);
});

// --- notices between the parts --------------------------------------------------

doc.onChanged(() => {
  sceneView.rebuild();
  cutPreview.rebuild();
  status.setCounts(sceneCounts(doc.scene, doc.cuts()));
  if (doc.status.message) status.showMessage(doc.status.message);
  pointer.replay();
});

// Show faces and the save frame decide what the 3D scene shows, so a
// change to either rebuilds it. While the frame is up, the grid and the
// axis lines hide and a plain drag turns the view.
let shownFaces = session.settings.showFaces;
let shownFrame = session.saveFrame;
session.onChanged(() => {
  panel.sync();
  libraryPanel.sync();
  stage.setGridSize(session.settings.gridSize);
  const frameChanged = session.saveFrame !== shownFrame;
  if (session.settings.showFaces !== shownFaces || frameChanged) {
    shownFaces = session.settings.showFaces;
    shownFrame = session.saveFrame;
    sceneView.rebuild();
  }
  if (frameChanged) {
    cutPreview.rebuild();
    stage.setHelpersVisible(session.saveFrame === null);
    updateOrbit();
  }
  pointer.replay();
});

// Each frame, before the scene draws: grow the points near the pen, draw the
// tool's feedback, and show its status and cursor.
stage.onFrame(() => {
  const feedback = currentTool().feedback();
  sceneView.frame(pointer.hoverScreen);
  cutPreview.frame(feedback.highlight ?? []);
  overlay.draw(feedback, { gridSize: session.settings.gridSize, hideMarkers: pointer.orbiting });
  status.setLiveText(feedback.status ?? '');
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

panel.sync();
sceneView.rebuild();
cutPreview.rebuild();
status.setCounts(sceneCounts(doc.scene, doc.cuts()));
// The cut plans wait for Manifold, so the preview draws again once it loads.
cutPlans.ready.then(() => {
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
    status.showMessage(`Could not open ${path}: ${error.message}`);
  }
}

createDebug({ view, doc, session, fileActions, libraryPanel, viewport, picking, snapping, cutPlans, currentTool, run, openText, ready: openStartScene() });
