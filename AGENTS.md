# Agent notes

## Design

- [docs/architecture.md](docs/architecture.md) holds the layers, the names, the tool interface and where new code goes. Read it before you add or move code.
- [docs/format-v4.md](docs/format-v4.md) is the scene file format. The app writes only this version. It also reads version 3 files ([docs/format-v3.md](docs/format-v3.md)) and upgrades them as it opens them.

## Code

- Every number that means something is a named constant at the top of its file. This covers sizes, tolerances, colors, timings and limits, so a value is tuned in one place. Tolerances that several files share live in one shared file. Bare numbers are for plain math only: 0, 1, 2, -1, a half, and 3 for x, y and z.
- Apply the rule to the code you write or change.

## Own the code

You own this code. Keep it consistent and small, and reuse shared parts where they fit. Every rule, limit and decision has one home. Before you write one, search for it. If you find two copies, merge them.

Keep the seams clear. A tool holds only its own rules: what the user's gesture means, and what it asks the shared parts to do. Code that makes, changes or measures a shape is shared, even while one tool is its only user. Before you finish, name the job of each function that you added without naming a tool. If you can, it goes in the shared layer, and its name and inputs do not mention the tool.

## Bug reports

Every bug report comes with the user's real shape: either the name of a library tile or a scene file. Work only from that shape. If a bug report gives a name, it is most likely a library tile. Look it up in the library first. If a report has no shape, ask the user for one and wait for it before you start. Guessing the shape from screenshots wastes time and tests the wrong thing.

How to load each:

- A library tile lives in the user's browser, in IndexedDB database `line-cube`, store `tiles`. Each tile is `{ id, name, thumb, savedAt, file }`. Read it from the user's tab with a read-only script and look it up by `name`. Its `file` field is scene text: version 4, or version 3 in older tiles. The app upgrades version 3 text as it opens it. Open it in your own test page with `window.lineCube.openText(file, name)`. The user's tab is theirs: only read from it, and never click in it, reload it or open another page in it.
- A scene file is the `.json` from Save file (see `src/format/sceneFormat.js` and `docs/format-v4.md`). Copy it into `.scratch/` (git-ignored) and open it in your own test page with `?scene=.scratch/<file>.json`, or call `window.lineCube.openText(text, name)` (see `src/debug.js`).

### Scene file fields

Read the whole file, both `model` and `view`. The pending cut lines are in `view.cuts`, not in `model`. A field that is left out has its default value. For the full rules, read `docs/format-v4.md`. A version 3 file is the same, except that its version is `3` and its drawn lines have `type: "stroke"` in place of `"path"`.

- `format`: always `"line-cube-scene"`. `version`: `4`, or `3` in an older file.
- `model`: the drawing itself.
  - `nextId`: the next free object, shape, material or image id. If it is the largest id plus 1, the file leaves it out.
  - `materials`: `{ id: "m…", name, baseColorFactor, metallicFactor, roughnessFactor, baseColorTexture }`.
  - `images`: `{ id: "i…", name, mime, sha256, data }`, with `data` as base64.
  - `shapes`: `{ id: "s…", name, nextId, points, edges, faces }`. Point, edge and face ids are numbers that share one counter in each shape.
    - `points`: `[id, x, y, z]`, in the shape's own space, in meters.
    - `edges`: `{ id, a, b, segments, smooth, curve }`. `a` and `b` are point ids. `segments` is how many straight pieces the line becomes in a mesh (default 1). `smooth` is true for a soft crease (default false). No `curve` means a straight line.
    - `curve`: a drawn line, `{ type: "path", n, points }` when open or `{ type: "path", n, u, points }` when closed. `n` is the normal of the plane that the line lies in. The line runs in straight pieces from `a`, through each point in order, to `b`, and it can turn back or cross itself.
      - Open (`a` is not `b`): each point is `[along, side]`, as fractions of the distance from `a` to `b`. `along` is along the straight line from `a` to `b`, and can be below 0 or above 1. `side` is the offset from that line.
      - Closed (`a` is `b`, such as a drawn circle): each point is `[x, y]` in meters from `a`, along `u` and along `n × u`. A face whose loop is `[edgeId]` is the inside of one closed line.
    - `faces`: `{ id, loops, detail, material, backMaterial, uv }`. `loops` is a list of edge-id lists: the outline first, then the holes. A negative id means the face uses that edge from `b` to `a`. `detail` is the smallest grid size of a curved face (default 1).
  - `objects`: `{ id: "o…", name, parent, shape, transform }`. `transform` is `{ translation, rotation, scale }`, with rotation as `[x, y, z, w]`.
- `view`: what the user saw. It is optional, and adding a file into a scene ignores it.
  - `camera`: `{ position, target }`, in world space.
  - `cuts`: the pending cut lines, in the order they were drawn: `{ a, b, curve }`, with `a` and `b` as world positions `[x, y, z]`. They have no ids.
  - `settings`: panel settings by name. They apply to this session only.
