// Save the whole scene to a .json file, and open one again.
//
// The file holds the shape (points, lines, faces and cut lines), the panel
// settings and the camera view, so whoever opens it sees exactly what the
// person who saved it saw. This makes it easy to share a shape or a bug.
//
// Ways to open a file: the "Open file" button (⌘O), dropping a file on the
// window, or a link like  ?scene=path/to/file.json  (handy while testing).

const FORMAT = 'line-cube-scene';
const VERSION = 2;

// Each step turns a file of one version into the next version. Old files are
// upgraded when they are opened, so they keep working.
const UPGRADES = {
  // Version 1 drew every line with the Hand wobble slider applied on top, so
  // the slider changed lines that were already drawn. From version 2 each line
  // stores the wobble it was drawn with. Apply the saved slider value once.
  1: (data) => {
    const k = data.settings?.wobble ?? 1;
    const scale = (item) => ({ ...item, shape: k === 0 ? [] : (item.shape ?? []).map(({ t, o }) => ({ t, o: o * k })) });
    const model = { ...data.model, edges: data.model.edges.map(scale), cuts: (data.model.cuts ?? []).map(scale) };
    return { ...data, version: 2, model };
  },
};

function upgrade(data) {
  let out = data;
  while ((out.version ?? 1) < VERSION) {
    const step = UPGRADES[out.version ?? 1];
    if (!step) throw new Error(`No upgrade from version ${out.version}`);
    out = step(out);
  }
  return out;
}

export function setupSceneFile({ model, settings, camera, controls, set, pushUndo, rebuild, flash, beforeLoad }) {
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = '.json,application/json';
  picker.hidden = true;
  document.body.appendChild(picker);

  function toData() {
    return {
      format: FORMAT,
      version: VERSION,
      savedAt: new Date().toISOString(),
      settings: { ...settings },
      camera: { position: camera.position.toArray(), target: controls.target.toArray() },
      model: JSON.parse(model.snapshot()),
    };
  }

  function save() {
    const blob = new Blob([JSON.stringify(toData(), null, 2)], { type: 'application/json' });
    const name = `line-cube-${stamp(new Date())}.json`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    flash(`Saved ${name} to your Downloads folder.`);
  }

  // Load the text of a scene file. Also takes a bare shape (what the app
  // keeps for undo). Returns true when it worked.
  function load(text, name = 'the file') {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      flash(`Could not open ${name}: it is not a scene file.`);
      return false;
    }
    if (data?.format === FORMAT) {
      if ((data.version ?? 1) > VERSION) {
        flash(`Could not open ${name}: it was saved by a newer version of the app.`);
        return false;
      }
      try {
        data = upgrade(data);
      } catch (err) {
        console.error(err);
        flash(`Could not open ${name}: the shape in it is damaged.`);
        return false;
      }
    }
    const shape = data?.format === FORMAT ? data.model : data;
    if (!shape || !Array.isArray(shape.vertices) || !Array.isArray(shape.edges)) {
      flash(`Could not open ${name}: it is not a scene file.`);
      return false;
    }
    beforeLoad?.();
    const before = model.snapshot();
    try {
      model.restore(JSON.stringify(shape));
      checkShape(model);
      rebuild();
    } catch (err) {
      console.error(err);
      model.restore(before);
      rebuild();
      flash(`Could not open ${name}: the shape in it is damaged.`);
      return false;
    }
    pushUndo(before);
    if (data.format === FORMAT) {
      for (const [key, value] of Object.entries(data.settings ?? {})) {
        if (key in settings && typeof value === typeof settings[key] && settings[key] !== value) set(key, value);
      }
      const cam = data.camera;
      if (cam?.position?.length === 3 && cam?.target?.length === 3) {
        camera.position.fromArray(cam.position);
        controls.target.fromArray(cam.target);
        controls.update();
      }
    }
    rebuild();
    flash(`Opened ${name}.`);
    return true;
  }

  async function loadFile(file) {
    if (!file) return;
    load(await file.text(), file.name);
  }

  function open() {
    picker.value = '';
    picker.click();
  }

  picker.addEventListener('change', () => loadFile(picker.files[0]));

  // Drop a file anywhere on the window to open it.
  const hasFile = (ev) => [...(ev.dataTransfer?.types ?? [])].includes('Files');
  let dragDepth = 0;
  window.addEventListener('dragenter', (ev) => {
    if (!hasFile(ev)) return;
    dragDepth++;
    document.body.classList.add('dropping');
  });
  window.addEventListener('dragleave', (ev) => {
    if (!hasFile(ev)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) document.body.classList.remove('dropping');
  });
  window.addEventListener('dragover', (ev) => {
    if (hasFile(ev)) ev.preventDefault();
  });
  window.addEventListener('drop', (ev) => {
    if (!hasFile(ev)) return;
    ev.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dropping');
    loadFile(ev.dataTransfer.files[0]);
  });

  // A link like ?scene=.scratch/bug.json opens that file when the page loads.
  const fromLink = new URLSearchParams(location.search).get('scene');
  if (fromLink) {
    fetch(fromLink)
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status}`);
        return r.text();
      })
      .then((text) => load(text, fromLink.split('/').pop()))
      .catch(() => flash(`Could not open ${fromLink}.`));
  }

  // ⇧⌘S saves a file, ⌘O opens one. Returns true when the key was used.
  function onKey(ev) {
    if (!(ev.metaKey || ev.ctrlKey) || ev.altKey) return false;
    const key = ev.key.toLowerCase();
    if (key === 's' && ev.shiftKey) {
      ev.preventDefault();
      save();
      return true;
    }
    if (key === 'o' && !ev.shiftKey) {
      ev.preventDefault();
      open();
      return true;
    }
    return false;
  }

  return { save, open, load, toData, onKey };
}

// Throw if the loaded shape points at things that are not there.
function checkShape(model) {
  const bad = (why) => {
    throw new Error(`Bad scene file: ${why}`);
  };
  for (const v of model.vertices.values()) {
    if (![v.p.x, v.p.y, v.p.z].every(Number.isFinite)) bad(`point ${v.id} has no position`);
  }
  for (const e of model.edges.values()) {
    if (!model.vertices.has(e.a) || !model.vertices.has(e.b)) bad(`line ${e.id} uses a missing point`);
  }
  for (const f of model.faces.values()) {
    for (const id of [f.loop, ...f.holes].flat()) if (!model.vertices.has(id)) bad(`face ${f.id} uses a missing point`);
  }
}

// 2026-12-23-1405
function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
