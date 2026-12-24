// The library panel: a narrow column on the right edge with one picture
// (tile) per saved shape, and the save frame that takes the picture. Tap a
// tile to add its shape to the scene. Each tile has buttons to rename and
// delete it. The tile list and its actions are
// plain logic in createTileList; createLibraryPanel puts them on screen.
//
// Saving (⌘S or "Save to library") does not open a dialog. It puts the
// session's save frame up: a square over the middle of the view, with a
// small bar for the name. Only the objects the tile will hold show, the
// grid and the tool marks hide, and a plain drag turns the view, so the user
// lines up the picture. The document stays whole the whole time.
import { errorText } from '../core/statusText.js';
import { readScene } from '../format/sceneFormat.js';
import { createScene } from '../doc/scene.js';
import { Box3, Vector3 } from 'three';
import { COMMANDS } from './commands.js';

// The save frame's square, in CSS pixels: half the shorter side of the view,
// never under FRAME_SMALLEST, and raised a little above the middle so the
// name bar fits under it. The bar sits BAR_GAP under the square.
const FRAME_SHARE = 0.5;
const FRAME_SMALLEST = 160;
const FRAME_RAISE = 24;
const BAR_GAP = 12;

const NAME_MAX_LENGTH = 60;
const DEFAULT_NAME_START = 'Shape';

// A tile that would land within OVERLAP_MARGIN meters of the scene goes to
// its right instead, BESIDE_GAP meters past it, as in the old app.
const OVERLAP_MARGIN = 0.25;
const BESIDE_GAP = 1;
const NO_OFFSET = Object.freeze([0, 0, 0]);
const AXES = Object.freeze([0, 1, 2]);

// The class each save frame button gets in style.css, by command name.
const FRAME_BUTTON_CLASSES = Object.freeze({ saveTile: 'sf-save', closeSaveFrame: 'sf-cancel' });

const HINT =
  'Turn, slide and zoom the view until the picture in the square looks right. Drag turns it, Shift-drag slides it.';

// --- plain logic, for Node tests --------------------------------------------------

// The save frame's square { x, y, size } in CSS pixels from the view's top left.
export function saveFrameSquare({ width, height }) {
  const size = Math.round(Math.max(FRAME_SMALLEST, Math.min(width, height) * FRAME_SHARE));
  return { x: Math.round((width - size) / 2), y: Math.round((height - size) / 2 - FRAME_RAISE), size };
}

// "Shape 3": the first number past the tile count that no tile uses yet.
export function defaultTileName(tiles) {
  const taken = new Set(tiles.map((tile) => tile.name.toLowerCase()));
  let number = tiles.length + 1;
  while (taken.has(`${DEFAULT_NAME_START} ${number}`.toLowerCase())) number += 1;
  return `${DEFAULT_NAME_START} ${number}`;
}

// The tiles whose name holds the search text, in any case.
export function tilesMatching(tiles, search) {
  const wanted = search.trim().toLowerCase();
  return tiles.filter((tile) => tile.name.toLowerCase().includes(wanted));
}

// The box around every point of a scene from doc/scene.js, in world space:
// { min, max }, or null for a scene with no points.
export function worldBox(scene) {
  const box = new Box3();
  for (const object of scene.objects()) {
    if (object.shape === null) continue;
    const shape = scene.shape(object.shape);
    const { toWorld } = scene.space(object.id);
    for (const point of shape.points()) box.expandByPoint(new Vector3(...toWorld(shape.pointPosition(point.id))));
  }
  return box.isEmpty() ? null : { min: box.min.toArray(), max: box.max.toArray() };
}

// The offset for a new tile: none if it lands clear of the scene, else to
// the right of it by whole meters, so its points stay on the grid.
export function besideOffset(sceneBox, tileBox) {
  if (!sceneBox || !tileBox || !boxesNear(sceneBox, tileBox)) return NO_OFFSET;
  return [Math.ceil(sceneBox.max[0] + BESIDE_GAP - tileBox.min[0]), 0, 0];
}

function boxesNear(first, second) {
  return AXES.every((axis) => first.min[axis] <= second.max[axis] + OVERLAP_MARGIN && second.min[axis] <= first.max[axis] + OVERLAP_MARGIN);
}

