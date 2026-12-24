# tools/

The tools: what happens while the pen is down. A tool gets plain events, asks query/ where things are, changes the document through `edit` or `begin`, `update` and `commit`, and returns its feedback as plain data. A tool never touches Three.js objects or the DOM, so every tool runs in Node tests.

Imports from: `query/`, `cut/`, `doc/` and `core/`, and math types from Three.js. Files in `tools/` may import each other. The document, the session, the viewport, picking and snapping come in as needs.

| File | Job |
|---|---|
| `lineDrag.js` | A line from a fixed start to a snapped end: the axis lock, auto direction, the drawing plane and the pen path for a drawn line, open or closed. Draw, Move and Cut use it. Cut passes the face's normal to `strokePath`, so a cut line's wobble lies on its face. With `facePlane`, the chosen face's plane, the end moves on that plane: a locked axis that lies on the face keeps the line on that axis, and any other locked axis gives a free line on the face. Auto direction picks among the axes that lie on the face, and gives a free line when fewer than two do. |
| `facePlanes.js` | A face's plane in world space, `{ origin, normal, reach }`, and the chosen face's plane. A bent face gives its best-fit plane, and `reach` is how far its own lines stray from it. Draw and Cut use it. |
| `snapFeedback.js` | The feedback that Draw and Move share: the marker for each snap, the status text for a drag, and whether the end lands on a point. A point that the line joins reads "point" in orange. A point of another object reads "point · Table" in grey, because the line only lines up with it. |
| `drawTool.js` | The Draw tool. Press on the ground or a point, drag, and let go to add the line in one undo step. With a face chosen, the line starts and stays on that face's plane in place of the ground, only points on that plane pull, and its wobble lies on the plane. Each line goes into the open object, and its ends join only points of that object. With nothing open, a line that starts on a point of an object goes into that object and opens it. If only the end is on a point of an object, the end's object gets the line. If both ends are on points of two objects, the start's object wins. A line that touches no object makes a new object and opens it. A line that touches nothing else in the open object becomes the session's loose line, for the "Make new object" button. |
| `selectTool.js` | The Select tool. Outside the open object, a tap on a point, line or face selects the whole connected piece it belongs to. In the open object, a tap selects only the point, line or face under the pen. One face selected on its own is the chosen face. Shift-tap adds to the selection, or takes out what is all selected already: one item in the open object, and a whole piece anywhere else. Shift-tap on empty space does nothing, and a Shift-tap never counts toward a double-tap. Double-tap an object to open it. Tap empty space to select nothing and close the open object. Escape selects nothing. The selection lives in the session as tags. |
| `moveTool.js` | The Move tool. Press on a point and drag it. Lines and faces that use the point bend with it. Let go on another point of the same object to join the two points. The join fills the new loops around the kept point, but never a loop inside a closed solid, and it removes faces that it closes inside a solid (see "Inside faces" in `doc/README.md`). A drag that starts on a selected point, line or face of the open object moves the whole selection in that object: its points, the ends of its lines and the corners of its faces. The pen's spot snaps, and the other points move by the same offset. Only a grabbed point joins. One drag is one undo step, and Escape puts the points back. |
| `eraseTool.js` | The Erase tool. Tap or scrub over points and lines to erase them. One scrub is one undo step. |
| `cutTool.js` | The Cut tool. A drag that starts on a face, a line or the end of a cut line adds a cut line in world space. With a face chosen, cut lines start and stay on that face's plane, whatever face is nearer the pen, and only points and lines on it pull. A tap on a pink cut plan applies it with `cutEdit`. A face between the pen and the pink piece blocks the tap, unless the plan's outline lies on that face: on a bent face the pink piece is flat and sits a little behind the drawn face. `clear` removes every cut line. It also gets `cutPlans` from `cut/cutPlans.js`, and its feedback `highlight` holds the cut plan under the pen. |

## The tool interface

`createXTool(context)` gets the same context for every tool: `{ document, session, viewport, picking, snapping }`. It returns:

```
{ name, start(), stop(), down(event), move(event), up(event), cancel(), clear(), feedback() }
```

- `start` and `stop` run when the tool becomes active or stops being active. Both are optional.
- An event is `{ screen, samples, pressed, keys: { shift, alt, meta, control }, settings, time }` from `input/pointer.js`. `settings` is the frozen session settings at that moment. `time` is in milliseconds, so Select can tell a double-tap. Select reads `keys.shift` to add to the selection.
- `cancel` drops the drag and never edits. Escape, pointercancel, a tool switch, Open, undo and redo call it. `clear` runs for Escape when no drag is going.
- `feedback()` returns `{ lines, plane, markers, highlight, status, cursor }` in world space. `lines` is a list of `{ points, style }`, where style is `x`, `y`, `z`, `free`, `point`, `cut`, `ink` or `guide`. `plane` is the drawing plane from `lineDrag.plane()` or null. `markers` is a list of `{ position, kind, label?, radius?, tone? }`, where kind is `snapped`, `free` or `near`. Tone `lineUp` draws a snapped marker in grey. `status` is the live text for the status line: a plain string, or `errorText(text)` from `core/statusText.js` when the tool refuses, so the status line flashes orange. Cut uses an error text for its start hint after a press off the shape, and for the reason the cut lines give no cut.

## How to add

- **A tool.** Make `tools/<name>Tool.js` with `createXTool(context)` and the interface above. Add it to the `tools` map in `src/main.js`, add its name to the `tool` choices in `core/settings.js`, add a `<name>Tool` row to `ui/commands.js` with its key, and add a test in `test/tools/` that checks its feedback and the edit it makes.
- **A line style or marker kind.** Return it in the feedback, then draw it in `view/overlay.js` with a color from `view/palette.js`.
