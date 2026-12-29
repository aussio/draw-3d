# app/

The document, the session, the file actions and the object actions. This is where state lives. Tools and the UI change the drawing only through the document, and change settings, the camera and the selection only through the session. "Three kinds of state" in [docs/architecture.md](../../docs/architecture.md) says which state goes where.

Imports from: `modeling/`, `format/`, `doc/` and `core/`. The layer rules also allow `cut/`, `mesh/` and `storage/`. Files in `app/` may import each other. Browser stores come in as needs, so every file here runs in Node tests.

| File | Job |
|---|---|
| `document.js` | The scene and the cut lines, with undo, shape versions and the `changed` notice. |
| `session.js` | Live settings, the camera, the selection, the open object, the chosen face, the loose line, the library save frame and the last copy. Undo leaves them alone. |
| `fileActions.js` | Save, Open, adding a dropped file, saving or adding a library tile, and copy and paste. |
| `workerJobs.js` | Runs one job at a time in a worker, with cancel and a time limit of 20 seconds. |
| `breakWarning.js` | The warning after an edit that broke a closed shape: what broke, and how strongly it shows now. |
| `backgroundEdits.js` | A slow edit that a worker makes while the page keeps drawing. |
| `objectActions.js` | Done, Join, Separate, Clean up, Delete and "Make new object". `targets()` says what is selected and which of these actions can run now. |

## The document

`createDocument({ model, cuts })` takes the same plain data that `doc.toData()` gives: the `model` part of plain scene data and the cut lines as `{ a, b, curve }` in world space. Both may be left out.

- `doc.edit(label, fn)` runs one change. `fn(scene, cuts)` gets the scene and the live list of cut lines, which it may change in place. It returns what `fn` returns.
- For a drag, call `doc.begin(label)`, then `doc.update(fn)` on each move, then `doc.commit()` or `doc.cancel()`. Each `update` runs on the current state, so changes add up. `cancel` puts the state from `begin` back and never fails.
- `commit` compares the state before and after, shape by shape. If nothing changed, it records no step. Otherwise it records one step, and the label becomes `doc.status.message`.
- If `fn` throws, the state from `begin` comes back and no step is recorded. The error does not reach the caller: it goes to `doc.status` as `{ message, error }`, and `changed` is sent. Later `update` calls in the same drag do nothing, so a tool does not need to check.
- `doc.undo()` and `doc.redo()` cancel any open drag first. `doc.replace(label, { model, cuts })` replaces everything as one undo step, for Open. `doc.editWithData(label, { model, cuts })` puts in the result of an edit that was made on a copy.
- `doc.lastEdit` is `{ before, after }`, the plain shapes that the last edit changed. It is null during a drag, and after undo, redo and Open.
- `doc.shapeVersion(shapeId)` rises each time that shape changes, also during a drag, after undo and after Open. It starts at 0 and is never saved. A cache keeps a result while the version stays the same.
- `doc.onChanged(listener)` calls the listener with no arguments after every change, once per `edit`. It returns a function that stops the calls.
- `doc.hold(reason)` stops every change until you call the function that it returns. An edit, a drag, Open, undo and redo then do nothing, and each one puts the reason in `doc.status` as an error.
- `doc.scene` is for reading. Change it only through `edit` or `update`.

## Slow work in a worker

A worker is a second thread of the browser. The page keeps drawing while a worker computes. Only plain data goes in and out, as copies.

`createWorkerJobs({ startWorker, timeLimit })` runs one job at a time. `run(name, input)` returns `{ result, cancel }`. `result` never rejects: it resolves to `{ value }`, or to `{ stopped, error }`, where `stopped` is `cancelled`, `timeLimit` or `failed`. A busy worker cannot listen, so cancel and the time limit end the worker and start a new one. After a crash, the next job starts a new worker. The worker's own file calls `serveJobs(globalThis, handlers)`.

`createBackgroundEdits({ document, jobs, onRunning })` makes one edit in a worker. `run({ label, jobName, input, texts })` holds the document, gives the job `input` and the document's `data`, and puts the changed data in as one undo step. If the job stops for any reason, nothing changes and the status shows the text for that reason. `cancel()` stops the edit, and `busyText` is its status text while it runs.

`src/main.js` makes three workers. `src/findWorker.js` finds cut plans. `src/editWorker.js` makes edits, so an edit never waits for a search. `src/checkWorker.js` looks for what an edit broke.

