# Scene file format version 4

Status: in use. The app writes only version 4. It also reads version 3 files, as [format-v3.md](format-v3.md) describes, and upgrades them as it opens them. The main change: the hand-drawn `stroke` line becomes the `path` line. A path can turn back, cross itself and close into a loop, so you can draw a circle, a rainbow, a spiral or a figure 8. "Changes from version 3" at the end lists each change.

## Goals

1. Textures work on every face, including faces with holes and odd shapes.
2. Export gives files that Godot and Blender load cleanly. glTF is the main target.
3. Load then save gives the same bytes. The file states only facts of the model, in a small, readable layout.
4. A scene holds many objects, and you can add objects from other files.
5. The format grows into animation without a break: moving objects, poses (blend shapes) and bones.

## The main idea

The file is our own JSON. It is the source you edit, like a `.blend` file for Blender or a `.tscn` file for Godot. Export to glTF goes one way. The export also puts the scene JSON in the `.glb` extras, so Line Cube can reopen its own exports. Where an idea is the same as in glTF, we use the glTF name, rule and default value.

## Fixed rules for every file

- Units are meters. +Y is up. The front of an object faces +Z. Axes are right-handed. These match glTF.
- Colors are linear, as in glTF `baseColorFactor`.
- The file holds no derived data: no triangles, normals, tangents, lengths or areas.
- The wobble slider is never saved with a line. The line as drawn is the fact.

## Example

This example obeys every rule below, including "defaults are left out". The `sha256` and `data` values are shortened here.

```json
{
  "format": "line-cube-scene",
  "version": 4,
  "model": {
    "materials": [
      {"id": "m1", "name": "brick", "baseColorFactor": [0.6, 0.2, 0.1, 1], "metallicFactor": 0, "roughnessFactor": 0.85, "baseColorTexture": {"image": "i2", "filter": "nearest"}}
    ],
    "images": [
      {"id": "i2", "name": "brick.png", "mime": "image/png", "sha256": "9f2c...", "data": "iVBORw0..."}
    ],
    "shapes": [
      {
        "id": "s3",
        "points": [
          [1, 0, 0, 0],
          [2, 1, 0, 0],
          [3, 1, 1, 0],
          [4, 0, 1, 0]
        ],
        "edges": [
          {"id": 5, "a": 1, "b": 2},
          {"id": 6, "a": 2, "b": 3, "segments": 8, "smooth": true, "curve": {"type": "path", "n": [0, 0, 1], "points": [[0.2, 0.03], [0.45, -0.02], [0.7, 0.025]]}},
          {"id": 7, "a": 3, "b": 4},
          {"id": 8, "a": 4, "b": 1}
        ],
        "faces": [
          {"id": 9, "loops": [[5, 6, 7, 8]], "material": "m1", "uv": {"type": "patch", "size": [0.5, 0.25]}}
        ]
      }
    ],
    "objects": [
      {"id": "o4", "name": "crate", "shape": "s3", "transform": {"translation": [2, 0, 0]}}
    ]
  },
  "view": {
    "camera": {"position": [3, 3, 3], "target": [0, 0, 0]}
  }
}
```

## Model and view

`model` is the fact. Two files with the same model are the same drawing. `view` holds the camera, pending cut lines and panel settings. `view` is optional. Bug files keep it, so we see what the user saw. Adding a file into a scene ignores its `view`. The same-bytes rule covers the whole file, including `view`.

- `camera` has `position` and `target`, both in world space.
- `cuts` lists pending cut lines, in the order you drew them. Each has `a` and `b` as world positions `[x, y, z]`, and an optional `curve`. Cut lines have no ids, because nothing outside the list points at them. They are in world space, because one cut line can cross many objects.
- `settings` holds panel settings by name. On open, the app tests each value against the settings schema and drops bad values. File settings apply to this session only. They never overwrite the user's saved preferences.

## Shapes and objects

