# Line Cube

A small experiment in making 3D shapes by drawing their lines, instead of using extrude and split tools.

## Run it

```sh
npm install
npm run dev
```

Open the address that Vite prints (for example `http://localhost:5173`).

## How it works

- Every line is drawn along a guide through its start point: the X, Y or Z axis, or a flat plane. This is how a 2D pen position becomes a 3D point.
- In Auto mode, the app picks the axis that best matches the way the pen moves on screen. Press X, Y or Z to lock an axis.
- The end of a line snaps to an existing point, to "level with another point" (shown with a dashed orange guide), or to the grid. Hold Shift to turn snapping off.
- Flat markers show the snap state. A solid orange dot with a label means the line snapped. A dashed ring marks a snap spot nearby, and its size is the snap distance. A hollow dot means no snap.
- While you draw, a light grid shows the flat plane the line is in, and a colored stripe shows the axis it slides along. Turn it off with "Show drawing plane" (N).
- The wobble of your stroke is kept. It is stored relative to the straight line, so moving a point keeps the hand-drawn look. The Hand wobble slider scales it for every line.
- The black balls on the corners stay small while the pen is far away. They grow to full size when the pen comes within about 120 pixels.
- When a new line closes a loop of 3 or 4 lines, the loop fills in as a face. A line drawn across a face splits it in two, and erasing that line joins the halves again. 4-sided faces use a Coons patch (a surface stretched between four curves), so wobbly or bent sides still give a smooth face.
- "Box from 3 lines" finishes a box when you draw three lines out of one corner. The 9 new lines copy the wobble of the three you drew.
- The Move tool drags a point. Lines and faces that use the point bend with it. The point snaps onto other points the same way the end of a new line does. If you let go on top of another point, the two points join into one. A line between them disappears, and a closed loop of 3 or 4 lines fills in as a face.
- The Select tool selects the whole connected shape when you tap a point, line or face. Drag one of the three rings around it to turn the shape around X, Y or Z. The turn snaps to 15° steps when it gets close to one. Hold Shift to turn freely.
- The Cut tool cuts pieces out of a closed shape (a shape where every side has a face). Cut lines start on a face, on a line of the shape, or on the end of another cut line. A cut line can run past the edge of the shape. Only the part on a face counts.
  - If the cut lines on one face close off an area, a pink preview shows that area cut straight through the whole shape. A line that does not close anything off shows no preview.
  - A cut line on another side narrows the cut down. It acts as a knife that goes straight into the shape. For example, outlines on two sides of a corner leave only the corner block.
  - A cut line on another side that starts at the first face and runs in the direction of the cut sets how deep the cut goes.
  - Tap the pink part to cut. A drag draws a new cut line, even on top of the preview. Press Esc to remove the cut lines.
  - The faces can point in any direction, but each face must be flat. The cut works with planes, so it does not depend on the grid. Lines that stay where they were keep their wobble. New lines copy the wobble of the cut line they follow. On a cut straight through, the outline on the far side copies the wobble of the cut line on the near side. Other new lines copy a parallel line of the shape.
  - The pink preview has the same wobble as the result. The app does the cut on a copy of the shape, keeps the piece that the cut removes, and draws that piece in pink.
  - The solid math uses Manifold (the `manifold-3d` package), an open-source library for cutting and combining solid shapes.
  - Cut lines are drawn along X, Y or Z for now, so you can draw them only on faces that are flat to the grid.

## Shape library

The library is a narrow column on the right edge with a picture of each saved shape. Tap the "Library" tab on the right edge to open it, and the › button to slide it away again. The search box shows only the shapes whose name has the text you type.

- Press ⌘S (or Ctrl-S), or tap "Save to library" at the bottom of the menu. A square frame comes up over the middle of the view, with a box for the name.
- While the frame is up, a plain drag turns the view, Shift-drag slides it, and scroll zooms. The pen does not draw. The grid, the axis lines and the cut lines are hidden, so the view shows what the picture will look like.
- Press Enter (or tap Save) to save. The picture is what is inside the square, with the same lights and colors as the scene. Esc (or Cancel) closes the frame without saving.
- If the Select tool has a shape selected, only that shape is saved. Otherwise the whole scene is saved. Cut lines are not saved.
- Tap a picture to add that shape to the scene, with its wobble and faces. If it would overlap what is already there, it goes to the right of it. Undo takes it back.
- Move the mouse over a picture and tap × to delete it. The tile asks you to confirm first.
- The shapes are kept in the browser (IndexedDB), so they stay after a reload. They are kept per browser and per address.

## Files

- `src/model.js`: points, lines, faces (with holes), box completion, cut lines, undo snapshots.
- `src/cut.js`: finding the cut from the cut lines, the pink preview, and doing the cut with Manifold.
- `src/snapping.js`: pen position to 3D point, axis choice, snapping, wobble capture.
- `src/geometry.js`: face meshes, including faces with more than 4 corners.
- `src/selectTool.js`: selecting a connected shape and turning it with the rings.
- `src/main.js`: scene, pen input, panel and keyboard.
- `src/library.js`: the shape library column, the save frame and the picture, and the browser storage. The storage is a small object with `list`, `add` and `remove`, so it can be swapped for files later.
- `src/tooltips.js`: the panel tooltips. Every control in `index.html` has a `data-tip` text. When the mouse or pen rests on any part of the control's row, the text shows to the right of the panel.
