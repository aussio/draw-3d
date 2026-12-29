# Rearchitecture plan

Status: draft 4. Three design reviews, one checklist review and three architecture reviews shaped it. The user approved it, and the work follows the steps in "Order of work".

## Why now

The version 3 file format changes three ideas. A face becomes a loop of lines, not a loop of points. A line becomes a curve of any type, not a straight line plus wobble. A drawing becomes objects that place shapes. Almost every module reads those three ideas directly. The app is one day old, with no users and no saved work, so we rebuild it on clear layers now, before more features land. Each layer then owns one idea, and a change to that idea touches one place.

The format is in [format-v4.md](format-v4.md). Version 4 is version 3 ([format-v3.md](format-v3.md)) with the `stroke` line replaced by the `path` line. This plan covers the code.

## Decisions

- Version 3 is the only format. Old files and old library tiles are not read. The library database moves to a new version that drops the old tiles.
- The new layers are built fresh, with tests. Nothing bridges old code to new code. While the rebuild runs, main can be missing a tool for a few steps.
- Speed work waits. Clean, small functions keep it easy to add later.
- iPad and Sidecar input wait.
- I handle git: one branch per step, merged to main after its checks pass, then pushed.
- The rule for numbers lives in `AGENTS.md`.

## Goals

1. Readable like a well-organized application. A new reader finds where a thing lives, and where a new thing goes, from the folder names and the table in "Where things go".
2. Clear layers. Each layer has one job and uses only the layers under it.
3. Plain abstractions. A tool is a plain object with a few handlers. A curve type is an entry in a table. Edits are functions. No class trees, no event framework, no plug-in system.
4. One copy of each piece of logic. Today the code has ray picking three times and distance to a segment five times. It has the undo pattern six times and the wobble math in eight places.
5. Named constants, as `AGENTS.md` says.
6. Good names. One word for one idea, in the code and on screen. The glossary below is the source.

## Three kinds of state

Every piece of state answers two questions: does Undo bring it back, and does Save write it? The answers pick its owner.

| State | Undo | Save | Owner |
|---|---|---|---|
| The model and the cut lines | yes | yes | `app/document.js` |
| Settings and the camera | no | yes, in the file's `view` | `app/session.js` |
| Selection, the open object, the chosen face, the library save frame, the last copy | no | no | `app/session.js` |
| Hover, the live line, the drag start | no | no | the tool itself |

If a new piece of state appears, ask the two questions and put it with that owner. Nothing else holds a copy.

## How one change moves through the app

1. `input/pointer.js` turns a pointer event into a tool call. The call gets a plain event: screen position, the pressed state, the modifier keys and a frozen copy of the settings.
2. The tool reads through `query/` and changes state only through the document or the session.
3. The document compares the state before and after. It records one undo step, raises the version of each changed shape and sends `changed`. The session sends `changed` after its own changes.
4. On `changed`, the session drops ids that no longer exist from the selection and the open object. The view redraws the scene and the tool's feedback. The status line shows the message. Caches reuse each result while its shape version stays the same.

`changed` carries no list of ids. Anything that needs to know what changed compares shape versions. This one rule replaces separate change lists from edits, from undo and from the cut preview.

## Layers

A layer never imports from a layer above it. Layers on the same row do not import each other. A test reads every import and fails on a wrong one.

```
main.js, debug.js, findWorker.js, editWorker.js, checkWorker.js
   ↓
ui/   view/   input/
   ↓
tools/
   ↓
query/        (picking and snapping)
   ↓
app/          (document, session, file actions)
   ↓
cut/          (the rules of cutting: what a cut takes)
   ↓
modeling/     (makes, changes and measures shapes)
   ↓
format/   mesh/   storage/
   ↓
doc/          (shapes and objects as data)
   ↓
core/         (numbers, curves, flat geometry, settings schema)
```

`core/`, `doc/`, `format/`, `mesh/`, `modeling/` and `cut/` never use the DOM or Three.js scene objects. Three.js math classes are allowed everywhere.

If a lower layer needs something that a higher layer owns, `main.js` passes it in as a plain object or function. Three things work this way:

- The viewport, which `view/stage.js` fills in for picking, snapping and the tools.
- The camera helper, with `setPreset`, `setOrbitEnabled` and `takePicture(square)` (a picture of the square on screen that the user lined up), for the menu buttons, input and the library.
- The runner of worker jobs, for `cut/`, so tests can run the jobs with no worker. `findWorker.js` passes in the Manifold loader in the same way.

### core/: pure math and plain data

- `tolerances.js`. Every shared geometry tolerance, with the order rule `ROUND_STEP < POINT_JOIN_DISTANCE < ON_SURFACE_TOLERANCE` checked by a test.
- `curves.js`. One table entry per curve type (`line` and `path` now, exact arcs and circles maybe later). Every function takes the curve and the two end positions, and knows nothing about ids. Each entry starts with `pointAt(t)`, `sample(segments)`, `piece(t0, t1)`, `reversed`, `closestT(point)`, `fromWorldPoints(points, a, b)`, `check`, `round` and `closedAllowed`. A new function joins the table at the moment a real caller needs it, and not before. For a path, t is the fraction of the drawn length, from 0 at `a` to 1 at `b`. A path can be open, with `[along, side]` points, or closed, with `a` equal to `b` and `[x, y]` meter points along `u` and `n × u`. `sample` returns points with their t values, so a hit on the drawn line maps back to the curve. Next to the table, `curvePoints` gives the points of a line that is not in a shape, and `segmentsForNewLine` gives the number of pieces of a new line.
- `strokeFit.js`. Turns world-space pen points into a path curve, open or closed. The tool projects the pen samples onto the drawing plane first, because that needs the camera. Path fit converts them to `[along, side]`, or to `[x, y]` meters for a closed loop, and drops repeats. Next it simplifies to a tolerance, a fraction of the line length. If the point count is over the maximum, it raises the tolerance until the count fits. Last, it rounds. Points may turn back and cross, so a rainbow or a figure 8 keeps its shape. There is no smoothing, so deliberate zigzags stay.
- `arcs.js`. The points of true circles and arcs in world space: `circlePoints`, `arcPoints` and `arcTopLine`. The curve table then turns the points into a `path`.
- `planar.js`. `newellNormal`, `planeFrame`, `toFlat`, `fromFlat`, `signedArea`, `pointInLoops`, `segmentCrossings`, `closestOnSegment`, `triangulateFlat`, and the small math on positions: `distance`, `flatDistance`, `mix`, `sameSpot`, `positiveModulo`.
- `paths.js`. Lines as lists of points: the distance to a line, the nearest spot on it, where lines cross, and the parts of a line inside an outline.
- `flatAreas.js`. The areas that a drawing of flat lines closes off, a spot inside each one, a loop grown outward, and the side of a line.
- `freeze.js`. `deepFreeze`, which stops any later change to a value and to everything inside it.
- `statusText.js`. `errorText(text)`, a status line text that says the user's action did not happen or failed. The app, the tools and the menus return it, and the status line flashes orange for it. Every other status text is a plain string.
- `settings.js`. The settings table: each setting has a name, default, type and range, plus one check function. The menus, the saved preferences and the file reader all read this table. New settings: stroke tolerance, maximum stroke points, stroke segments (default 16) and patch detail (default 16).

### doc/: the drawing as data

The shapes and the objects that place them. The edits in `modeling/` change a shape only through the functions of `shape.js`.

- `shape.js`. Points, lines and faces of one shape. One id counter per shape covers all three, so a line id used by mistake as a point id fails loudly. Lookup maps (lines at each point, faces using each line) keep queries from scanning the whole shape. Queries: `edgesAt`, `edgesBetween` (a list), `facesUsingEdge`, `loopPoints`, `connectedPieces`. `connectedPieces` follows faces as well as lines, so a face joins its holes to its outline.
- `linePath.js`. Where a line of a shape runs, as points: `linePoints` for one line, `entryPath` for one loop entry, `loopPath` for a whole loop. All other code reads lines from here, so it agrees on their place.
- `scene.js`. Objects and shapes, plus `toData()`, `fromData()` and `extract(objectIds)`, which give and take the plain data that the format writes. Each object has one shape and no parent for now. `scene.js` also owns world-to-object conversion. Edits take object-space input, and tools convert through this one helper.

### format/, mesh/, storage/: services on the data

