// The document: the scene and the cut lines, with undo. Every change goes
// through `edit`, or `begin`, `update` and `commit`, so undo steps, shape
// versions and the changed notice all come from this one place.
import { createScene } from '../doc/scene.js';

// The old app kept this many undo steps. Each step holds the plain data
// from before and after it, so the limit bounds the memory undo uses. Steps
// share the data of a shape that stays the same.
const UNDO_STEP_LIMIT = 200;

// A shape that has not changed since the document was made has this version.
const FIRST_VERSION = 0;

const NO_STATUS = Object.freeze({ message: '', error: null });

// A document made from `{ model, cuts }`, the same plain data that `toData`
// gives. `model` is the model part of plain scene data (see the top of
// format/sceneFormat.js); `cuts` lists cut lines as `{ a, b, curve }` in
// world space, the same as `view.cuts`. Both may be left out.
export function createDocument({ model, cuts = [] } = {}) {
  const scene = createScene(model);
  let cutLines = structuredClone(cuts);
  const versions = new Map();
  const undoSteps = [];
  const redoSteps = [];
  const listeners = new Set();
  // The edit between `begin` and `commit` or `cancel`: { label, before, failed }.
  let openEdit = null;
  let status = NO_STATUS;
  // The edit that made the present state: { before, after }, with the plain
  // data of the shapes it changed. It is null after any other change, such as
  // a drag that is still open, Undo or Open.
  let lastEdit = null;
  // Why the document takes no change now, or null.
  let heldBecause = null;
  // While above 0, changed notices wait, so one `edit` sends one notice.
  let noticeHolds = 0;
  let noticeWaiting = false;

  // --- plain data -------------------------------------------------------------

  function toData() {
    return { model: scene.toData(), cuts: structuredClone(cutLines) };
  }

  function putData(data) {
    scene.fromData(data.model);
    cutLines = structuredClone(data.cuts);
  }

  // Puts the given data in place, then raises versions and sends the notice
  // for whatever differs from the state before.
  function goTo(data) {
    const before = toData();
    putData(data);
    noteChange(before, data);
  }

  // --- versions and the changed notice ----------------------------------------

  // Raises the version of each shape that differs between two states, and
  // sends `changed` if anything differs at all.
  function noteChange(before, after) {
    const { shapeIds, anyChange } = compareData(before, after);
    for (const shapeId of shapeIds) versions.set(shapeId, shapeVersion(shapeId) + 1);
    if (!anyChange) return;
    lastEdit = null;
    notify();
  }

  function shapeVersion(shapeId) {
    return versions.get(shapeId) ?? FIRST_VERSION;
  }

  function notify() {
    if (noticeHolds > 0) {
      noticeWaiting = true;
      return;
    }
    noticeWaiting = false;
    for (const listener of [...listeners]) listener();
  }

  function withOneNotice(run) {
    noticeHolds += 1;
    try {
      return run();
    } finally {
      noticeHolds -= 1;
      if (noticeHolds === 0 && noticeWaiting) notify();
    }
  }

  // Calls `listener` with no arguments after every change. Returns a function
  // that stops the calls.
  function onChanged(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function setStatus(message, error = null) {
    status = Object.freeze({ message, error });
  }

  // --- holding the document still ----------------------------------------------

  // Until the returned function runs, the document takes no change: an edit
  // or a drag does nothing, and neither do undo and redo. Each one puts
  // `reason` in the status as an error. An open action is dropped first.
  function hold(reason) {
    if (heldBecause !== null) throw new Error('the document is already held');
    cancel();
    heldBecause = reason;
    return () => {
      heldBecause = null;
    };
  }

  function refuseChange() {
    setStatus(heldBecause, new Error(heldBecause));
    notify();
  }

  // --- one tool action --------------------------------------------------------

  // Starts one tool action. Its label becomes the undo step's name and the
  // status message.
  function begin(label) {
    if (openEdit) throw new Error(`"${openEdit.label}" is still open, so "${label}" cannot begin`);
    openEdit = { label, before: toData(), failed: heldBecause !== null };
    if (openEdit.failed) refuseChange();
  }

  // Runs `fn(scene, cuts)` on the current state, so repeated updates add up.
  // `cuts` is the live list of cut lines, which `fn` may change in place.
  // Returns what `fn` returns. If `fn` throws, the state from `begin` comes
  // back, the error goes to the status, and the rest of the action does
  // nothing, so a drag can run on without checking.
  function update(fn) {
    if (!openEdit) throw new Error('update needs begin first');
    if (openEdit.failed) return undefined;
    const before = toData();
    let result;
    try {
      result = fn(scene, cutLines);
    } catch (error) {
      failOpenEdit(error);
      return undefined;
    }
    noteChange(before, toData());
    return result;
  }

  function failOpenEdit(error) {
    openEdit.failed = true;
    setStatus(error.message, error);
    withOneNotice(() => {
      goTo(openEdit.before);
      // The status changed even when the state did not.
      notify();
    });
  }

  // Ends the action. It records one undo step only if the state differs from
  // the state at `begin`. Returns whether it recorded a step.
  function commit() {
    if (!openEdit) throw new Error('commit needs begin first');
    const { label, before, failed } = openEdit;
    openEdit = null;
    if (failed) return false;
    const after = toData();
    const { shapeIds, anyChange } = compareData(before, after);
    if (!anyChange) return false;
    recordStep({ label, before, after });
    const changedShapes = ({ model }) => model.shapes.filter(({ id }) => shapeIds.includes(id));
    lastEdit = Object.freeze({ before: changedShapes(before), after: changedShapes(after) });
    setStatus(label);
    notify();
    return true;
  }

  // Drops the action and puts the state from `begin` back. Does nothing when
  // no action is open, so a tool may call it at any time.
  function cancel() {
    if (!openEdit) return;
    const { before } = openEdit;
    openEdit = null;
    goTo(before);
  }

  // `begin`, `update(fn)` and `commit` in one call, with one notice.
  function edit(label, fn) {
    return withOneNotice(() => {
      begin(label);
      const result = update(fn);
      commit();
      return result;
    });
  }

  // An edit that was made on a copy of this document: puts the changed
  // `{ model, cuts }` in, as one undo step. Returns true, or undefined if the
  // data did not load.
  function editWithData(label, data) {
    cancel();
    return edit(label, (editScene, editCuts) => {
      editScene.fromData(data.model);
      editCuts.splice(0, editCuts.length, ...structuredClone(data.cuts ?? []));
      return true;
    });
  }

  // Puts another drawing in place of this one, as editWithData does. Open
  // uses it. The shapes from before have nothing to do with the new ones, so
  // it is no `lastEdit`.
  function replace(label, data) {
    return withOneNotice(() => {
      const result = editWithData(label, data);
      lastEdit = null;
      return result;
    });
  }

  // --- undo -------------------------------------------------------------------

  function recordStep(step) {
    undoSteps.push(step);
    if (undoSteps.length > UNDO_STEP_LIMIT) undoSteps.shift();
    redoSteps.length = 0;
  }

  // Undo and redo close any open action first, so its start state cannot
  // come back later as a step.
  function undo() {
    cancel();
    if (heldBecause !== null) {
      refuseChange();
      return false;
    }
    const step = undoSteps.pop();
    if (!step) return false;
    redoSteps.push(step);
    setStatus(`Undo: ${step.label}`);
    withOneNotice(() => {
      goTo(step.before);
      notify();
    });
    return true;
  }

  function redo() {
    cancel();
    if (heldBecause !== null) {
      refuseChange();
      return false;
    }
    const step = redoSteps.pop();
    if (!step) return false;
    undoSteps.push(step);
    setStatus(`Redo: ${step.label}`);
    withOneNotice(() => {
      goTo(step.after);
      notify();
    });
    return true;
  }

  return {
    // For reading only. Change it through `edit` or `update`.
    scene,
    cuts: () => structuredClone(cutLines),
    toData,
    shapeVersion,
    get status() {
      return status;
    },
    get lastEdit() {
      return lastEdit;
    },
    get canUndo() {
      return undoSteps.length > 0;
    },
    get canRedo() {
      return redoSteps.length > 0;
    },
    onChanged,
    hold,
    begin,
    update,
    commit,
    cancel,
    edit,
    editWithData,
    replace,
    undo,
    redo,
  };
}

// Which shapes differ between two states, shape by shape, and whether
// anything differs at all, including objects, counters and cut lines.
function compareData(before, after) {
  const beforeShapes = shapesById(before.model);
  const afterShapes = shapesById(after.model);
  const allIds = new Set([...beforeShapes.keys(), ...afterShapes.keys()]);
  const shapeIds = [...allIds].filter((shapeId) => !isSameData(beforeShapes.get(shapeId), afterShapes.get(shapeId)));
  const anyChange =
    shapeIds.length > 0 || !isSameData(withoutShapes(before.model), withoutShapes(after.model)) || !isSameData(before.cuts, after.cuts);
  return { shapeIds, anyChange };
}

function withoutShapes(model) {
  const { shapes, ...rest } = model;
  return rest;
}

function shapesById(model) {
  return new Map(model.shapes.map((shape) => [shape.id, shape]));
}

// Deep equality for plain data. Key order does not matter; list order does.
function isSameData(first, second) {
  if (first === second) return true;
  if (typeof first !== 'object' || typeof second !== 'object' || first === null || second === null) return false;
  if (Array.isArray(first) !== Array.isArray(second)) return false;
  const firstKeys = Object.keys(first);
  if (firstKeys.length !== Object.keys(second).length) return false;
  return firstKeys.every((key) => Object.hasOwn(second, key) && isSameData(first[key], second[key]));
}
