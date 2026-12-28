# format/

Reads, checks and writes scene files in format version 4, as [docs/format-v4.md](../../docs/format-v4.md) describes. It also reads version 3 files ([docs/format-v3.md](../../docs/format-v3.md)) and upgrades each `stroke` curve to a `path` as it reads them. `sceneFormat.js` has three functions:

- `readScene(text)` turns the text of a file into plain scene data. It throws on the first problem.
- `writeScene(data)` turns plain scene data into the text of a file. The same data always gives the same bytes. It throws on data that the reader would refuse, including NaN and Infinity.
- `checkScene(data)` gives the first problem in plain scene data, or `null`.

Nothing here touches the DOM, keeps state or knows about undo. The file actions in `app/` and the library panel in `ui/` call these functions.

Imports from: `doc/` and `core/`. It reuses the curve table's `check` and `closedAllowed`, and the `segments` and `detail` limits in `core/settings.js`. The id rules and the default transform come from `doc/scene.js`. The defaults of lines and faces come from `doc/shape.js`.

## Plain scene data

Plain scene data follows the file, with three differences:

- It is `{ model, view }`, without `format` and `version`.
- A point is `{ id, position: [x, y, z] }`. The file writes it as `[id, x, y, z]`.
- `readScene` fills in every default. A straight line has `curve: { type: 'line' }`, a missing `nextId` becomes one more than the largest id, an object with no shape has `shape: null`, and a file without a view gives `view: null`.

`writeScene` and `checkScene` accept data with any key that has a default left out. The writer always leaves defaults out of the file. Lists keep the file's order in memory, and the writer sorts the lists of items with ids. The full list of keys is at the top of `sceneFormat.js`.

`view` is `null` or `{ camera, cuts, settings }`. The reader keeps `settings` exactly as the file has them, even values that the settings table would refuse. The app tests them with `checkSettings` from `core/settings.js` when it opens the file, so a bug file still shows what the user had.

## Problems name their place

Each problem starts with its place, written as a path from the top of the file, for example `model.shapes[0].edges[12].b: point 57 does not exist`. List positions are the positions in the file, or in the plain data that `checkScene` got. Point parts use the file's array positions: `points[3][0]` is the id, and `points[3][1]` to `points[3][3]` are x, y and z. A problem with the whole text, such as bad JSON or a file over 64 MB, starts with `file:`.

## How to add a file field

1. Add one row to the item's field table in `KINDS`, in the place the spec's key order gives it. Give it `required: true` or a `default`, and a `check`, or an `item` or `list` kind for nested items. The reader, `checkScene` and the writer all walk this table, so they pick the field up from that row.
2. If the field only makes sense next to other fields, such as a link to another id, add that check to the link checks in the same file.
3. For a field that the reader refuses today, such as `uv` or `parent`, replace `notSupported: true` with the real row when its feature lands.
4. Add a test in `test/format/sceneFormat.test.js` for each new problem, with its exact place.
5. Update the edits that make that item, so they set the field.
