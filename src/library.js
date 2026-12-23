import * as THREE from 'three';
import { Model } from './model.js';

// Shape library: a narrow column on the right edge with one picture (tile) per
// saved shape. Tap a tile to add that shape to the scene.
//
// Saving (⌘S or the "Save to library" button) does not open a dialog. It puts
// a square frame over the middle of the view, with a small bar for the name.
// The view still turns, slides and zooms, so you can line up the picture.
// The picture is what is inside the square, drawn with the scene's own lights
// and colors. Helpers (grid, axis lines, cut lines and so on) are hidden while
// the frame is up, so the view shows what the tile will look like.
//
// If the Select tool has a shape selected, only that shape is saved, and the
// rest of the scene is hidden while the frame is up.

const THUMB_SIZE = 384; // px, the saved picture is THUMB_SIZE x THUMB_SIZE
const OPEN_KEY = 'lineCube.libraryOpen';

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------
// The library only uses list(), add() and remove(), so the browser storage
// can later be swapped for files on disk (for the Mac app).
//   item: { id, name, thumb (image data URL), shape (Model snapshot JSON), savedAt (ISO date) }

export function createBrowserStore(dbName = 'line-cube', storeName = 'shapes') {
  let dbPromise = null;
  function db() {
    dbPromise ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(storeName, { keyPath: 'id', autoIncrement: true });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  async function run(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(storeName, mode);
      const req = fn(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  return {
    async list() {
      const all = await run('readonly', (s) => s.getAll());
      return all.sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1)); // newest first
    },
    async add(item) {
      const id = await run('readwrite', (s) => s.add(item));
      return { ...item, id };
    },
    async remove(id) {
      await run('readwrite', (s) => s.delete(id));
    },
  };
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

export function setupLibrary({
  renderer,
  scene,
  camera,
  controls,
  model,
  selectTool,
  content, // the groups that make up the shape (faces, lines, points); everything else is a helper
  pushUndo,
  rebuild,
  flash,
  store = createBrowserStore(),
}) {
  const canvas = renderer.domElement;
  const contentSet = new Set(content);
  let items = [];
  let framing = null; // while the save frame is up: { keep, selIds, data, hidden }

  // ---- the column ---------------------------------------------------------

  const lib = document.createElement('aside');
  lib.id = 'library';
  lib.innerHTML = `
    <div class="lib-head">
      <span class="lib-title">Library</span>
      <button class="lib-close" title="Hide the library">›</button>
    </div>
    <input class="lib-search" name="library-search" type="search" placeholder="Search by name" spellcheck="false"
      title="Show only the shapes whose name has this text" />
    <div class="lib-list"></div>`;
  const tab = document.createElement('button');
  tab.id = 'libraryTab';
  tab.textContent = 'Library';
  tab.title = 'Show the library of saved shapes';
  document.body.append(lib, tab);

  const list = lib.querySelector('.lib-list');
  const search = lib.querySelector('.lib-search');

  function setOpen(open) {
    document.body.classList.toggle('library-open', open);
    localStorage.setItem(OPEN_KEY, open ? '1' : '0');
  }
  setOpen(localStorage.getItem(OPEN_KEY) === '1');
  lib.querySelector('.lib-close').addEventListener('click', (ev) => {
    setOpen(false);
    ev.currentTarget.blur();
  });
  tab.addEventListener('click', () => {
    setOpen(true);
    tab.blur();
  });
  search.addEventListener('input', renderList);

  function renderList() {
    const q = search.value.trim().toLowerCase();
    const shown = items.filter((it) => it.name.toLowerCase().includes(q));
    list.replaceChildren(...shown.map(tile));
    if (!shown.length) {
      const empty = document.createElement('div');
      empty.className = 'lib-empty';
      empty.textContent = items.length
        ? 'No saved shape has that name.'
        : 'No saved shapes yet. Press ⌘S, or use "Save to library" at the bottom of the menu.';
      list.append(empty);
    }
  }

  function tile(item) {
    const t = document.createElement('div');
    t.className = 'lib-tile';
    t.title = `Tap to add "${item.name}" to the scene`;
    const img = document.createElement('img');
    img.src = item.thumb;
    img.alt = '';
    img.draggable = false;
    const name = document.createElement('div');
    name.className = 'lib-name';
    name.textContent = item.name;
    const del = document.createElement('button');
    del.className = 'lib-del';
    del.textContent = '×';
    del.title = 'Delete this shape from the library';
    t.append(img, name, del);

    t.addEventListener('click', () => {
      if (!t.classList.contains('confirm')) addToScene(item);
    });
    del.addEventListener('click', (ev) => {
      ev.stopPropagation();
      askDelete(t, item);
    });
    return t;
  }

  // Deleting asks first, inside the tile itself.
  function askDelete(t, item) {
    t.classList.add('confirm');
    const box = document.createElement('div');
    box.className = 'lib-confirm';
    const text = document.createElement('div');
    text.textContent = `Delete "${item.name}"?`;
    const yes = document.createElement('button');
    yes.className = 'danger';
    yes.textContent = 'Delete';
    yes.title = 'Delete it from the library. This cannot be undone.';
    const no = document.createElement('button');
    no.textContent = 'Keep';
    no.title = 'Keep the shape';
    const row = document.createElement('div');
    row.className = 'lib-confirm-row';
    row.append(yes, no);
    box.append(text, row);
    t.append(box);
    no.addEventListener('click', (ev) => {
      ev.stopPropagation();
      box.remove();
      t.classList.remove('confirm');
    });
    yes.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      try {
        await store.remove(item.id);
        items = items.filter((it) => it.id !== item.id);
        renderList();
        flash(`Deleted "${item.name}" from the library.`);
      } catch (err) {
        console.error(err);
        flash('Sorry, the shape could not be deleted.');
      }
    });
  }

  store
    .list()
    .then((all) => {
      items = all;
      renderList();
    })
    .catch((err) => {
      console.error(err);
      list.innerHTML = '<div class="lib-empty">The library could not be opened in this browser.</div>';
    });

  // ---- adding a saved shape to the scene ----------------------------------

  // Add the shape as new points and lines, as one step that Undo takes back.
  // If it would overlap what is already there, it goes to the right of it.
  function addToScene(item) {
    if (framing) cancelSave();
    const src = new Model();
    src.restore(item.shape);
    if (!src.vertices.size) return;
    const shift = placeOffset(src);
    pushUndo();
    const ids = new Map();
    for (const v of src.vertices.values()) ids.set(v.id, model.addVertex(v.p.clone().add(shift)));
    for (const e of src.edges.values()) {
      model.addEdge(ids.get(e.a), ids.get(e.b), e.shape.map((s) => ({ ...s })), e.n);
    }
    const mapIds = (ring) => ring.map((id) => ids.get(id));
    for (const f of src.faces.values()) model.addFace(mapIds(f.loop), f.holes.map(mapIds));
    rebuild();
    flash(shift.x ? `Added "${item.name}" to the right of your shape. Undo takes it back.` : `Added "${item.name}". Undo takes it back.`);
  }

  function placeOffset(src) {
    const shift = new THREE.Vector3();
    if (!model.vertices.size) return shift;
    const have = new THREE.Box3().setFromPoints([...model.vertices.values()].map((v) => v.p));
    const add = new THREE.Box3().setFromPoints([...src.vertices.values()].map((v) => v.p));
    if (!have.intersectsBox(add.clone().expandByScalar(0.25))) return shift;
    // Whole steps, so the corners stay on the grid.
    shift.x = Math.ceil(have.max.x + 1 - add.min.x);
    return shift;
  }

  // ---- saving: the frame --------------------------------------------------

  const frame = document.createElement('div');
  frame.id = 'saveFrame';
  frame.hidden = true;
  frame.innerHTML = `
    <div class="sf-box"></div>
    <div class="sf-bar">
      <div class="sf-hint"></div>
      <div class="sf-row">
        <input class="sf-name" name="shape-name" type="text" maxlength="60" spellcheck="false"
          title="The name the shape gets in the library" />
        <button class="sf-save" title="Save the shape with the picture inside the square. Shortcut: Enter.">Save</button>
        <button class="sf-cancel" title="Close the frame without saving. Shortcut: Esc.">Cancel</button>
      </div>
    </div>`;
  // Right after the 3D view, so the menu and the library stay on top of the dimmed area.
  document.getElementById('app').after(frame);
  const box = frame.querySelector('.sf-box');
  const bar = frame.querySelector('.sf-bar');
  const nameInput = frame.querySelector('.sf-name');
  const hintText = frame.querySelector('.sf-hint');
  frame.querySelector('.sf-save').addEventListener('click', () => save());
  frame.querySelector('.sf-cancel').addEventListener('click', () => cancelSave());

  // The square, in CSS pixels from the top left of the 3D view.
  function frameRect() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const s = Math.round(Math.max(160, Math.min(w, h) * 0.5));
    return { x: Math.round((w - s) / 2), y: Math.round((h - s) / 2 - 24), s };
  }

  function placeFrame() {
    const { x, y, s } = frameRect();
    Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${s}px`, height: `${s}px` });
    Object.assign(bar.style, { left: `${x + s / 2}px`, top: `${y + s + 12}px` });
  }
  window.addEventListener('resize', () => framing && placeFrame());

  // Hide everything that is not part of the shape. This runs right before
  // each render, so helpers that the app shows again stay hidden.
  const prevBeforeRender = scene.onBeforeRender;
  scene.onBeforeRender = function (...args) {
    if (framing) hideHelpers();
    return prevBeforeRender.apply(this, args);
  };
  function hideHelpers() {
    for (const obj of scene.children) {
      if (obj.isLight || contentSet.has(obj) || !obj.visible) continue;
      obj.visible = false;
      framing.hidden.add(obj);
    }
  }

  // The saved shape: the whole scene, or only the selected shape. Cut lines are left out.
  function shapeToSave(json, selIds) {
    const m = new Model();
    m.restore(json);
    m.cuts.clear();
    if (selIds.length) {
      const keep = new Set(selIds);
      for (const id of [...m.vertices.keys()]) if (!keep.has(id)) m.removeVertex(id);
    }
    return { json: m.snapshot(), count: m.vertices.size };
  }

  function defaultName() {
    const taken = new Set(items.map((it) => it.name.toLowerCase()));
    let n = items.length + 1;
    while (taken.has(`shape ${n}`)) n++;
    return `Shape ${n}`;
  }

  function startSave() {
    if (framing) return;
    const selIds = [...selectTool.selection];
    const keep = model.snapshot();
    const { json, count } = shapeToSave(keep, selIds);
    if (!count) {
      flash('There is nothing to save yet. Draw a shape first.');
      return;
    }
    framing = { keep, selIds, data: json, hidden: new Set() };
    // Show only what gets saved, without the orange selection color.
    selectTool.selection.clear();
    model.restore(json);
    rebuild();
    hideHelpers();
    document.body.classList.add('saving');
    hintText.textContent =
      (selIds.length ? 'Saving the selected shape. ' : '') +
      'Turn, slide and zoom the view until the picture in the square looks right. Drag turns it, Shift-drag slides it.';
    nameInput.value = defaultName();
    frame.hidden = false;
    placeFrame();
    nameInput.focus();
    nameInput.select();
    // A plain drag turns the view while the frame is up (the pen does not draw).
    controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    keepTurning();
  }

  // The app sets the plain-drag action back when Space is let go, so set it again every frame.
  function keepTurning() {
    if (!framing) return;
    controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    requestAnimationFrame(keepTurning);
  }

  // Put the scene back the way it was before the frame came up.
  function endSave() {
    for (const obj of framing.hidden) obj.visible = true;
    model.restore(framing.keep);
    for (const id of framing.selIds) if (model.vertices.has(id)) selectTool.selection.add(id);
    framing = null;
    frame.hidden = true;
    document.body.classList.remove('saving');
    controls.mouseButtons.LEFT = null;
    if (document.activeElement === nameInput) nameInput.blur();
    rebuild();
  }

  function cancelSave() {
    if (framing) endSave();
  }

  async function save() {
    if (!framing) return;
    const name = nameInput.value.trim() || defaultName();
    const thumb = takePicture();
    const item = { name, thumb, shape: framing.data, savedAt: new Date().toISOString() };
    endSave();
    try {
      const saved = await store.add(item);
      items.unshift(saved);
      search.value = '';
      renderList();
      setOpen(true);
      list.scrollTop = 0;
      flash(`Saved "${name}" to the library.`);
    } catch (err) {
      console.error(err);
      flash('Sorry, the shape could not be saved.');
    }
  }

  // Draw the view once more and copy the part inside the square. Reading the
  // 3D view right after drawing it works without keeping old frames around.
  function takePicture() {
    renderer.render(scene, camera);
    const { x, y, s } = frameRect();
    const k = canvas.width / canvas.clientWidth;
    const out = document.createElement('canvas');
    out.width = out.height = THUMB_SIZE;
    out.getContext('2d').drawImage(canvas, x * k, y * k, s * k, s * k, 0, 0, THUMB_SIZE, THUMB_SIZE);
    return out.toDataURL('image/jpeg', 0.9);
  }

  // While the frame is up, buttons in the menu that change the shape first
  // close the frame, so they work on the whole scene.
  document.getElementById('panel').addEventListener(
    'click',
    (ev) => {
      const b = ev.target.closest('button');
      if (!framing || !b || b.id === 'saveToLibrary' || b.closest('[data-view], .seg[data-group]')) return;
      cancelSave();
    },
    true,
  );
  document.getElementById('saveToLibrary')?.addEventListener('click', (ev) => {
    ev.currentTarget.blur();
    if (framing) save();
    else startSave();
  });

  // ---- keys ---------------------------------------------------------------

  // Called first by the app's key handler. Returns true when the key is
  // handled here, so the app's own shortcuts do not run (for example while
  // you type a name).
  function onKey(ev) {
    const cmd = ev.metaKey || ev.ctrlKey;
    const key = ev.key.toLowerCase();
    const typing = ev.target instanceof HTMLInputElement && !['checkbox', 'range', 'radio'].includes(ev.target.type);
    if (cmd && !ev.altKey && !ev.shiftKey && key === 's') {
      ev.preventDefault();
      if (framing) save();
      else startSave();
      return true;
    }
    if (framing) {
      if (key === 'enter' && (!typing || ev.target === nameInput)) {
        ev.preventDefault();
        save();
        return true;
      }
      if (key === 'escape') {
        ev.preventDefault();
        cancelSave();
        return true;
      }
      // Undo and redo wait until the frame is closed.
      if (cmd && key === 'z') {
        ev.preventDefault();
        return true;
      }
    }
    if (typing) {
      if (key === 'escape') ev.target.blur();
      return true;
    }
    return false;
  }

  return {
    isFraming: () => framing !== null,
    startSave,
    cancelSave,
    onKey,
  };
}
