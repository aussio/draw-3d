# ui/

The panel, the library column, the object bar, the status line and the tooltips. The panel is built from two tables: the command table in this folder and the settings table in `core/settings.js`. Clicks and keys go back to `src/main.js` by command name, and `main.js` decides what each command does.

Imports from: `core/`, `format/`, `doc/` and Three.js math. The library panel reads a tile's scene and measures its box, so it can place a new tile beside the scene. Files in `ui/` may import each other. The session and the command handlers come in as needs.

| File | Job |
|---|---|
| `commands.js` | `COMMANDS`, every button and key as a plain data row: `{ name, label, key, otherKeys?, group, tooltip, setting?, value?, backTo?, whileTyping?, preview? }`. `otherKeys` lists more keys for the same row: Delete runs on Backspace and on Delete. A row with `preview` names the preview that shows while the pointer is on its button, such as `'cleanUp'`. A row with `whileTyping` also runs while a text box has focus, such as the tile name box. The `library` group holds Save to library, and the `saveFrame` group holds the buttons on the save frame. The `objects` group holds Join, Separate, Clean up and Delete in the panel. The `objectBar` group holds Done and New object, and the `looseLine` group holds "Make new object". Also `findCommand(keyEvent)`, `keysOf(row)`, `settingValueAfter(row, current)` and `keyHint(row)`. |
| `panel.js` | Builds the panel's sections from `LAYOUT`, sends each click or change on by name, and shows the current settings again on `sync()`. A slider row can list its `stops` in place of a step, as Clean up distance does: 0.5 mm steps up to 10 mm, 1 mm steps up to 30 mm, then 2 mm steps up to 50 mm. `sliderScale` turns a slider position into a value and back. |
| `previewWatch.js` | Watches the panel controls with a `data-preview` name. `shown` is the name of the preview to draw: while the pointer is on the control or holds the slider, and for a moment after the slider last moved. `main.js` reads it each frame. |
| `libraryPanel.js` | The library column, its tab and the save frame. `createTileList` holds the tiles and runs save, add and delete through `app/fileActions.js` and `storage/libraryDB.js`. When something is selected, the save frame holds only the objects with the selection, as the old app saved only the selected shape. `createLibraryPanel` builds the page parts and shows the frame while the session has one. It also holds the plain helpers for the frame square, the default name, the search and the tile placement. |
| `objectBar.js` | The "Drawing in: Box" bar with Done and New object, shown while an object is open, and the small "Make new object" button. The button follows the loose line on screen each frame. `objectBarText` and `looseLineSpot` are the plain helpers the tests check. |
| `status.js` | The status line: the tool's live text, a short message after an action, and the counts from `sceneCounts(scene, cuts)`. Each text is a plain string or an error text from `core/statusText.js`. An error text shows in dark orange, and the bar turns orange for a moment when the error first shows. A live error that stays the same flashes only once, not every frame. The same error message after a new action flashes again. The colors and the fade time are at the top of `#status` in `style.css`. |
| `tooltips.js` | One shared tooltip for every panel control with a `data-tip` text. |

## How to add

- **A command.** Add a row to `COMMANDS`. A row with `setting` and `value` sets that value. A row with `setting` and no value flips a true or false setting. Any other row needs an entry in `ACTIONS` in `src/main.js`. Put it in the panel through its `group` or a `{ command }` item in `LAYOUT`. `test/ui/commands.test.js` checks that names and keys are unique.
- **A setting control.** Add the setting to `core/settings.js`, then a row to `SETTING_CONTROLS` in `panel.js` with its label, tooltip, step or stops, format and optional `preview`, and a `{ setting }` item in `LAYOUT`. The panel test fails until every setting has a place.
- **A panel section.** Add one entry to `LAYOUT` with a title and its items.
- **A message that says no.** When an action did not happen or failed, return `errorText(text)` from `core/statusText.js` in place of the plain string, so the status line flashes. A normal result stays a plain string.