// The tile list and what the user does with it. Each action resolves to the
// message for the status line.
//
// needs:
//   library      { list(), rename(id, name), delete(id) } from
//                storage/libraryDB.js
//   fileActions  from app/fileActions.js: the save frame, saveTile, addTile
//   document     from app/document.js, to read the scene
//   session      from app/session.js, for the save frame and the selection
export function createTileList({ library, fileActions, document, session }) {
  // Every tile, newest first, as the library last gave them.
  let tiles = [];

  async function load() {
    tiles = await library.list();
  }

  // Puts the save frame up around the objects that hold the selection, as
  // the old app saved only the selected shape, or around every object when
  // nothing is selected. Returns a message when there is nothing to save,
  // or null.
  function startSaveFrame() {
    if (!document.scene.objects().length) return errorText('There is nothing to save yet. Draw a shape first.');
    const selectedObjectIds = [...new Set(session.selection.map((tag) => tag.objectId))];
    fileActions.startSaveFrame(selectedObjectIds.length ? selectedObjectIds : undefined);
    return null;
  }

  // Saves the frame as a tile. An empty name gets the default one.
  // Resolves to { message, saved }.
  async function saveTile({ name, thumb }) {
    const message = await fileActions.saveTile({ name: name.trim() || defaultTileName(tiles), thumb });
    // The file actions close the frame only once the tile is stored.
    const saved = session.saveFrame === null;
    if (saved) await load();
    return { message, saved };
  }

  // Adds the tile's objects to the scene as one undo step, beside what is
  // there. An open save frame closes first, so the user sees the result.
  async function addTile(tileId) {
    if (session.saveFrame) fileActions.cancelSaveFrame();
    const tile = tiles.find((item) => item.id === tileId);
    return fileActions.addTile(tileId, tile ? tileOffset(tile.file) : NO_OFFSET);
  }

  // A tile the reader refuses gets no offset; addTile then says why.
  function tileOffset(file) {
    try {
      return besideOffset(worldBox(document.scene), worldBox(createScene(readScene(file).model)));
    } catch {
      return NO_OFFSET;
    }
  }

  async function deleteTile(tileId) {
    const tile = tiles.find((item) => item.id === tileId);
    const name = tile?.name ?? 'the shape';
    try {
      await library.delete(tileId);
    } catch (error) {
      return errorText(`Could not delete ${name} from the library: ${error.message}`);
    }
    tiles = tiles.filter((item) => item.id !== tileId);
    return `Deleted ${name} from the library.`;
  }

  // Gives the tile a new name, with the spaces at its ends trimmed. An empty
  // name is refused, and so the tile keeps its old name, as it does when the
  // library fails. Two tiles may share a name, as tiles go by id. Resolves to
  // the message for the status line, or null when the name did not change.
  async function renameTile(tileId, newName) {
    const tile = tiles.find((item) => item.id === tileId);
    if (!tile) return errorText('That shape is no longer in the library.');
    const name = newName.trim();
    if (!name) return errorText(`A shape needs a name, so ${tile.name} keeps its name.`);
    if (name === tile.name) return null;
    let renamed;
    try {
      renamed = await library.rename(tileId, name);
    } catch (error) {
      return errorText(`Could not rename ${tile.name}: ${error.message}`);
    }
    tiles = tiles.map((item) => (item.id === tileId ? renamed : item));
    return `Renamed ${tile.name} to ${name}.`;
  }

  return {
    get tiles() {
      return tiles;
    },
    load,
    startSaveFrame,
    saveTile,
    addTile,
    renameTile,
    deleteTile,
    defaultName: () => defaultTileName(tiles),
  };
}

// --- on screen ------------------------------------------------------------------

