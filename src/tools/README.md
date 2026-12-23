# tools/

The tools: what happens while the pen is down. A tool gets plain events, asks query/ where things are, changes the document through `edit` or `begin`, `update` and `commit`, and returns its feedback as plain data. A tool never touches Three.js objects or the DOM, so every tool runs in Node tests.

Imports from: `query/`, `doc/` and `core/`, and math types from Three.js. Files in `tools/` may import each other. The document, the session, the viewport, picking and snapping come in as needs.

| File | Job |
|---|---|
| `lineDrag.js` | A line from a fixed start to a snapped end: the axis lock, auto direction, the drawing plane and the pen path for a stroke. Draw and Move use it, and Cut will too. |
| `snapFeedback.js` | The feedback that Draw and Move share: the marker for each snap, the status text for a drag, and whether the end lands on a point. |
| `drawTool.js` | The Draw tool. Press on the ground or a point, drag, and let go to add the line in one undo step. |
| `selectTool.js` | The Select tool. Tap a point, line or face to select the whole connected piece it belongs to. Tap empty space, or press Escape, to select nothing. The selection lives in the session as tags. |
| `moveTool.js` | The Move tool. Press on a point and drag it. Lines and faces that use the point bend with it. Let go on another point of the same object to join the two points. One drag is one undo step, and Escape puts the point back. |
| `eraseTool.js` | The Erase tool. Tap or scrub over points and lines to erase them. One scrub is one undo step. |

## The tool interface

`createXTool(context)` gets the same context for every tool: `{ document, session, viewport, picking, snapping }`. It returns:

```
{ name, start(), stop(), down(event), move(event), up(event), cancel(), clear(), feedback() }
```

- `start` and `stop` run when the tool becomes active or stops being active. Both are optional.
- An event is `{ screen, samples, pressed, keys: { shift, alt, meta, control }, settings }` from `input/pointer.js`. `settings` is the frozen session settings at that moment.
- `cancel` drops the drag and never edits. Escape, pointercancel, a tool switch, Open, undo and redo call it. `clear` runs for Escape when no drag is going.
- `feedback()` returns `{ lines, plane, markers, highlight, status, cursor }` in world space. `lines` is a list of `{ points, style }`, where style is `x`, `y`, `z`, `free`, `point`, `ink` or `guide`. `plane` is the drawing plane from `lineDrag.plane()` or null. `markers` is a list of `{ position, kind, label?, radius? }`, where kind is `snapped`, `free` or `near`. `status` is the live text for the status line.

## How to add

- **A tool.** Make `tools/<name>Tool.js` with `createXTool(context)` and the interface above. Add it to the `tools` map in `src/main.js`, add a `<name>Tool` row to `ui/commands.js` with its key, and add a test in `test/tools/` that checks its feedback and the edit it makes.
- **A line style or marker kind.** Return it in the feedback, then draw it in `view/overlay.js` with a color from `view/palette.js`.