A shape is the points, lines and faces. An object places one shape in the scene with a transform. The split is the same as glTF meshes and nodes, or SketchUp definitions and instances. Two objects can use one shape. A later "Make unique" command copies it.

- An object has `id`, and optional `name`, `parent`, `shape` and `transform`. An object with no shape is a group. Parents form a tree with no loops.
- The user decides what is one object. The rules follow SketchUp groups and Blender edit mode:
  1. At most one object is open. A new line goes into the object that it starts on, and that object opens. A line that starts on nothing goes into the open object.
  2. A new line joins only points of the object that it goes into. If it starts or ends on the middle of a line of that object, that line splits there and the two join.
  3. Every other object is solid to the pen. A line can end on and line up with its points and lines, but never joins them. Two crates can share a corner spot without sharing a point.
  4. A line starts on an object when its start is on a point, line or face of that object. This holds while another object is open. With a face chosen, a line starts on the open object, because the chosen face belongs to it. If no object is open and the start is on nothing, the line goes into the object that its end is on. If the start and the end are on two different objects, the start's object wins, and the end gets a new point of its own in that object at the same spot. With no object open, a line with both ends on nothing makes a new object. In each case the line's object opens. Move follows the same rule, so moving a point opens its object. Each case is one undo step. Undo takes back the line, but it does not close the object again.
  5. A double-tap on an object opens it. "Done", or a tap on empty space with Select, closes it, so the next line starts a new one.
  6. Objects merge only through a "Join" command. Join also welds points that sit in the same spot.
  7. Erasing never splits an object. A "Separate" command splits the loose pieces of an object into their own objects.
  8. A library tile comes in as its own closed object.
  9. If several objects use one shape, opening one of them edits all of them, with a label such as "3 copies". "Make unique" gives one object its own copy.
  10. If nothing joins a new line to the rest of its object, a small "Make new object" button shows next to it. One tap moves the line into its own object. Undo takes that back. The app picks a line's object only by rules 1 and 4, and never moves a line into another object later by itself.
  11. Inside the open object, a tap with Select selects only the point, line or face under the pen. A face selected on its own becomes the chosen face. Draw and Cut then keep their lines on that face's plane. Any other selection, or closing the object, leaves no face chosen. The chosen face is not saved.
  12. Shift-tap with Select adds to the selection, or takes out what is all selected already. Inside the open object it adds or takes out one point, line or face. Outside it, it adds or takes out a whole connected piece. That is how Join gets two objects.
- On screen, the open object shows inside a dotted box, and other objects fade. A bar says "Drawing in: Crate", with "Done". A snap to a point of the object that the line goes into shows the orange "point" label, which means the ends join. A snap to a point of another object shows a grey "point · Table" label, which means the line only lines up with it.

## Transforms

- A transform has `translation`, `rotation` and `scale`. Each part is relative to the parent object. If a part is the identity, the file leaves it out.
- `translation` is `[x, y, z]` in meters.
- `rotation` is a unit quaternion `[x, y, z, w]` with `w >= 0`. The `w >= 0` rule is for transforms only. Animation keys can have a negative `w`, so a turn between two keys takes the short way.
- `scale` is `[x, y, z]`, as in glTF. In version 4, the three values must be equal and above 0, so circles stay circles. A later version can lift that rule without a new layout.

## Ids

- Object, shape, material and image ids are strings: a letter for the kind, then a number. The letters are `o`, `s`, `m` and `i`, for example `"o4"`. These ids share one counter for the whole model.
- Point, edge and face ids are whole numbers, local to one shape. They share one counter for that shape.
- Each counter is stored as `nextId`, on the model and on each shape. A new item takes the value of `nextId`, and `nextId` goes up by one. An id is never used again, even after an erase.
- If `nextId` is one more than the largest id in use, the file leaves it out. In most files, `nextId` never shows.
- Save never renumbers ids, and gaps are allowed.
- When you add a file into a scene, each incoming id that clashes gets a new value from the counter. Two identical materials merge into one.

