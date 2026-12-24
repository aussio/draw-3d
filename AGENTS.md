# Agent notes

## Design

- [docs/architecture.md](docs/architecture.md) holds the layers, the names, the tool interface and where new code goes. Read it before you add or move code.
- [docs/format-v3.md](docs/format-v3.md) is the scene file format. The app reads and writes only this version.

## Code

- Every number that means something is a named constant at the top of its file. This covers sizes, tolerances, colors, timings and limits, so a value is tuned in one place. Tolerances that several files share live in one shared file. Bare numbers are for plain math only: 0, 1, 2, -1, a half, and 3 for x, y and z.
- Apply the rule to the code you write or change.

## Bug reports

Every bug report comes with the user's real shape: either the name of a library tile or a scene file. Work only from that shape. If a bug report gives a name, it is most likely a library tile. Look it up in the library first. If a report has no shape, ask the user for one and wait for it before you start. Guessing the shape from screenshots wastes time and tests the wrong thing.

How to load each:

- A library tile lives in the user's browser, in IndexedDB database `line-cube`, store `tiles`. Each tile is `{ id, name, thumb, savedAt, file }`. Read it from the user's tab with a read-only script and look it up by `name`. Its `file` field is version 3 scene text. Open it in your own test page with `window.lineCube.openText(file, name)`. The user's tab is theirs: only read from it, and never click in it, reload it or open another page in it.
- A scene file is the `.json` from Save file (see `src/format/sceneFormat.js` and `docs/format-v3.md`). Copy it into `.scratch/` (git-ignored) and open it in your own test page with `?scene=.scratch/<file>.json`, or call `window.lineCube.openText(text, name)` (see `src/debug.js`).

### Scene file fields

Read the whole file, both `model` and `view`. The pending cut lines are in `view.cuts`, not in `model`. A field that is left out has its default value. For the full rules, read `docs/format-v3.md`.

- `format`: always `"line-cube-scene"`. `version`: always `3`.
- `model`: the drawing itself.
  - `nextId`: the next free object, shape, material or image id. If it is the largest id plus 1, the file leaves it out.
  - `materials`: `{ id: "m…", name, baseColorFactor, metallicFactor, roughnessFactor, baseColorTexture }`.
  - `images`: `{ id: "i…", name, mime, sha256, data }`, with `data` as base64.
  - `shapes`: `{ id: "s…", name, nextId, points, edges, faces }`. Point, edge and face ids are numbers that share one counter in each shape.
    - `points`: `[id, x, y, z]`, in the shape's own space, in meters.
    - `edges`: `{ id, a, b, segments, smooth, curve }`. `a` and `b` are point ids. `segments` is how many straight pieces the line becomes in a mesh (default 1). `smooth` is true for a soft crease (default false). No `curve` means a straight line.
    - `curve`: `{ type: "stroke", n, points }`. `n` is the normal of the plane that the wobble lies in. Each point is `[t, side]`. `t` runs from 0 at `a` to 1 at `b`. `side` is the offset from the straight line, as a fraction of its length.
    - `faces`: `{ id, loops, detail, material, backMaterial, uv }`. `loops` is a list of edge-id lists: the outline first, then the holes. A negative id means the face uses that edge from `b` to `a`. `detail` is the smallest grid size of a curved face (default 1).
  - `objects`: `{ id: "o…", name, parent, shape, transform }`. `transform` is `{ translation, rotation, scale }`, with rotation as `[x, y, z, w]`.
- `view`: what the user saw. It is optional, and adding a file into a scene ignores it.
  - `camera`: `{ position, target }`, in world space.
  - `cuts`: the pending cut lines, in the order they were drawn: `{ a, b, curve }`, with `a` and `b` as world positions `[x, y, z]`. They have no ids.
  - `settings`: panel settings by name. They apply to this session only.
