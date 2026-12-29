# mesh/

Turns faces into triangles. The screen, picking, Cut and the later glTF export all draw on these meshes, so every face looks and hits the same way everywhere. Nothing here touches the DOM or uses Three.js scene objects.

Imports from: `doc/` and `core/`. Files in `mesh/` may import each other. The cache asks for shape versions through a function that it gets as a need, so it never imports `app/`.

| File | Job |
|---|---|
| `meshing.js` | One face, or every face of a shape, as `{ positions, indices }` in shape space. Cut also uses four parts of it to build its solids: `isPatch`, `bentMesh`, `flatMesh` and `spreadOnPieces`. |
| `meshCache.js` | The sampled lines and the meshes of each shape, kept while its shape version stays the same. It also keeps a few points around each line and a box around each face, so picking can skip the ones far from the pen. |
| `triangleHits.js` | `triangleHits(ray, mesh)`: every spot where a ray meets a mesh. Picking and `roomBehindFace` in `modeling/measure.js` use it. |

## What a mesh is

`positions` is a flat list `x, y, z` for each mesh point, and `indices` holds three point numbers per triangle. Both are plain number lists, frozen. Plain lists keep the full precision of the shape, so picking and Cut work on exact points. The view copies them into its own buffers. Triangles run counterclockwise seen from the front of the face, so their normals point out of the front.

Texture coordinates come later, as a third list with one `u, v` pair per mesh point. A patch already builds its grid by column and row, which is where those pairs come from.

## How meshing reads lines

`sampleLines(shape)` works out each line once, with `linePoints(shape, edge)` from `doc/linePath.js`. The points run from `a` to `b`. A face reads its edges only from that table, reversed for a negative loop entry. Two faces that share a line therefore get the very same points, and their meshes meet with no crack. Meshing never looks at the curve data itself, so a new curve type needs no change here.

## How each face fills

The rules are "Fill and detail" in [docs/format-v4.md](../../docs/format-v4.md).

- **Flat, with any number of entries: flat.** All lines within 1 mm of one plane. The fill stops exactly at the outline. A patch or a fan can spill over a flat outline that curves inward, such as one with an arc cut out.
- **Bent, 4 entries, no holes: a patch.** A Coons patch, a grid stretched between the 4 sides. Corner (0, 0) is the start of the first entry, u runs along the first entry, and v runs back along the last entry. The grid count in each direction is the largest of `detail` and the piece counts of the two sides that run that way. A side with fewer pieces keeps all its samples and gets extra points on its sampled pieces, spread by length. Grid points on the outline come straight from the samples, so they match bit for bit.
- **Bent, 3 entries, no holes: a fan.** Triangles from the start of the first entry to every piece of the outline. Along a straight side with several pieces, the fan makes slivers with no area. They stay, so every sample is a corner of the mesh.
- **Anything else, and every face with holes: flat.** The sampled outline and holes are laid flat on the plane of the outline's Newell normal, and `triangulateFlat` in `core/planar.js` fills them. The mesh keeps the real positions. A face with no area gives an empty mesh.

## How to add

- **A new fill.** Add one function next to `patchMesh`, `fanMesh` and `flatMesh` that takes the sampled loops and returns `toMesh(points, triangles)`. Choose it in `bentMesh`, and add a test in `test/mesh/meshing.test.js` that shared lines still meet.
- **A new mesh list, such as texture coordinates.** Build it in each fill function and add it in `toMesh`, with one entry per mesh point.