// needs:
//   page         the DOM document
//   view         the window, for resizes
//   frameAfter   the element the save frame goes after, so the panels stay
//                on top of the dimmed area
//   tileList     from createTileList
//   session      from app/session.js, for the save frame
//   prefs        { load(), save(values) } from storage/prefs.js, for
//                whether the column is open
//   viewSize     returns the view's { width, height } in CSS pixels
//   takePicture  takes the library picture of a square, from view/stage.js
//   onCommand    runs a command from ui/commands.js by name
//   showMessage  shows a message in the status line
export function createLibraryPanel({ page, view, frameAfter, tileList, session, prefs, viewSize, takePicture, onCommand, showMessage }) {
  const column = make('aside');
  column.id = 'library';
  const closeButton = make('button', 'lib-close', '›');
  closeButton.title = 'Hide the library';
  const head = make('div', 'lib-head');
  head.append(make('span', 'lib-title', 'Library'), closeButton);
  const search = make('input', 'lib-search');
  Object.assign(search, { name: 'library-search', type: 'search', placeholder: 'Search by name', spellcheck: false });
  search.title = 'Show only the shapes whose name has this text';
  const list = make('div', 'lib-list');
  column.append(head, search, list);
  const tab = make('button', '', 'Library');
  tab.id = 'libraryTab';
  tab.title = 'Show the library of saved shapes';
  page.body.append(column, tab);

  const frame = saveFrameElements();
  frameAfter.after(frame.holder);
  // Whether the frame is on screen, to tell when the session's frame opens.
  let frameShown = false;
  // The list could not be read, so it shows that instead of tiles.
  let loadFailed = false;

  function make(tag, className, text) {
    const made = page.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  }

  // --- the column -------------------------------------------------------------

  function setOpen(open) {
    page.body.classList.toggle('library-open', open);
    prefs.save({ open });
  }

  function renderList() {
    if (loadFailed) {
      list.replaceChildren(make('div', 'lib-empty', 'The library could not be opened in this browser.'));
      return;
    }
    const shown = tilesMatching(tileList.tiles, search.value);
    list.replaceChildren(...shown.map(tileElement));
    if (shown.length) return;
    const emptyText = tileList.tiles.length
      ? 'No saved shape has that name.'
      : 'No saved shapes yet. Press ⌘S, or use "Save to library" at the bottom of the menu.';
    list.append(make('div', 'lib-empty', emptyText));
  }

  function tileElement(tile) {
    const holder = make('div', 'lib-tile');
    holder.title = `Tap to add "${tile.name}" to the scene`;
    const picture = make('img');
    Object.assign(picture, { src: tile.thumb, alt: '', draggable: false });
    const name = make('div', 'lib-name', tile.name);
    const renameButton = make('button', 'lib-ren', '✎');
    renameButton.title = 'Rename this shape';
    const deleteButton = make('button', 'lib-del', '×');
    deleteButton.title = 'Delete this shape from the library';
    holder.append(picture, name, renameButton, deleteButton);
    holder.addEventListener('click', () => {
      if (!holder.classList.contains('confirm') && !holder.classList.contains('renaming')) addTile(tile.id);
    });
    renameButton.addEventListener('click', (event) => {
      event.stopPropagation();
      startRename(holder, name, tile);
    });
    deleteButton.addEventListener('click', (event) => {
      event.stopPropagation();
      askDelete(holder, tile);
    });
    return holder;
  }

  // Renaming turns the tile's name into a text box. Enter, or leaving the
  // box, keeps the new name, and Esc puts the old one back. The box keeps
  // Enter and Esc to itself, so they do not also save a tile in an open save
  // frame or select nothing. Other keys type, as in any text box.
  function startRename(holder, nameElement, tile) {
    holder.classList.add('renaming');
    const box = make('input', 'lib-rename');
    Object.assign(box, { name: 'tile-name', type: 'text', value: tile.name, maxLength: NAME_MAX_LENGTH, spellcheck: false });
    box.title = 'The new name. Press Enter to keep it, or Esc to go back.';
    nameElement.replaceWith(box);
    let finished = false;
    const finish = (keep) => {
      if (finished) return;
      finished = true;
      if (keep) renameTile(tile.id, box.value);
      else renderList();
    };
    box.addEventListener('keydown', (event) => {
      // Enter while a typing helper is still choosing letters is the helper's.
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === 'Enter');
    });
    box.addEventListener('blur', () => finish(true));
    box.addEventListener('click', (event) => event.stopPropagation());
    box.focus();
    box.select();
    return box;
  }

  // Deleting asks first, inside the tile itself.
  function askDelete(holder, tile) {
    holder.classList.add('confirm');
    const box = make('div', 'lib-confirm');
    const yes = make('button', 'danger', 'Delete');
    yes.title = 'Delete it from the library. This cannot be undone.';
    const no = make('button', '', 'Keep');
    no.title = 'Keep the shape';
    const row = make('div', 'lib-confirm-row');
    row.append(yes, no);
    box.append(make('div', '', `Delete "${tile.name}"?`), row);
    holder.append(box);
    no.addEventListener('click', (event) => {
      event.stopPropagation();
      box.remove();
      holder.classList.remove('confirm');
    });
    yes.addEventListener('click', (event) => {
      event.stopPropagation();
      deleteTile(tile.id);
    });
  }

  async function addTile(tileId) {
    const message = await tileList.addTile(tileId);
    showMessage(message);
    return message;
  }

  async function deleteTile(tileId) {
    const message = await tileList.deleteTile(tileId);
    renderList();
    showMessage(message);
    return message;
  }

  // A failed or refused rename shows the old name again.
  async function renameTile(tileId, name) {
    const message = await tileList.renameTile(tileId, name);
    renderList();
    if (message) showMessage(message);
    return message;
  }

  // --- the save frame ---------------------------------------------------------

  function saveFrameElements() {
    const holder = make('div');
    holder.id = 'saveFrame';
    holder.hidden = true;
    const box = make('div', 'sf-box');
    const bar = make('div', 'sf-bar');
    const name = make('input', 'sf-name');
    Object.assign(name, { name: 'shape-name', type: 'text', maxLength: NAME_MAX_LENGTH, spellcheck: false });
    name.title = 'The name the shape gets in the library';
    const row = make('div', 'sf-row');
    row.append(name, ...COMMANDS.filter((command) => command.group === 'saveFrame').map(frameButton));
    bar.append(make('div', 'sf-hint', HINT), row);
    holder.append(box, bar);
    return { holder, box, bar, name };
  }

  function frameButton(command) {
    const button = make('button', FRAME_BUTTON_CLASSES[command.name], command.label);
    button.title = command.tooltip;
    button.addEventListener('click', () => onCommand(command.name));
    return button;
  }

  function placeFrame() {
    const { x, y, size } = saveFrameSquare(viewSize());
    Object.assign(frame.box.style, { left: `${x}px`, top: `${y}px`, width: `${size}px`, height: `${size}px` });
    Object.assign(frame.bar.style, { left: `${x + size / 2}px`, top: `${y + size + BAR_GAP}px` });
  }

  function showFrame() {
    frameShown = true;
    frame.name.value = tileList.defaultName();
    frame.holder.hidden = false;
    page.body.classList.add('saving');
    placeFrame();
    frame.name.focus();
    frame.name.select();
  }

  function hideFrame() {
    frameShown = false;
    frame.holder.hidden = true;
    page.body.classList.remove('saving');
    if (page.activeElement === frame.name) frame.name.blur();
  }

  // ⌘S and "Save to library": put the frame up, or save when it is up.
  function saveToLibrary() {
    if (session.saveFrame) return saveTile();
    const message = tileList.startSaveFrame();
    if (message) showMessage(message);
    return message;
  }

  // Enter and the frame's Save button. Does nothing while no frame is up.
  async function saveTile() {
    if (!session.saveFrame) return null;
    const thumb = takePicture(saveFrameSquare(viewSize()));
    const { message, saved } = await tileList.saveTile({ name: frame.name.value, thumb });
    if (saved) {
      search.value = '';
      renderList();
      setOpen(true);
      list.scrollTop = 0;
    }
    showMessage(message);
    return message;
  }

  // After each session change: the frame on screen follows the session's.
  function sync() {
    const frameUp = session.saveFrame !== null;
    if (frameUp && !frameShown) showFrame();
    else if (!frameUp && frameShown) hideFrame();
  }

  // --- start-up ---------------------------------------------------------------

  closeButton.addEventListener('click', () => {
    setOpen(false);
    closeButton.blur();
  });
  tab.addEventListener('click', () => {
    setOpen(true);
    tab.blur();
  });
  search.addEventListener('input', renderList);
  view.addEventListener('resize', () => frameShown && placeFrame());
  page.body.classList.toggle('library-open', prefs.load().open === true);
  // The list opens the database, so start-up does not wait for it.
  const loaded = tileList.load().then(
    () => renderList(),
    () => {
      loadFailed = true;
      renderList();
    },
  );
  sync();

  return {
    sync,
    saveToLibrary,
    saveTile,
    addTile,
    renameTile,
    deleteTile,
    loaded,
    get tiles() {
      return tileList.tiles;
    },
  };
}