Why counters and not random strings: the same input always gives the same ids, so the tests give the same bytes on every run. The kind letter tells a reader what an id points at, and costs one character.

Why one shared counter inside a shape: an id then names exactly one item in the shape. If code mixes up a line id and a point id, it fails at once, and never finds a real but wrong point.

## Lines

- An edge has `id`, `a` and `b` (point ids), and optional `segments`, `smooth` and `curve`.
- No `curve` means a straight line. Version 4 has one other curve type, `path`, the drawn line. The app also saves the true circles and arcs from Draw and Cut as a `path` with many points. Exact arcs, circles and smooth curves can come later, each as a new type.
- Two different lines can join the same two points, for example a straight line and a path.
- A line with `a` equal to `b` is closed: it starts and ends on the same point, such as a drawn circle. Only curve types that allow it can be closed. `path` allows it. A straight line does not.
- `segments` is the number of straight pieces the line becomes in a mesh. The pieces have equal length along the curve. Both faces next to a line use the same pieces, so the mesh has no cracks. Poses and bones also need this fixed count. The default is 1. The allowed range is 1 to 256.
- A missing `segments` always means 1. A new open path gets its `segments` from a drawing setting, which defaults to 16. A new closed path gets 32, so a drawn circle stays round. Settings are not part of the model.
- `smooth` says whether the two faces next to the line share normals (soft) or not (a hard crease). The default is `false`, which is hard.

## Paths

A path is a hand-drawn line. It runs in straight pieces from `a`, through each of its points in order, to `b`. The points can go anywhere on the path's plane. A path can turn back, go past either end and cross itself. The ends are the points `a` and `b`, so the list leaves them out.

- `n` is the normal of the plane that the path lies in. It is saved as a unit vector, rounded to 4 decimals. Math normalizes `n` each time it uses it. The file value stays as stored.
- The file does not store t, the position along a path. t is the fraction of the drawn length, from 0 at `a` to 1 at `b`. A point halfway along the drawn line has t = 0.5, even if the line doubles back.
- An open path (`a` is not `b`) has `type`, `n` and `points`, and it needs at least 1 point. Each point is `[along, side]`. Along is the distance along the straight line from `a` to `b`, as a fraction of its length. Side is the offset from that line, in the side direction `normalize(n × (b − a))`, as a fraction of the same length. Along can be below 0, above 1, and can go down as well as up. If you move an end point, the drawing stretches and turns with it.
- A closed path (`a` is `b`) also has `u`, a direction on its plane, and it needs at least 2 points. Each point is `[x, y]` in meters from `a`: x along `u`, and y along `n × u`. Math makes `u` flat on the plane and normalizes it each time it uses it. If you move the point, the whole loop moves with it.
- The reader rejects an `n` that is parallel to an open path's line, because the side direction is then not defined. It rejects a closed path whose `u` is parallel to `n`, or has no `u`, and an open path that has a `u`.
- A version 3 `stroke` point `[t, side]` names the same spot as a path point `[along, side]`. So the upgrade only renames the type. See "Reading the file".
- At draw time, the app simplifies a path once, to a tolerance. The app keeps the points that it needs to stay within that distance of the pen path, so sharp corners stay. The tolerance is a fraction of the line length, so the point count does not depend on the zoom level. Save never simplifies.
- The tolerance and a maximum point count per path are drawing settings, not part of the model. If a path needs more points than the maximum, the app raises the tolerance until it fits. The maximum keeps the app fast.

This closed path is a square loop of side 2 m that starts and ends on point 1:

```json
{"id": 4, "a": 1, "b": 1, "segments": 32, "curve": {"type": "path", "n": [0, 0, 1], "u": [1, 0, 0], "points": [[2, 0], [2, 2], [0, 2]]}}
```

### When the app makes a closed path