## The warning after an edit

`createBreakWarning({ document, jobs, onFound, clock })` listens to the document, so it covers every edit and no tool knows about it. After each new `doc.lastEdit`, the worker runs `findBreaks` from `modeling/breaks.js` on the shapes that changed. An answer that comes after a later change is dropped. `found` is what broke, or null. `opacity` is 1 for 5 seconds and then goes to 0. The next change clears the warning. `main.js` gives `found` to the view and the status line.

## The session

`createSession({ prefs, document })` loads the settings from the preferences and checks them. `setSetting(name, value)` is for a change the user makes in the menus, and is the only call that writes the preferences. `applyFileView(view)`, after Open, lays the file's good settings over the preferences for this session only, sets the camera and clears the selection, the open object and the save frame. When the document changes, the session drops tags and object ids that no longer exist, and drops the loose line. Every change sends `changed` through `session.onChanged(listener)`.

The open object is the one object that new lines go into, or null. The chosen face, `session.chosenFace`, is `{ objectId, faceId }` when the selection is exactly one face of the open object, and null otherwise. It comes from the selection and the open object, so it has no setter and is never saved. Draw and Cut work on its plane. The loose line is `{ objectId, edgeId }` of the last line when it touched nothing else in the open object, or null. It drives the "Make new object" button. A new open object, a file view or any document change drops it. Opening and closing an object is not an undo step.

`session.targetObjectIds()` gives the objects that hold the selection, or else the open one. `session.copiedText` is the scene text of the last copy, or null. It is text and not ids, so it outlives the original.

## The file actions

`createFileActions({ document, session, fileIO, library, now })` takes the storage parts as needs, so tests pass fakes. Each action returns the message for the status line. Save writes `doc.toData()` with the session's camera and every live setting as the view. A tile holds `scene.extract(objectIds)` with no view. A dropped file and a tile come in as their own closed objects: nothing opens, and nothing joins the open object. A tile object with no name takes the tile's name. `copy()` returns `{ text, message }`, with `text` null when there is nothing to copy. `paste(text)` returns `{ objectIds, message }`, with no ids when nothing was pasted. It reads the text with the same checks as Open, adds the objects as one undo step beside what is there, and selects them. With no `text`, it uses the last copy. A message that says the action failed, such as "Could not open ...", is an `errorText` from `core/statusText.js`, so the status line flashes orange.

## The object actions

`createObjectActions({ document, session })` returns `{ openObject, done, join, separate, cleanUp, deleteSelection, makeNewObject }`. Each returns the message for the status line. A refusal, such as Join with fewer than two objects, is an `errorText`, and so is the reason an edit failed.

- Done closes the open object. The next line then makes a new object, unless it starts or ends on a point of an object. Such a line goes into that object, and the object opens.
- Join joins the objects that hold the selection. The open object stays if it is one of them. Otherwise the first of them in the scene stays.
- Separate splits the open object into its loose pieces. With nothing open, it splits the one selected object.
- Clean up tidies the open object with the clean up edit in `modeling/cleanUp.js`. It welds points up to 1 mm apart, removes walls inside a closed solid, and says how many points, lines and faces went. With nothing open, it asks you to open an object.
- Delete (`deleteSelection`) removes what is selected in the open object with the `erase` edit. A selected face goes alone and its lines stay. Selected lines and points go the way the Erase tool erases them. With nothing open, or nothing of the open object selected, it returns an error text. The session then drops the deleted items from the selection.
- "Make new object" moves the loose line into a new object with no name, and opens that object.
- Join, Separate, Clean up, Delete and Make new object are one undo step each. Join, Separate, Clean up and Make new object read the selection before the edit and move it to the new ids through the map that the edit returns. If an action cannot run, it returns a plain message and makes no undo step.

## How to add

- **A piece of state.** Ask the two questions in "Three kinds of state". If Undo brings it back, it belongs in the document's plain data. If not, add it to the session with a getter and a setter that sends `changed`, and drop missing ids in `followDocument` if it names items.
- **A kind of selection tag.** Add one row to `TAG_KINDS` in `session.js` that tells whether the item still exists.
- **A slow edit.** Write it as a function on plain document data, add it to the handlers in `src/editWorker.js`, and start it with `backgroundEdits.run`.
- **A file action.** Add one function to `fileActions.js` that reads or writes through `format/` and changes the document through `edit` or `replace`. Return the status message.