- `format/sceneFormat.js`. `readScene(text)`, `writeScene(data)` and `checkScene(data)` on plain scene data. One field table per item kind gives each key, its place in the key order, its default and its check. The reader, the writer and the dropping of defaults all walk those tables. The writer follows the spec's printer rules, so the same scene always gives the same bytes. The first version reads and writes only the fields that some tool makes. Until their feature lands, the reader refuses materials, images, texture fields and parents with "not supported yet".
- `mesh/meshing.js`. Face to plain arrays: positions, indices and, later, texture coordinates. It samples each line once with its `segments`, so two faces next to each other always meet. The screen, picking, Cut and the later glTF export use it.
- `mesh/triangleHits.js`. Where a ray meets a mesh. Picking and the measures use it.
- `mesh/meshCache.js`. Sampled lines and face triangles for each shape, kept while the shape version stays the same.
- `storage/`. `fileIO.js` (download and file picker), `libraryDB.js` (IndexedDB) and `prefs.js` (localStorage, wrapped so a blocked store never stops start-up).

### modeling/: making, changing and measuring shapes

Almost every tool builds or changes shapes, so that code has one home. Nothing in this folder knows which tool calls it. A rule about what one tool takes or keeps stays with that tool, which passes in plain values. The folder never reads settings. A value such as `segments` comes in as an argument.