- The app picks the plane of a hand-drawn line when the pen goes down, and keeps it whether the line ends open or closed. The plane is the chosen face's plane. Without a chosen face, it is the plane of the face under the pen. Off every face, it is the plane square to the camera's view, through the start. A view that runs along X, Y or Z, as the Top, Front and Side views do, gives that axis plane exactly.
- A drawn line becomes a closed path only when it ends right on its own start point, with the same snap as ending on any other point. A line that ends near its start, but not on it, stays open. Closing decides only whether the loop can get a face. It never changes where the line lands.
- A closed loop lies on that plane, through its start point.
- An open line lies on the plane that holds both of its ends and is closest to that plane. When the end stays on the plane, the two are the same. When the end snaps to a point off the plane, or slides along a locked X, Y or Z direction, the line tilts only as much as it must.
- A loop that is too small or too thin is refused, with a message to draw it bigger.

## Faces

- A face has `id`, `loops`, and optional `detail`, `material`, `backMaterial` and `uv`.
- `loops` is a list of loops of edge ids. The first loop is the outline. The other loops are holes.
- A loop entry is an edge id. A negative entry, such as `-6`, means the face uses edge 6 from `b` to `a`. Each entry ends where the next one starts, and the last entry ends where the first one starts.
- A loop can hold one closed edge, such as a drawn circle. A loop can also hold the same edge twice in opposite directions (a seam). A loop can never use one edge twice in the same direction.
- The app gives a face to a closed path that is flat and does not cross itself. A figure 8 stays a line with no face. The app never splits a line where it crosses itself.
- Loop entries keep their order. Save never sorts them, and never changes where a loop starts.

### Front and back

- Look at the face from its front. The outline then runs counterclockwise, and each hole runs clockwise. This is the right-hand rule: curl the fingers of your right hand along the outline, and the thumb points out of the front.
- For a face that is not flat, use the Newell normal of the sampled outline points. The Newell normal is the average plane direction of a bent loop.
- On a closed shape, faces point outward. Faces that share a line use it in opposite directions.
- To turn a face around, reverse each loop and negate each entry. The loop `[5, 6, 7, 8]` becomes `[-8, -7, -6, -5]`. The start of `-8` is the end of 8, which is the start of 5. So the patch (0, 0) corner stays in place.

### Fill and detail

