# view/

Everything Three.js draws: the renderer, the camera, the scene from the document, and the active tool's feedback. Colors come from CSS variables in `src/style.css`, so a color is tuned in one place.

Imports from: `query/`, `mesh/`, `core/` and Three.js. Files in `view/` may import each other. The document, the session, the mesh cache and the viewport come in as needs.

| File | Job |
|---|---|
| `stage.js` | The renderer, the camera and its controls, the lights, the grid and the axis lines. It fills in the viewport after each camera move and writes the camera to the session once it stops. `setHelpersVisible` hides the grid and axis lines during the library save frame. `showPositions(positions)` moves the camera straight back until they are in view. `takePicture({ x, y, size })` draws one frame and returns the square as a JPEG data URL for a tile picture. |
| `palette.js` | `readPalette(root)` reads every color from the CSS variables, and throws if one is missing. |
| `sceneView.js` | One group per object: lines from the mesh cache, faces from the same cache when Show faces is on, and points that grow near the pen. When Show lines or Show points is off, only the selected lines or points draw. While the session has a save frame, it draws only the objects in that frame. The selected points, lines and faces get the selection colors, except while the save frame is up. The open object sits inside a dotted box, and the other objects fade. A selected item keeps the selection color, even in a faded object. |
| `overlay.js` | The tool's feedback. Live lines, the guide and the drawing plane go in the 3D scene. The pen ink, the snap markers and the handles go on the flat `#ink` canvas. |
| `cutPreview.js` | The pink cut lines with a dot at each end, and for each cut plan the see-through piece the cut would remove, a faint copy over everything and its outline. `frame(highlight)` draws the plan under the pen brighter. It hides during the save frame. |
| `cleanUpPreview.js` | The Clean up preview. `show(preview)` takes the lists from `objectActions.cleanUpPreview()` and draws the points as balls and the lines in blue-green over everything, and the faces in a light see-through blue-green. It rebuilds only when it gets a new preview. `show(null)` hides it. Blue-green keeps it apart from the orange selection, the pink cut lines and the orange error flash. |
| `openingsView.js` | Show openings. `show(found)` takes what `modeling/openings.js` `findOpenings(scene)` found and draws, on every object, the lines with only 1 face in purple and the lines with 3 or more faces in green, over everything and wider than the shape's lines. It rebuilds only when it gets a new result. `show(null)` hides it. Purple and green keep it apart from the orange selection, the pink cut lines, the orange error flash and the blue-green Clean up preview, which draws on top of it. A second one shows the warning after an edit: `show` also takes `crossings`, drawn in purple, and `frame(opacity)` fades it. |
| `drawPlaneMaterial.js` | The drawing plane's shader: a grid that fades with distance, and the rail of a locked axis. |

## How it fits together

`src/main.js` makes the stage first, then the scene view and the overlay. The stage runs the frame loop and calls each `onFrame` listener before it draws. Each frame, `main.js` asks the tool for its feedback and hands it to `overlay.draw(feedback, { gridSize, hideMarkers })`. The scene view rebuilds after every document change, after Show faces, Show lines, Show points or the selection changes, when the open object changes, and when the save frame opens or closes. A rebuild draws only the objects whose look changed, and keeps the others, so dragging a small object stays quick next to a large one. The cut preview rebuilds after every document change, when the save frame opens or closes, and when cut plans arrive. While Show openings is on, `main.js` finds the openings again after every document change, when the switch changes, and when the save frame opens or closes, never each frame. They hide while the save frame is up, so the tile picture leaves them out.

## How to add

- **A color.** Add a variable to the `:root` block in `src/style.css` and one row to `COLOR_VARIABLES` in `palette.js`. Use it as `palette.<name>`.
- **A feedback line style.** Add it to `LINE_STYLE_COLORS` in `overlay.js`. A style that needs a different look gets its own branch in `lineObject`.
- **A marker kind.** Add a draw function in `overlay.js` next to `drawSnapped` and `drawFree`, and choose it in `drawMarker`.
- **Something drawn per object.** Add it in `objectGroup` in `sceneView.js`, from scene data or the mesh cache only. Add everything it depends on to `lookKey`, or the object keeps its old look.