- `faceFinding.js`. Finds new faces around a new line, and splits a face by a line. It accepts loops of any length, checks that a line really runs across a face, and makes new faces on a closed shape point outward.
- `edits.js`. Every edit as a function `(scene, args)`. An edit returns only what its caller needs, such as the id of a new line. The edits: draw line, erase, join points, move points, turn and scale points, split line, box from three lines, insert scene data, join objects and separate. Insert scene data gives new ids to clashing ids, merges identical materials and applies a placement offset. Adding a library tile, dropping a file and Paste all use it. The erase merge checks that the two faces share a plane. Join welds points closer than the point join distance. Where a point of one object lands that close to the middle of another object's line, Join splits the line there, and the faces that use the line take the point.
- `extrude.js`. The extrude edit, `extrudeFace(scene, { objectId, faceId, distance })`. It moves a flat or slightly bent face straight out and builds a wall behind each of its lines. The face keeps its id. A face that shares no line with another face becomes a closed solid.
- `insideFaces.js`. Removes the faces that an edit closes inside a solid. A join and every new line that makes faces call it at the end of their edit, so the removal is part of the same undo step. It never removes a face that the edit made, never leaves a line with fewer than 2 faces, and removes nothing unless the faces around the removed ones make a closed solid. The full rule is in `src/modeling/README.md`.
- `cleanUp.js`. The clean up edit, `cleanUp(scene, { objectId, weldDistance, pointIds, onWeld })`, in a file of its own because `edits.js` is long. It welds points closer than the weld distance, joins two lines that run beside each other between the same two points (unless the joined line would have more faces than a solid's 2 and more than either line had), folds spikes, and removes spare points in the middle of a straight line. A point counts as on a line when it is closer than the weld distance plus half a millimeter, and never less than 1 mm. A face that ends up with no area goes. It never joins two faces and never joins a curved line. With `pointIds`, only those points and the lines and faces between them take part.
- `cleanUpPreview.js`. `previewCleanUp` runs the real clean up on a copy of the scene and lists the points, lines and faces it would change.
- `breaks.js`. Finds what a change broke in a closed solid that was fine before. `crossings.js` finds the walls that go through each other for it.
- `openings.js`. Finds the lines with 1 face and the lines with 3 or more faces. It holds the rule for a closed solid.
- `solid.js` turns a piece into a Manifold solid, and `sweep.js` pushes a flat loop out into one. Face fields carry through Manifold's face ids, and so do the walls that a curved line makes.
- `faces.js` turns a solid back into faces and lines. `chainLines.js` picks each line, `sheets.js` splits bent walls into parts that the screen can draw, and `writePiece.js` writes the result into the shape.
- `wallLines.js` draws lines on a flat wall and says which faces they make.
- `facePlane.js` says where the plane of a face is and how much the face bends, and whether it counts as flat.
- `measure.js` says where the plane of a face is in the world, which faces touch on one plane, how far a face can go back into its solid, where its middle and rim are, how big a piece is and where its box is in the world. It also finds the free place beside other objects for a library tile or a paste.

### cut/: the rules of cutting

Every cut line cuts as the user drew it, pushed straight through a closed piece. In a wall that is not part of a closed solid, it cuts only that wall. Cut lines that do not meet make separate cuts, each with its own plan. The folder holds only the choices of a cut, and calls `modeling/` to build the result. `src/cut/README.md` has the steps.

- `plan.js` finds the cuts that the cut lines make on one piece. `surfaces.js` finds the flat surfaces that the lines lie on, and `areas.js` chooses which of the areas that they close off go.
- `wallCut.js` cuts one wall of an open or flat shape. It draws the cut lines on the wall and picks the faces that go.
- `apply.js` gives the edit that puts the result into the shape and removes the cut lines that it used.
- `cutPlans.js` keeps the plans and the removed-piece triangles for each piece. It reuses them while the cut lines near the piece, the "Line pieces" setting and the version of the shape stay the same. The Cut tool, picking, the preview drawing and the status line all read the same plans. The search runs in a worker, so an answer comes later, and an answer for older cut lines or an older shape is dropped.
- `cutJobs.js` gives finding and applying a cut as jobs on plain data, for a worker.

### app/: the document and the session

- `document.js`. Holds the scene, the cut lines and the undo history. `doc.toData()` returns `{ model, cuts }`. Undo, Save, the library, the test page and `debug.js` all use only that.
- Undo is a before-and-after hook around each tool action:
  - `doc.begin(label)` saves `doc.toData()`.
  - `doc.update(fn)` runs the edit on the current state. Erase scrubs add up, and Move sets exact positions from its own saved start points. Extrude makes the new section once, and then slides its end in the same way as Move. Its size and tilt handles work from a saved start too.
  - `doc.commit()` compares the before and after data shape by shape. If nothing changed, it records no step. Otherwise it records one step, raises the version of each changed shape and sends `changed`. The label becomes the status message.
  - `doc.cancel()` puts the before state back.
  - `doc.edit(label, fn)` is `begin`, `update(fn)` and `commit` in one call, so there is one code path.
  - If an edit throws, the document puts the before state back, records no step and shows the error in the status line.
  - Undo, redo and Open first cancel the active tool, which closes any open `begin`. Open is one undo step.
  - Undo keeps plain data in memory and never writes or checks file text.
- `session.js`. Holds the live settings, the camera as plain `{ position, target }`, the selection, the open object and the library save frame. It loads the settings from the saved preferences and lays a file's settings over them for this session only. Only a change that the user makes in the menus goes back to the preferences. After an orbit stops, the stage writes the camera into the session. After Open, the stage reads it back. Every change sends `changed`.
- The selection holds `{ objectId, kind, id }` tags, the same tag shape that picking returns. Select fills it with whole pieces outside the open object and with single items inside it. Shift-tap adds to it and takes out of it. Join reads the objects it holds, and Move moves its points in the open object.
- The chosen face is `{ objectId, faceId }` when the selection is exactly one face of the open object, and null otherwise. The session works it out from the selection, so it has no state of its own.
- `fileActions.js`. Save writes `doc.toData()` plus the session's camera and settings as `view`. A library tile writes `scene.extract([objectId])` with no `view`. Open replaces the document. Copy writes the same text as a tile. Dropping a file, adding a tile and Paste all run the insert scene data edit. The library save frame sets the session's save frame to the tile's object ids. The scene view then hides everything else, and nothing replaces the document.
- `workerJobs.js`. Runs a job in a worker, with cancel and a time limit. It does not know what the job does.
- `backgroundEdits.js`. A slow edit in a worker. It holds the document until the result is in, so no other change can come between. A stopped edit changes nothing. Cut uses it.
- `objectActions.js`. Done closes the open object. Join, Separate, Clean up and "Make new object" are one undo step each, and they move the selection to the new ids through the maps that the edits return. Clean up works on the open object and welds points closer than the Clean up distance setting, 1 mm at first. `cleanUpPreview()` and `cleanUpPreviewText()` give what Clean up would change and its status text, and keep the last preview until the shape or the distance changes.

### query/, tools/, input/, view/, ui/: what the user touches

- `query/viewport.js`. The viewport object: `toScreen`, `rayAt` (a ray from a screen point), `pixelSizeAt` (the size of one pixel at a depth), `viewDirectionAt(point)` and `lookDirection()`, the one direction the camera looks along. Picking, snapping and the tools get the camera only through it.
- `query/picking.js`. Hit tests against the scene data and the mesh cache, not the render meshes. Hidden faces then still work for Cut and Select. Every hit is a `{ objectId, kind, id }` tag.
- `query/snapping.js`. Snaps in world space across all objects. The start and the end of a line follow one set of rules. Snapping to a line uses the drawn curve, not the straight line. Each call takes one options object, such as `{ exclude, extraPoints, lines, onPlane }`. With `onPlane`, only points and lines on that plane pull. The snapping code never knows which tool called it.
- `tools/`. `drawTool`, `selectTool`, `moveTool`, `extrudeTool`, `eraseTool` and `cutTool`, each following the tool interface below. `lineDrag.js` is "a fixed start and a snapped end" with axis lock and the drawing plane. `lineDrawing.js` builds on it and owns how a line is drawn: the start, the plane, the snapping, the closing, the curve and the feedback. The `lineKind` setting picks a hand-drawn line, a true circle or a true arc there. Draw and Cut both use it, so they differ only in where a line can start in empty space and in what a finished line becomes. Move uses `lineDrag.js` on its own. Extrude does not, because a face can look in any direction and not only along X, Y or Z. `faceHandles.js` holds the size and tilt handles that Extrude shows on the chosen face. With a face chosen, the line starts and stays on that face's plane. `workObject.js` holds the one rule for which object a press works on. A press that starts on a point, line or face of an object works on that object. Else it works on the open object, else on the object under the line's end, else on a new object. Draw and Move use the rule and open that object. The format's open object rules in [format-v4.md](format-v4.md) cover the rest.
- `input/pointer.js`. Pointer events to tool calls. It decides between drawing, panning and orbiting, and reads the pointer type for later pen and touch rules. It keeps the last pointer event. If the modifier keys, the settings or the camera change, it calls the tool's `move` again with that event. A drag then follows the change. Moves and replays wait for the next frame and reach the tool as one call.
- `view/`. `stage.js` holds the renderer, camera, controls and resize, and fills in the viewport. `palette.js` holds every color, read from CSS variables. `sceneView.js` turns the scene into Three.js objects. `overlay.js` draws the active tool's feedback. `cutPreview.js` draws the cut plans. `cleanUpPreview.js` draws what Clean up would change. `drawPlaneMaterial.js` is the drawing plane's look.
- `ui/`. `commands.js`, `menus.js`, `controls.js`, `dropdowns.js`, `status.js`, `tooltips.js`, `previewWatch.js`, `libraryPanel.js` and `objectBar.js`. `commands.js` is a table of plain data: each command has a name, a key and a tooltip. `main.js` attaches the actions by name. Keys, buttons and tooltips all read the table.

`main.js` creates every part and passes each one what it needs. `debug.js` builds `window.lineCube`.

## The tool interface

A tool is a plain object made by `createXTool(context)`. The context holds the document, the session, the viewport, picking and snapping.

```
{
  name,
  start(),         // optional: the tool becomes active
  stop(),          // optional: another tool becomes active
  down(event),
  move(event),     // event.pressed tells a drag from a hover
  up(event),
  cancel(),        // drop the drag and the tool state, never edits
  clear(),         // optional: Escape with no drag running
  feedback(),      // plain data for the view and the status line
}
```

- `feedback()` returns `{ lines, plane, markers, highlight, status, cursor }`, in world space. The view draws it after each call. A tool never touches Three.js objects or the DOM.
- One rule decides between an edit and feedback. A change to the scene goes through the document, and the scene view shows it. Everything else is feedback. Draw's live line is feedback until you let go. Move, Extrude and Erase change the scene live through `begin` and `update`.
- Escape, `pointercancel`, a tool switch, Open, undo and redo call `cancel()`. If no drag runs, Escape calls `clear()` instead. Select's `clear` empties the selection. Cut's `clear` removes the cut lines as one undo step.

## Where things go

| To add | Do this |
|---|---|
| A tool | One file in `tools/` that follows the tool interface, and one row in `ui/commands.js`. |
| A setting | One entry in `core/settings.js`. The menus, the preferences and the file read that table. |
| A file field | One row in the field table in `format/sceneFormat.js`. Edits that make that item set the field. |
| A curve type | One entry in `core/curves.js`. |
| An edit | One function in `modeling/edits.js`. A tool calls it through `doc.edit` or `doc.update`. A large edit, such as clean up, gets a file of its own in `modeling/`. |
| Code that makes, changes or measures a shape | A function in `modeling/`, with plain named inputs, also when only one tool needs it now. |
| An edit that takes long enough to freeze the page | A handler in `editWorker.js`, started with `backgroundEdits.run`. |
| A rule about what one tool takes or keeps | That tool's own code: its file in `tools/`, or `cut/` for Cut. |
| A command or key | One row in `ui/commands.js`, with its action attached in `main.js`. |
| A color | One CSS variable, read in `view/palette.js`. |
| A shared tolerance | `core/tolerances.js`. |
| Small math on positions | `core/planar.js`. For lines as lists of points, `core/paths.js`. For flat areas, `core/flatAreas.js`. |
| A piece of state | Ask the two questions in "Three kinds of state". |

## How the code reads

- Each folder has a short `README.md`: its job, the layers it imports from and how to add the common thing in it.
- Each file starts with one or two comment lines that give its job.
- Each function does one job. If a function needs comments to mark its parts, split it at those comments.
- Parts are made by `createX(needs)` functions that take what they use as arguments. Nothing keeps state at the top of a module, except constants.
- Data between layers is plain objects and arrays, never Three.js scene objects or DOM nodes.
- Names come from the glossary, in full words.
- Comments give the reason, not a retelling of the code.
- Numbers follow the rule in `AGENTS.md`.

## Names

On screen and in the code, these words mean one thing each.

| Word | Meaning | Replaces |
|---|---|---|
| point | A position that lines join at. | vertex, corner |
| line (code: `edge`) | A curve between two points. | segment |
| curve | The type and data of a line's path. | `shape` on edges |
| path | A hand-drawn curve, stored as `[along, side]` pairs when open, or `[x, y]` meters when closed. It was called a stroke in version 3. | stroke, wobble shape |
| closed line | A line whose two ends are the same point, such as a drawn circle. | loop line |
| side | How far an open path point sits off the straight line, as a fraction of its length. | `o` |
| path normal | The normal of the plane a path lies in. | stroke normal, `n` |
| face | A filled area bounded by loops of lines. | |
| loop | A closed list of signed line ids. The first loop of a face is its outline, the others are holes. | ring, outline |
| shape | The points, lines and faces that an object uses. | model (partly) |
| object | One placed shape, with a name and a transform. | |
| open object | The object that a line from empty space goes into. A line that starts on another object goes into that one, and that object opens. | |
| chosen face | The one selected face of the open object. Draw and Cut work on its plane. | |
| scene | All objects and shapes. | model |
| document | The scene and the cut lines, with undo. | |
| session | Settings, camera, selection and other state that Undo leaves alone. | |
| feedback | What a tool asks the view to draw, plus its status and cursor. | overlay state |
| shape version | A number that rises each time a shape changes. Never saved. | |
| cut line | A line drawn with Cut, before you apply the cut. | ghost, pending cut |
| line drag | Dragging out a new line with the pen or mouse. | stroke drag |
| show faces | The setting that fills faces. | autoFaces |
| show points | The setting that draws a ball on each point. | |
| box from three lines | The Draw setting that finishes a box from three lines. | boxMode |

Function names follow the same words. Examples: `joinPoints`, `findPointNear`, `pointPosition`, `fillFacesAround`, `pathFromWorldPoints` and `patchMesh`. Variables get full names, not single letters such as `M`, `P`, `T`, `N` and `L`.

## Test shapes

`test/shapes/` holds version 4 files. Tests build the first ones in code. The set is a box, a box with a tunnel (the donut) and a face with a hole. It also has a shape with several drawn paths, one of which doubles back, a disc whose outline is one closed path, and a scene with pending cut lines. Save writes version 4, and the user can draw more test shapes in the app. Most bug report files in `test/shapes/bugs/` are version 3, so the tests also open old files.

## Order of work

Each step is one branch. A helper does it in its own worktree and runs its own dev server on its own port. I review the diff and run the checks, then merge to main and push. Each step writes or updates the `README.md` of every folder it touches.

Checks for every step:

- `npm test` and `npm run build`.
- From step 6 on, a browser check in my own test page. It opens each test shape with `?scene=test/shapes/<file>.json`, checks the point, line and face counts, and runs a fixed script through `window.lineCube`: draw, erase, cut, undo, save, then reload and compare the counts. The script runs the parts whose tools exist at that step.

Steps:

1. Core. Add Vitest and `npm test`. Add the import test for the layers. Add `core/tolerances.js`, `core/settings.js`, `core/planar.js`, `core/curves.js` and `core/strokeFit.js`, with tests. The stroke fit tests include a deliberate zigzag that must survive.
2. Format. Add `format/sceneFormat.js` with its field tables and tests: v3 to v3 gives the same bytes, and each reader error names its exact place. Add the test shapes.
3. Shape data. Add `doc/shape.js`, `doc/scene.js`, `doc/faceFinding.js` and `doc/edits.js`, with tests for each edit and for face finding.
4. Document, session and storage. Add `app/document.js`, `app/session.js`, `app/fileActions.js` and `storage/`. Tests cover undo, redo, drag cancel, an edit with no change and an edit that throws. They also cover shape versions, bad settings in a file, a blocked browser store, and save then open.
5. Meshing. Add `mesh/meshing.js` and `mesh/meshCache.js`, with a test that every line shared by two faces gives the same points in both.
6. The switch. Build the app on the new layers: `view/`, `query/`, `input/pointer.js`, `tools/lineDrag.js`, `tools/drawTool.js` and `ui/`, without the library panel. Draw, undo, save, open and show faces work. Delete `model.js`, `geometry.js`, `snapping.js`, `selectTool.js`, `sceneFile.js`, `tooltips.js` and the old code in `main.js`. Select, Move, Erase, Cut and the library are missing until their steps.
7. Library. Add `ui/libraryPanel.js` on `fileActions.js`, the session's save frame and `storage/libraryDB.js`. Delete `library.js`.
8. Select, Move and Erase.
9. Cut. First prove that Manifold loads under Vitest. Then add `cut/plan.js`, `cut/apply.js`, `cut/cutPlans.js`, `tools/cutTool.js` and `view/cutPreview.js`. Tests in Node check the volumes from the tunnel fix. Delete `cut.js`.
10. Objects. Add the open object, the "Drawing in" bar, Done, Join, Separate and "Make new object". Join and Separate return a map from old ids to new ids, so the selection follows the points. Snapping shows "point" for a join and "point · Table" for a line-up only. Library tiles come in as their own object.
11. Finish. Delete dead code, check names against the glossary, and add an architecture section to `README.md` that points at the folder notes.

Textures, glTF export and animation come after this plan. The format, the curve table and the meshing layer leave room for each of them.

## Bugs the rebuild fixes

- Bad settings in a file are applied and saved for good (step 4).
- A blocked browser store stops start-up (step 4).
- ⇧⌘S during the library save frame saves the trimmed scene (step 7).
- Deliberate zigzags get smoothed away, and detail depends on zoom (step 6).
- Ids depend on what happened earlier in the session (step 3).
- A face split ignores where the line runs, and only 3 and 4 line loops become faces (step 3).
- Erase merges faces that are bent, not flat (step 3).
- Gaps where a 4-sided face meets another face (step 5).
- Hidden faces break picking for Cut and Select (step 6).
- The start and the end of a line follow different snap rules (step 6).
- Line snapping uses the straight line, not the drawn stroke (step 6).
- Select misses tunnel lines after a cut (step 8).
- Cut ignores wobble, adds float32 noise, uses tolerances that do not agree, can crash on a short outline, and wipes face fields (step 9).

## Risks

- Nobody knows yet whether Manifold and Three.js run under Vitest in Node. Step 9 tests this first, before the Cut code. If they do not, the cut tests run in the browser.
- Nobody knows yet whether points rounded to 6 decimals stay flat enough for Cut. The step 9 tests cover it.
- The defaults for stroke tolerance and maximum points need to feel right. The user tries them after step 6.
- Comparing every shape on each drag move gets slow on big scenes. The compare runs shape by shape, and a shape that did not change gives the same data object each time, so only the changed shape costs time.
- Main is missing tools between steps 6 and 9.