- A face is flat when all of its sampled lines lie within 1 mm of one plane. A flat face fills exactly to its outline, whatever its number of entries.
- On a bent face, a loop of 4 entries fills as a patch: a grid stretched between its 4 sides. A loop of 3 entries fills as a fan from one corner. Any other face, and any face with holes, fills flat on its best-fit plane. That includes a loop of one closed path, such as a disc.
- The start of the first outline entry is the (0, 0) corner of the patch. The u direction runs along the first entry, and the v direction runs back along the last entry. On a front-facing patch, u × v points out of the front.
- `detail` is the smallest grid size inside a patch, in each direction. The default is 1. The allowed range is 1 to 256. A flat face uses 1.
- A missing `detail` always means 1. A new 4-sided face gets its `detail` from a drawing setting, which defaults to 16.
- Each grid direction has two sides that run that way. The grid count in that direction is the largest of: `detail`, and the piece counts of those two sides.
- If one side has fewer pieces than the grid count, its extra grid points go on its sampled pieces, spread by length. The side then matches the face next to it exactly, so no crack opens. The cost is a T-junction (a mesh point that sits on a neighbor's edge), which can show as a hairline. The app shows a hint to match the piece counts.
- We chose this rule because it is the only simple rule that never moves a shared line. Raising the `segments` of the shorter side changes the face on its other side too.
- Triangles are built once, from the shape as drawn. Animation moves those triangles and never builds them again. The app preview follows the same rule.

## Textures

- `uv.type` is `patch` (the face's own grid), `planar`, `box` or `cylinder`.
- A face without `uv` has no texture coordinates. Applying a material with a picture writes a `uv`.
- `size` is `[u, v]`, the meters covered by one repeat of the picture. The scale is then the same on all faces.
- `offset` is `[u, v]` in repeats, so `[0.5, 0]` moves the picture half a repeat along u. The default is `[0, 0]`.
- `rotation` is in degrees, counterclockwise as seen from the front of the face. The default is 0.
- v runs up the picture. The glTF export flips it, because glTF v runs down from the top of the picture.
- For `patch`, the meters along u are the grid position times the average length of the two u sides. The v direction works the same way. The average keeps the scale even on a face with sides of different lengths.
- `planar`, `box` and `cylinder` store a `frame`, in shape space. A frame has `origin`, `u` and `v`. `u` and `v` are unit vectors at right angles. At the moment you apply the texture, the app saves the frame. It never works it out again. If you move a point, the texture does not turn.
- `planar` projects onto the frame plane.
- `box` uses three planes: u, v and the third axis u × v. Each triangle uses the plane that its normal points at most.
- `cylinder` uses `v` as the axis through `origin`, and `u` as the seam direction. The frame also has `radius`. The distance around is the angle in radians times `radius`.
- `sides` names the 4 patch corners on a loop that does not have 4 entries. It is a list of 4 pairs `[entryIndex, t]`, in loop order. `entryIndex` is the position in the outline. t runs from 0 to below 1 along that entry, in loop direction. A loop of 4 entries uses `[[0, 0], [1, 0], [2, 0], [3, 0]]`, and leaves it out. A patch on any other loop must give `sides`.
- Room for a later UV editor: `pins`, which are hand-placed texture spots on loop corners.
- Each face is its own piece of the texture on export. Seams are worked out, not stored.

## Materials and images

- A material has `id`, and optional `name`, `baseColorFactor`, `metallicFactor`, `roughnessFactor` and `baseColorTexture`. The names and defaults are the glTF ones: `[1, 1, 1, 1]`, 1 and 1.
- A glTF metallic default of 1 means new materials in the app write `"metallicFactor": 0`. We keep the glTF default, so the value means the same thing in both formats.
- `baseColorTexture` has `image`, and optional `wrap` and `filter`. `wrap` is `repeat` (default), `clamp` or `mirror`. `filter` is `linear` (default) or `nearest`.
- A face without `material` uses the app's plain look. The export gives it a plain grey material.
- A face without `backMaterial` shows its material on both sides. The export marks it `doubleSided: true`. A face with `backMaterial` exports as two one-sided copies, back to back.
- An image has `id`, `name`, `mime`, `sha256` and `data`. Images live inside the file as base64 data, because a browser saves one file.
- A `.glb` export puts a copy of the scene JSON in the extras. In that copy, each image gives `gltfImage` (its index in the glb) in place of `data`. The pictures are then not stored twice.

## Tolerances and rounding

Three distances work together, and their order must not change:

1. Rounding step: points round to 6 decimals, which is 0.000001 meters.
2. Point join distance: 0.0001 meters. Two points closer than this are one point.
3. On-surface tolerance: 0.001 meters. A point closer than this to a plane or a line is on it.

Each distance is far above the one before it. Rounding never moves a point far enough to change a join or an on-surface test. Float32 error is also far below the join distance.

The app rounds each value at the moment it is made: draw, move and Cut. Points that Cut gets back from the Manifold solid library come as float32 numbers, so Cut rounds them before it adds them. Save does not round. Path values `n` and `u`, and the `[along, side]` fractions of an open path, round to 4 decimals. The `[x, y]` meters of a closed path round to 6 decimals, as points do. A grid value such as 0.5 does not change.

## Edits that keep face fields

The face fields `material`, `backMaterial`, `uv` and `detail` belong to the user. Edits keep them:

- Cut keeps them on each face that it does not touch.
- If Cut splits a face, each piece gets a copy of the fields of the face it came from.
- If an edit merges two faces, the merged face keeps the fields of the face with the lower id.
- Erasing a point removes its entries in poses and bone weights. Erasing an edge removes the faces that use it, or merges them as the Erase tool does today.

## Writing the file

- The text is UTF-8, with `\n` line ends and one `\n` at the end of the file.
- Indent is 2 spaces. Each point, edge, face, material, image, object and cut line is on its own line, however long. A change to one line gives a one-line diff.
- Numbers use the shortest form that reads back to the same value, as JavaScript writes them. Whole numbers have no `.0`. `-0` is written as `0`.
- Keys come out in the order of the table below. `extras` comes last, and its own keys are sorted by name. `settings` keys are sorted by name.
- Lists of items with ids are sorted by id: shapes, objects, materials, images, points, edges and faces. Ids sort by their number. Cut lines keep the order you drew them.
- These lists keep their order and are never sorted: loop entries, loops in a face, path points, `sides` and `pins`.
- Default values are left out. See the table of defaults below.
- The writer stops with an error on NaN or Infinity.
- Rule to keep: the same model in memory gives the same bytes.

### Key order

| Item | Keys, in order |
| --- | --- |
| file | `format`, `version`, `model`, `view` |
| model | `nextId`, `materials`, `images`, `shapes`, `objects`, `extras` |
| material | `id`, `name`, `baseColorFactor`, `metallicFactor`, `roughnessFactor`, `baseColorTexture`, `extras` |
| texture link | `image`, `wrap`, `filter` |
| image | `id`, `name`, `mime`, `sha256`, `data` or `gltfImage`, `extras` |
| shape | `id`, `name`, `nextId`, `points`, `edges`, `faces`, `extras` |
| point | an array: `[id, x, y, z]` |
| edge | `id`, `a`, `b`, `segments`, `smooth`, `curve`, `extras` |
| curve | `type`, `n`, `u`, `points` |
| face | `id`, `loops`, `detail`, `material`, `backMaterial`, `uv`, `extras` |
| uv | `type`, `size`, `offset`, `rotation`, `frame`, `sides`, `pins` |
| frame | `origin`, `u`, `v`, `radius` |
| object | `id`, `name`, `parent`, `shape`, `transform`, `extras` |
| transform | `translation`, `rotation`, `scale` |
| view | `camera`, `cuts`, `settings` |
| camera | `position`, `target` |
| cut line | `a`, `b`, `curve` |

### Defaults that the file leaves out

| Key | Default |
| --- | --- |
| `nextId` | one more than the largest id in use |
| any list (`materials`, `cuts`, `pins` and others) | empty |
| `extras`, `settings` | empty object |
| `name` | empty |
| `view` | none |
| `segments`, `detail` | 1 |
| `smooth` | `false` |
| `curve` | straight line |
| `material`, `backMaterial`, `uv`, `parent`, `shape` | none |
| `offset` | `[0, 0]` |
| `rotation` in `uv` | 0 |
| `sides` | `[[0, 0], [1, 0], [2, 0], [3, 0]]` on a loop of 4 entries |
| `translation` | `[0, 0, 0]` |
| `rotation` in a transform | `[0, 0, 0, 1]` |
| `scale` | `[1, 1, 1]` |
| `baseColorFactor` | `[1, 1, 1, 1]` |
| `metallicFactor`, `roughnessFactor` | 1 |
| `wrap` | `repeat` |
| `filter` | `linear` |

## Reading the file

- The reader accepts version 4. It also accepts version 3, and upgrades it as it reads: each `stroke` curve, on an edge or a cut line, becomes a `path` with the same numbers, and the version becomes 4. Every other part of a version 3 file is the same in version 4. The reader refuses any other version, and any file without `"format": "line-cube-scene"`.
- Save always writes version 4. A version 3 file that you open and save comes out as version 4.
- An `extras` object on any item is kept as it is.
- A key that the version does not know is an error, outside `extras`. A typo then shows up at once.
- Each error names the exact place, for example `shapes[0].edges[12].b: point 57 does not exist`.
- The first app code reads and writes only the parts that some tool makes. Until their feature lands, the reader refuses materials, images, `uv` and `parent` with "not supported yet".

The reader rejects these problems:

- Duplicate ids, and links to missing ids.
- Ids that are not whole numbers from 1 to 2147483647, and string ids with a wrong kind letter.
- An object whose parents loop back to itself.
- Loops that do not connect, a loop that uses one edge twice in the same direction, and an empty loop.
- A closed edge whose curve type does not allow it.
- Path points that are not pairs of numbers, an open path with no points, and a closed path with fewer than 2.
- A closed path with no `u`, or a `u` of zero length or parallel to `n`. An open path with a `u`.
- The curve type `stroke` in a version 4 file.
- An `n` of zero length, or parallel to an open path's line.
- A curve type, uv type, wrap or filter that the version does not know.
- A transform rotation that is not a unit quaternion, or that has `w < 0`.
- A scale with values that are not equal, or not above 0.
- An image whose `sha256` does not match its data.
- Any number that is NaN or Infinity. The text `1e400` reads as Infinity, so it is rejected too.
- Values over the limits:
  - a point coordinate over 10000 meters from the origin
  - `segments` or `detail` over 256
  - more than 1024 points in one path
  - a file over 64 MB

A test opens every saved sample file, saves it and compares the bytes.

## Library

- A library tile stores `{ id, name, thumb, savedAt, file }`. The `file` is a scene file with one top-level object, its children, their shapes and no `view`.
- New tiles hold version 4 text. Older tiles hold version 3 text. The app upgrades a tile's text each time it opens the tile, and never rewrites the stored tile, so no tile is lost.
- Dropping a tile into a scene makes an independent copy, as its own closed object.

## Animation (reserved names, no code yet)

A file that uses these names needs a later version number. The version 4 reader rejects them.

- `model.animations`: named clips at scene level. Each clip has an id and tracks. A track has `times` in seconds, `values` and `interpolation` (`step`, `linear` or `cubic`). A track points at an object id (translation, rotation, scale or pose weight) or at a bone.
- Cubic tracks store an in-tangent, a value and an out-tangent for each key, as glTF `CUBICSPLINE` does.
- `shape.poses`: alternate shapes, sorted by id. Each pose has an id, a name and offsets `[pointId, dx, dy, dz]` sorted by point id. A pose lists only the points that move.
- `model.skeletons` and `object.skin`: bones with a rest pose, and bone weights on points. The export blends the point weights across each patch with the same math that places the corners.

## Choices the user made

1. Objects: the user makes objects, with the help rules in "Shapes and objects". The app never makes objects by itself.
2. Paths: simplify to a tolerance, with a maximum point count. Both are settings.
3. Faces list lines, starting in version 3.
4. A drawn line closes into a loop only when it ends right on its own start point. It never closes by itself when it ends only near the start.
5. A line that crosses itself, such as a figure 8, stays one line with no face.
6. `path` replaces `stroke`. Version 3 files and library tiles upgrade on open.
7. A new closed line gets 32 pieces.

## Still to test

- Rounding points to 6 decimals against the Cut tool, which needs points that lie exactly on a plane.
- Bone weights blended from corner points on curved faces.
- Holes cut out of a patch near a bent corner.
- How visible the T-junction hairline is on a patch whose opposite sides have different piece counts.

## Changes from version 3

- The curve type `stroke` is now `path`. A version 3 stroke `[t, side]` is the same as a path `[along, side]`, so the upgrade only renames the type.
- A path point can go below 0 and above 1 along the line, and along can go down. A path can then turn back, bulge past its ends, or cross itself.
- t is now the fraction of the drawn length, not the fraction along the straight line. The file does not store t, so this changes no numbers.
- A path can be closed. A closed path has `u`, and its points are `[x, y]` meters from its point.
- A face can be one closed path, such as a disc.
- A new closed path gets 32 pieces.
- The reader accepts version 4, and version 3 with the upgrade. Save writes version 4.
- The curve key order is `type`, `n`, `u`, `points`.
