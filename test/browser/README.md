# Browser check

`check.js` runs in the app page through `window.lineCube`. It checks one test shape from `test/shapes/` from start to end, the way a user would use it. The Node tests cannot check this part, because it needs the real page, the real camera and WebGL.

For the shape that `?scene=` opened, the check runs these steps in order:

1. The point, line, face and cut line counts match the file.
2. Draw a line on the ground with a pen drag, through `lineCube.drag`. No object is open, so the line makes a new object and opens it.
3. Undo it, then redo it.
4. Scrub across the line with Erase. The counts go back to the file's counts. Undo the erase in one step.
5. Add `box.json` beside the scene, draw a square of cut lines on its top face with the Cut tool, wait for the cut plan and tap it. The box gets a square tunnel. Undo then takes back the cut, the cut lines and the box.
6. Save the scene to text, open that text again, and compare the counts. Saving the opened text must give the same text.
7. Open the library save frame. The frame holds every object, and the counts and the scene text do not change.
8. Save a tile and find it in the list. It has a picture, and its counts match the drawn scene.
9. Add the tile with an object open. The counts double. The tile comes in as its own objects, so the open object stays open and gains nothing.
10. Undo the tile in one step, then delete the tile.

## Run it

1. Start a dev server on a free port from the repo folder, such as `npx vite --port 5186 --strictPort`.
2. Open `http://localhost:5186/?scene=test/shapes/box.json` in a new browser page. Use a page with its own browser storage, such as an isolated context, because the library steps write tiles to IndexedDB.
3. In that page, run this in the console or through a browser tool:

   ```js
   const check = await import('/test/browser/check.js');
   await check.runCheckOnPage(window.lineCube);
   ```

4. Read the result. Each step gives `passed`, `failed` or `skipped`, with a note. After a failed step, the rest are skipped.
5. Repeat steps 2 to 4 for each file in `test/shapes/`.
6. Read the page's console and make sure that it shows no errors.

## Add a step

Add one row to `STEPS` in `check.js`: `{ name, run(check) }`. `run` throws on a failure and may return a short note. `check` holds `lineCube`, `fileCounts` and the counts after earlier steps, such as `drawnCounts`. A step that cannot run yet gets `skip` with the reason instead of `run`.

## window.lineCube

`src/debug.js` builds it. It holds `doc`, `session`, `fileActions`, `objectActions`, `libraryPanel`, `viewport`, `picking`, `snapping`, `cutPlans` and `ready`, a promise that settles after `?scene=` loads. It also has `tool()`, `counts()`, `sceneText()`, `openText(text, name)`, `run(commandName)`, `drag(screenPoints, keys)` and `toScreen(worldPoint)`.
