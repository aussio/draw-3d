// The app's start: makes every part, hands each one what it needs, and joins
// them with the few notices that pass between them. No part reaches for
// another on its own.
import { createDocument } from './app/document.js';
import { createFileActions } from './app/fileActions.js';
import { createSession } from './app/session.js';
import { createFileIO, readFile } from './storage/fileIO.js';
import { createLibraryDB } from './storage/libraryDB.js';
import { createPrefs } from './storage/prefs.js';
import { createMeshCache } from './mesh/meshCache.js';
import { createViewport } from './query/viewport.js';
import { createPicking } from './query/picking.js';
import { createSnapping } from './query/snapping.js';
import { createDrawTool } from './tools/drawTool.js';
import { readPalette } from './view/palette.js';
import { createStage } from './view/stage.js';
import { createSceneView } from './view/sceneView.js';
import { createOverlay } from './view/overlay.js';
import { createPointer } from './input/pointer.js';
import { command, findCommand, settingValueAfter } from './ui/commands.js';
import { createPanel } from './ui/panel.js';
import { createStatus, sceneCounts } from './ui/status.js';
import { createTooltips } from './ui/tooltips.js';
import { createDebug } from './debug.js';

// The cursor while Space is held, so the user sees that a drag turns the view.
const ORBIT_CURSOR = 'grab';

const page = globalThis.document;
const view = globalThis.window;

// --- the data and the files -----------------------------------------------------

const doc = createDocument();
const prefs = createPrefs();
const session = createSession({ prefs, document: doc });
const fileIO = createFileIO({ page });
// The library opens its database on first use. Nothing uses it until the
// library panel comes back.
const library = createLibraryDB();
const fileActions = createFileActions({ document: doc, session, fileIO, library });
const meshCache = createMeshCache({ shapeVersion: doc.shapeVersion });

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

// --- tools and input ------------------------------------------------------------

// Select, Move, Erase and Cut come back in later steps. Until then any
// other tool setting falls back to Draw. Every tool gets the same context.
const toolContext = { document: doc, session, viewport, picking, snapping };
const tools = { draw: createDrawTool(toolContext) };
let activeTool = null;

function currentTool() {
  const tool = tools[session.settings.tool] ?? tools.draw;
  if (tool !== activeTool) {
    activeTool?.stop?.();
    activeTool = tool;
    activeTool.start?.();
  }
  return activeTool;
}

// The view draws the tool's feedback each frame, so a tool call needs no
// extra step.
pointer = createPointer({ element: stage.canvas, view, currentTool, session, orbit: stage, afterToolCall: () => {} });

// --- the panel, the status line and the tooltips --------------------------------

const status = createStatus({ textElement: page.getElementById('statusText'), countsElement: page.getElementById('counts') });
const panelElement = page.getElementById('panel');
const panel = createPanel({ element: panelElement, page, session, onCommand: run, onSetting: changeSetting });
createTooltips({ panel: panelElement, page, view });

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
  saveFile: () => status.showMessage(fileActions.save()),
  openFile: () => openFile(),
  escape: () => pointer.escape(),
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
  keyEvent.preventDefault();
  run(row.name);
});

// --- notices between the parts --------------------------------------------------

doc.onChanged(() => {
  sceneView.rebuild();
  status.setCounts(sceneCounts(doc.scene, doc.cuts()));
  if (doc.status.message) status.showMessage(doc.status.message);
  pointer.replay();
});

// Show faces is the one setting the 3D scene is built from, so a change to
// it rebuilds the scene.
let shownFaces = session.settings.showFaces;
session.onChanged(() => {
  panel.sync();
  stage.setGridSize(session.settings.gridSize);
  if (session.settings.showFaces !== shownFaces) {
    shownFaces = session.settings.showFaces;
    sceneView.rebuild();
  }
  pointer.replay();
});

// Each frame, before the scene draws: grow the points near the pen, draw the
// tool's feedback, and show its status and cursor.
stage.onFrame(() => {
  const feedback = currentTool().feedback();
  sceneView.frame(pointer.hoverScreen);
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
status.setCounts(sceneCounts(doc.scene, doc.cuts()));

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

createDebug({ view, doc, session, fileActions, viewport, picking, snapping, currentTool, run, openText, ready: openStartScene() });
