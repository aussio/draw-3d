# query/

Questions about what is on screen: where a world position shows, what lies under the pen, and where a line end snaps. The answers are plain data in world space. Nothing here touches the DOM or draws, so every file runs in Node tests with a camera made in the test.

Imports from: `mesh/` and `core/`, and math types from Three.js. Files in `query/` may import each other. The document, the mesh cache and the viewport come in as needs. The camera reaches this folder only through the viewport, which the stage fills in.

| File | Job |
|---|---|
| `viewport.js` | Screen pixels and world positions for the current camera: `toScreen`, `rayAt`, `mixOnScreen` (the spot on a line that shows part of the way along it on screen), `pixelSizeAt`, `backOffToShow` (how far back the camera must go to show some positions), `viewDirectionAt` (the ray to one position) and `lookDirection` (the one direction the camera looks along). |
| `picking.js` | The point, line or face under a screen position, read from the scene data and the mesh cache. |
| `snapping.js` | One `snap(screen, options)` call with one rule set for both ends of a line. |

## Picking

`createPicking({ document, meshCache, viewport })` works on the scene data, not on Three.js objects. `pick(screen)` tries a point, then a line, then a face. A line hit gives `t` and the position on the drawn curve, not on the straight line between its points. A face hit casts the pen's ray against the mesh cache's triangles and keeps the one nearest the camera. Picking never reads the settings, so faces still pick when Show faces is off.

## Snapping

`snap(screen, options)` returns `{ position, snap, point, edge, alignedWith, near }` or null. The rules run in this order, and the first rule in reach wins:

1. A point in reach pulls the position onto itself. Its reach is 1.4 snap distances.
2. With `lines: true`, a line in reach pulls the position onto its drawn curve. On an axis guide, the position must be where the axis crosses the line.
3. On an axis guide, a spot level with another point.
4. The nearest grid spot on the guide. On a slanted plane guide, the spot slides back onto the plane after its two coordinates round. On a slanted axis guide, it slides along the axis until its main coordinate is round.

An axis guide can also have the `normal` of a plane that it lies on. The pen then points at that plane, and the spot there drops onto the axis. The top of an arc uses this, so it follows the pen.

A target that is close but not yet in reach comes back as `near`, for the dashed ring. A result that lands on an existing point counts as that point, so the new line joins it. `noSnap` (Shift) turns every rule off. `from` skips targets at the line's start. `stayOnGuide` keeps the position on a locked axis. `onPlane`, a plane `{ origin, normal, reach }` such as the chosen face's, lets only points and lines within `reach` of that plane pull, so the position stays on it. `preferObjectId` picks that object's point where points of several objects share one spot, so the Draw tool joins the open object there. Snapping never knows which tool called it.

## How to add

- **A snap rule.** Add one function next to `snapToLine`, `snapToLevel` and `snapToGrid` that returns `{ position, snap, ... }` or null, and calls `noteNear` for a target out of reach. Put it in the chain in `snapOnGuide`, add its kind to `SNAP_KINDS`, and give it a label and a status text in `SNAP_LABELS` and `SNAP_TEXTS` in `tools/snapFeedback.js`. Add a test in `test/query/snapping.test.js` that runs it for both ends.
- **A snap option.** Read it in `rulesFor` with a default, and document it at the top of `snap`.
- **A kind of pick.** Add a function such as `pointNear` that returns `{ tag, position, distance }`, and add it to `pick` in the order it should win.
