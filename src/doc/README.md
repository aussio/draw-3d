# doc/

The drawing as data: the shapes, and the objects that place them. The code that makes and changes shapes is in `modeling/`, and it works through the functions here. This folder never reads settings. Nothing here touches the DOM or uses Three.js scene objects. Three.js math classes are fine.

Imports from: `core/`. Files in `doc/` may import each other.

| File | Job |
|---|---|
| `shape.js` | The points, lines and faces of one shape, the one id counter they share, and lookup maps for the queries. It also holds the default fields of lines and faces, and small helpers such as `edgeIdsOf`, `facesAtPoint`, `otherEnd` and `removeUnused`. |
| `linePath.js` | Where a line of a shape runs, as points. `linePoints(shape, edge)` gives one line from `a` to `b`. `entryPath` gives one loop entry in its own direction, and `loopPath` gives a whole loop. All other code reads lines from here. |
| `scene.js` | Objects and shapes, the model-wide counter for `s` and `o` ids, plain data in and out, `extract`, and the one conversion between world space and object space. `objectName(object)` gives the name to show, or "Object 4" for an object with no name. The id letters, the id pattern and the default transform are here too. |

Items in a shape are frozen. Other code reads them, and changes them only through an edit. `shape.toData()` is frozen too, and gives the same object until the shape changes, so comparing a shape that did not change costs nothing. Copy it with `structuredClone` before you change it. `scene.toData()` gives exactly the `model` part of plain scene data, so `writeScene({ model: scene.toData(), view })` writes a file. Edits take positions in object space. A tool converts through `scene.space(objectId)`.

New points round to the file's 6 decimals when an edit makes them. Ids come only from the counters, so the same edits on the same scene always give the same ids and the same file bytes.

Every change to a shape goes through an edit in [src/modeling/](../modeling/README.md). To add an edit, see "How to add an edit" there.
