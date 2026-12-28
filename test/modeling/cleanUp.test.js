// Clean up in modeling/cleanUp.js: each step on small shapes built here, what it
// must leave alone, and the user's empty cube, want to join tile and thin
// walls scene from bug reports.
import { describe, expect, it } from 'vitest';
import { byNumber } from '../../src/core/planar.js';
import { ON_SURFACE_TOLERANCE, POINT_JOIN_DISTANCE } from '../../src/core/tolerances.js';
import { createScene } from '../../src/doc/scene.js';
import { cleanUp } from '../../src/modeling/cleanUp.js';
import { erase } from '../../src/modeling/edits.js';
import { enclosedVolume, isClosedSurface, sceneFromFile, sharedLineSigns } from '../doc/shapeChecks.js';

// Half the point join distance: two points this far apart weld.
const WELD_GAP = POINT_JOIN_DISTANCE / 2;
// Five times the point join distance: too far apart to weld by default, but
// close enough to weld at 1 mm. FAR_SIDE is the way to the far point, a unit
// vector that bends away from both sides of the square.
const FAR_GAP = POINT_JOIN_DISTANCE * 5;
const FAR_SIDE = [0.6, 0.8];
// Twice the surface tolerance: a point this far off a straight line is a
// real bend.
const BEND_GAP = ON_SURFACE_TOLERANCE * 2;
const STROKE = { type: 'path', n: [0, 0, 1], points: [[0.5, 0.05]] };
// A large Clean up distance, and a long side with a point in its middle
// that sits a little or well past that distance off the straight line. The
// side is long, so the bend at the middle point stays under the 2.5 degree
// turn that counts as straight, and only the distance decides.
const LARGE_WELD_DISTANCE = 0.03;
const LONG_SIDE = 4;
const JUST_PAST_WELD = 0.0302;
const WELL_PAST_WELD = 0.04;

// The user's empty cube: a hollow box after many cuts. Its object and the
// leftovers in it, found by hand in the file.
const EMPTY_CUBE_FILE = 'bugs/empty-cube.json';
const EMPTY_CUBE_OBJECT = 'o2';
const EMPTY_CUBE_COUNTS = { points: 60, lines: 94, faces: 32 };
// Point 373 sits 0.093 mm from point 239, and point 325 sits 0.256 mm from
// point 237. Point 306 sits on a straight line, and point 353 sits 0.37 mm
// off one. Faces 382, 391 and 393 have no area.
const STRICT_GONE = { points: [296, 304, 306, 353, 355, 373], lines: [305, 307, 308, 316, 356, 358, 361, 374, 376], faces: [382, 391, 393] };
const BUTTON_GONE = { points: [...STRICT_GONE.points, 325].sort(byNumber), lines: [...STRICT_GONE.lines, 326].sort(byNumber), faces: STRICT_GONE.faces };
// Clean up welds at 1 mm when the user asks for it.
const BUTTON_WELD_DISTANCE = ON_SURFACE_TOLERANCE;
// Face 389 ran out along line 335 and back to point 362: a spike.
const SPIKE_FACE = 389;
const SPIKE_LINE = 335;
const SPIKE_TIP = 362;
// The straight-line volume moves by less than this, in cubic meters.
const VOLUME_SLACK = 1e-4;
// Every line of a closed solid has exactly 2 faces.
const SOLID_FACES = 2;

function byNumber(first, second) {
  return first - second;
}

// A scene with one object. `build(shape)` adds the points, lines and faces.
function sceneWith(build) {
  const scene = createScene();
  const shape = scene.addShape();
  const built = build(shape);
  const objectId = scene.addObject({ name: 'Test', shape: shape.id });
  return { scene, shape, objectId, ...built };
}

// Points at the positions, lines between neighbors, and one face around
// them, unless `face` is false.
function addLoop(shape, positions, { face = true, curves = {} } = {}) {
  const points = positions.map((position) => shape.addPoint(position));
  const lines = points.map((a, index) => shape.addEdge({ a, b: points[(index + 1) % points.length], ...(curves[index] ? { curve: curves[index] } : {}) }));
  const faceId = face ? shape.addFace({ loops: [lines] }) : null;
  return { points, lines, faceId };
}

// A closed tetrahedron on four points, with its own six lines and its four
// faces pointing outward. The lines from the first point to the other three
// must turn the way x, y and z do.
function addTetrahedron(shape, [o, p, a, b]) {
  const line = (from, to) => shape.addEdge({ a: from, b: to });
  const [op, oa, ob, pa, pb, ab] = [line(o, p), line(o, a), line(o, b), line(p, a), line(p, b), line(a, b)];
  [
    [oa, -pa, -op],
    [op, pb, -ob],
    [ob, -ab, -oa],
    [pa, ab, -pb],
  ].forEach((loop) => shape.addFace({ loops: [loop] }));
  return { op };
}

// Two tetrahedra that touch only along the line from the origin to (1, 0, 0):
// one above the floor and one below it. With `gap`, the lower one's point
// sits that far past (1, 0, 0) instead. Each line has exactly 2 faces.
function touchingTetrahedra(shape, gap = 0) {
  const [o, p, a, b] = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].map((position) => shape.addPoint(position));
  const q = gap ? shape.addPoint([1 + gap, 0, 0]) : p;
  const [c, d] = [
    [0, -1, 0],
    [0, 0, -1],
  ].map((position) => shape.addPoint(position));
  const upper = addTetrahedron(shape, [o, p, a, b]);
  const lower = addTetrahedron(shape, [o, q, c, d]);
  return { o, p, q, upperLine: upper.op, lowerLine: lower.op };
}

function counts(shape) {
  return { points: shape.points().length, lines: shape.edges().length, faces: shape.faces().length };
}

function ids(items) {
  return items.map((item) => item.id);
}

describe('welding points', () => {
  it('welds a point into an older one close by, and drops the line between them', () => {
    const { scene, shape, objectId, points, lines, faceId } = sceneWith((shape) =>
      addLoop(shape, [
        [0, 0, 0],
        [1, 0, 0],
        [1 + WELD_GAP, 0, 0],
        [1, 1, 0],
        [0, 1, 0],
      ]),
    );
    expect(cleanUp(scene, { objectId })).toEqual({ points: 1, lines: 1, faces: 0, changed: true });
    expect(shape.hasPoint(points[2])).toBe(false);
    expect(shape.face(faceId).loops).toEqual([[lines[0], lines[2], lines[3], lines[4]]]);
    expect(shape.edge(lines[2]).a).toBe(points[1]);
  });

  it('welds two faces that sat a hair apart, so they share one line', () => {
    const { scene, shape, objectId, left, right } = sceneWith((shape) => ({
      left: addLoop(shape, [
        [0, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
        [0, 1, 0],
      ]),
      right: addLoop(shape, [
        [1 + WELD_GAP, 0, 0],
        [2, 0, 0],
        [2, 1, 0],
        [1 + WELD_GAP, 1, 0],
      ]),
    }));
    expect(cleanUp(scene, { objectId })).toEqual({ points: 2, lines: 1, faces: 0, changed: true });
    expect(counts(shape)).toEqual({ points: 6, lines: 7, faces: 2 });
    // The left face's line 1 to 2 is older, so the right face uses it.
    expect(shape.face(right.faceId).loops[0]).toContain(-left.lines[1]);
    expect(shape.facesUsingEdge(left.lines[1])).toEqual([left.faceId, right.faceId]);
  });

  it('leaves points that are farther apart than the weld distance', () => {
    // The third point sits FAR_GAP from the second, off to one side.
    const { scene, shape, objectId } = sceneWith((shape) =>
      addLoop(shape, [
        [0, 0, 0],
        [1, 0, 0],
        [1 + FAR_GAP * FAR_SIDE[0], FAR_GAP * FAR_SIDE[1], 0],
        [1, 1, 0],
        [0, 1, 0],
      ]),
    );
    const before = shape.toData();
    expect(cleanUp(scene, { objectId }).changed).toBe(false);
    expect(shape.toData()).toEqual(before);
    expect(cleanUp(scene, { objectId, weldDistance: ON_SURFACE_TOLERANCE })).toEqual({ points: 1, lines: 1, faces: 0, changed: true });
  });

  it('does not weld two points of one loop when the face would touch itself there', () => {
    // An hourglass whose waist almost closes: welding the waist pinches the face.
    const { scene, shape, objectId } = sceneWith((shape) =>
      addLoop(shape, [
        [0, 0, 0],
        [1, 1, 0],
        [2, 0, 0],
        [2, 2, 0],
        [1, 1 + WELD_GAP, 0],
        [0, 2, 0],
      ]),
    );
    const before = shape.toData();
    expect(cleanUp(scene, { objectId }).changed).toBe(false);
    expect(shape.toData()).toEqual(before);
  });

  it('does not weld across a curved line', () => {
    const { scene, shape, objectId } = sceneWith((shape) =>
      addLoop(
        shape,
        [
          [0, 0, 0],
          [1, 0, 0],
          [1 + WELD_GAP, 0, 0],
          [1, 1, 0],
          [0, 1, 0],
        ],
        { curves: { 1: STROKE } },
      ),
    );
    expect(cleanUp(scene, { objectId }).changed).toBe(false);
    expect(counts(shape)).toEqual({ points: 5, lines: 5, faces: 1 });
  });

  it('keeps two lines apart when joining them would give one line 4 faces', () => {
    // The weld moves the lower tetrahedron's line onto the upper one's. As
    // one line it would have the 2 faces of each, and no longer bound a solid.
    const { scene, shape, objectId, o, p, q, upperLine, lowerLine } = sceneWith((shape) => touchingTetrahedra(shape, WELD_GAP));
    const volume = enclosedVolume(shape);
    expect(cleanUp(scene, { objectId })).toEqual({ points: 1, lines: 0, faces: 0, changed: true });
    expect(shape.hasPoint(q)).toBe(false);
    expect(shape.edgesBetween(o, p)).toEqual([upperLine, lowerLine]);
    for (const edge of shape.edges()) expect(shape.facesUsingEdge(edge.id), `line ${edge.id}`).toHaveLength(SOLID_FACES);
    for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
    expect(Math.abs(enclosedVolume(shape) - volume)).toBeLessThan(VOLUME_SLACK);
    expect(cleanUp(scene, { objectId }).changed).toBe(false);
  });

  it('keeps two lines between the same two points apart when joining them would give one line 4 faces', () => {
    const { scene, shape, objectId, o, p, upperLine, lowerLine } = sceneWith((shape) => touchingTetrahedra(shape));
    const before = shape.toData();
    expect(cleanUp(scene, { objectId }).changed).toBe(false);
    expect(shape.toData()).toEqual(before);
    expect(shape.edgesBetween(o, p)).toEqual([upperLine, lowerLine]);
  });
});

describe('spare points', () => {
  it('joins the two lines at a point in the middle of a straight side', () => {
    const { scene, shape, objectId, points, lines, faceId } = sceneWith((shape) =>
      addLoop(shape, [
        [0, 0, 0],
        [0.5, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
        [0, 1, 0],
      ]),
    );
    expect(cleanUp(scene, { objectId })).toEqual({ points: 1, lines: 1, faces: 0, changed: true });
    expect(shape.hasPoint(points[1])).toBe(false);
    // The older line keeps its id and now reaches the far end.
    expect(shape.edge(lines[0])).toMatchObject({ a: points[0], b: points[2] });
    expect(shape.face(faceId).loops).toEqual([[lines[0], lines[2], lines[3], lines[4]]]);
  });

  it('keeps a point where the side bends', () => {
    const { scene, objectId } = sceneWith((shape) =>
      addLoop(shape, [
        [0, 0, 0],
        [0.5, -BEND_GAP, 0],
        [1, 0, 0],
        [1, 1, 0],
        [0, 1, 0],
      ]),
    );
    expect(cleanUp(scene, { objectId }).changed).toBe(false);
  });

  it('keeps a point between a curved line and a straight one', () => {
    const { scene, objectId } = sceneWith((shape) =>
      addLoop(
        shape,
        [
          [0, 0, 0],
          [0.5, 0, 0],
          [1, 0, 0],
          [1, 1, 0],
          [0, 1, 0],
        ],
        { curves: { 0: STROKE } },
      ),
    );
    expect(cleanUp(scene, { objectId }).changed).toBe(false);
  });

  it('keeps a line the user drew across a face, and the points at its ends', () => {
    // A square split in two by a line from the middle of the bottom to the
    // middle of the top. Both faces lie in one plane.
    const { scene, shape, objectId } = sceneWith((shape) => {
      const [a, m, b, c, n, d] = [
        [0, 0, 0],
        [0.5, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
        [0.5, 1, 0],
        [0, 1, 0],
      ].map((position) => shape.addPoint(position));
      const line = (from, to) => shape.addEdge({ a: from, b: to });
      const [am, mb, bc, cn, nd, da, mn] = [line(a, m), line(m, b), line(b, c), line(c, n), line(n, d), line(d, a), line(m, n)];
      shape.addFace({ loops: [[am, mn, nd, da]] });
      shape.addFace({ loops: [[mb, bc, cn, -mn]] });
    });
    const before = shape.toData();
    expect(cleanUp(scene, { objectId, weldDistance: ON_SURFACE_TOLERANCE }).changed).toBe(false);
    expect(shape.toData()).toEqual(before);
  });

  it('lets a point sit only half a millimeter past a large weld distance off the line', () => {
    for (const [offset, removed] of [
      [JUST_PAST_WELD, true],
      [WELL_PAST_WELD, false],
    ]) {
      const { scene, shape, objectId, points } = sceneWith((shape) =>
        addLoop(shape, [
          [0, 0, 0],
          [LONG_SIDE / 2, offset, 0],
          [LONG_SIDE, 0, 0],
          [LONG_SIDE, LONG_SIDE, 0],
          [0, LONG_SIDE, 0],
        ]),
      );
      expect(cleanUp(scene, { objectId, weldDistance: LARGE_WELD_DISTANCE }).changed, `${offset} m off the line`).toBe(removed);
      expect(shape.hasPoint(points[1])).toBe(!removed);
    }
  });

  it('keeps a loose line, even with a spare point in it', () => {
    const { scene, shape, objectId } = sceneWith((shape) =>
      addLoop(
        shape,
        [
          [0, 0, 0],
          [0.5, 0, 0],
          [1, 0, 0],
        ],
        { face: false },
      ),
    );
    const before = shape.toData();
    expect(cleanUp(scene, { objectId }).changed).toBe(false);
    expect(shape.toData()).toEqual(before);
  });
});

describe('faces with no area and spikes', () => {
  it('removes a sliver face that lies along a line, and the lines only it used', () => {
    const { scene, shape, objectId, square } = sceneWith((shape) => {
      const square = addLoop(shape, [
        [0, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
        [0, 1, 0],
      ]);
      // A point on the square's bottom side, and a face that runs from one
      // end of that side to the other through it, then back along the side.
      const [start, end] = [square.points[0], square.points[1]];
      const middle = shape.addPoint([0.5, 0, 0]);
      const toMiddle = shape.addEdge({ a: start, b: middle });
      const fromMiddle = shape.addEdge({ a: middle, b: end });
      shape.addFace({ loops: [[toMiddle, fromMiddle, -square.lines[0]]] });
      return { square };
    });
    expect(cleanUp(scene, { objectId })).toEqual({ points: 1, lines: 2, faces: 1, changed: true });
    expect(ids(shape.faces())).toEqual([square.faceId]);
    expect(ids(shape.edges())).toEqual(square.lines);
  });

  it('folds a spike: the face runs out along a line and back part way', () => {
    // The top face runs from (0, 0) out to (2, 0), back to (1, 0), and up to
    // (1, 1). The bottom face uses the long line too.
    const { scene, shape, objectId, top, bottom } = sceneWith((shape) => {
      const [origin, far, back, up, low, lowFar] = [
        [0, 0, 0],
        [2, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
        [0, -1, 0],
        [2, -1, 0],
      ].map((position) => shape.addPoint(position));
      const line = (from, to) => shape.addEdge({ a: from, b: to });
      const [out, spike, rise, home] = [line(origin, far), line(far, back), line(back, up), line(up, origin)];
      const [down, along, climb] = [line(origin, low), line(low, lowFar), line(lowFar, far)];
      return {
        top: { faceId: shape.addFace({ loops: [[out, spike, rise, home]] }), out, spike, back, far },
        bottom: shape.addFace({ loops: [[down, along, climb, -out]] }),
      };
    });
    expect(cleanUp(scene, { objectId }).changed).toBe(true);
    // The long line now ends at (1, 0), and the bottom face runs on to (2, 0)
    // along the spike's line, so it has no gap.
    expect(shape.edge(top.out)).toMatchObject({ b: top.back });
    expect(shape.loopPoints(shape.face(top.faceId).loops[0])).toHaveLength(3);
    expect(shape.face(bottom).loops[0]).toContain(-top.out);
    expect(shape.face(bottom).loops[0]).toContain(top.spike);
    expect(counts(shape)).toEqual({ points: 6, lines: 7, faces: 2 });
  });
});

describe('the scope and the result', () => {
  it('only touches the given points', () => {
    const { scene, shape, objectId, points } = sceneWith((shape) =>
      addLoop(shape, [
        [0, 0, 0],
        [0.5, 0, 0],
        [1, 0, 0],
        [1, 0.5, 0],
        [1, 1, 0],
        [0, 1, 0],
      ]),
    );
    // Both points 1 and 3 are spare, but only point 1 is on the list.
    const pointIds = points.filter((pointId) => pointId !== points[3]);
    expect(cleanUp(scene, { objectId, pointIds })).toEqual({ points: 1, lines: 1, faces: 0, changed: true });
    expect(shape.hasPoint(points[1])).toBe(false);
    expect(shape.hasPoint(points[3])).toBe(true);
  });

  it('tells onWeld about each weld, as the point that went and the point it joined', () => {
    const { scene, objectId, points } = sceneWith((shape) =>
      addLoop(shape, [
        [0, 0, 0],
        [1, 0, 0],
        [1 + WELD_GAP, 0, 0],
        [1, 1, 0],
        [0, 1, 0],
      ]),
    );
    const welds = [];
    cleanUp(scene, { objectId, onWeld: (from, into) => welds.push([from, into]) });
    expect(welds).toEqual([[points[2], points[1]]]);
  });

  it('refuses a weld distance below 0', () => {
    const { scene, objectId } = sceneWith((shape) => addLoop(shape, [[0, 0, 0], [1, 0, 0], [0, 1, 0]]));
    expect(() => cleanUp(scene, { objectId, weldDistance: -1 })).toThrow('weld distance');
  });
});

describe('the empty cube from a bug report', () => {
  for (const [title, weldDistance, gone] of [
    ['welds only points closer than the point join distance', POINT_JOIN_DISTANCE, STRICT_GONE],
    ['welds points up to 1 mm apart, as the Clean up button does', BUTTON_WELD_DISTANCE, BUTTON_GONE],
  ]) {
    it(`${title}, and keeps the shape closed`, () => {
      const scene = sceneFromFile(EMPTY_CUBE_FILE);
      const shape = scene.shapeOfObject(EMPTY_CUBE_OBJECT);
      expect(counts(shape)).toEqual(EMPTY_CUBE_COUNTS);
      const before = { points: ids(shape.points()), lines: ids(shape.edges()), faces: ids(shape.faces()) };
      const volume = enclosedVolume(shape);
      const removed = cleanUp(scene, { objectId: EMPTY_CUBE_OBJECT, weldDistance });
      expect(removed).toEqual({ points: gone.points.length, lines: gone.lines.length, faces: gone.faces.length, changed: true });
      const now = { points: ids(shape.points()), lines: ids(shape.edges()), faces: ids(shape.faces()) };
      for (const kind of ['points', 'lines', 'faces']) expect(before[kind].filter((id) => !now[kind].includes(id))).toEqual(gone[kind]);
      expect(isClosedSurface(shape)).toBe(true);
      for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
      expect(Math.abs(enclosedVolume(shape) - volume)).toBeLessThan(VOLUME_SLACK);
      // The spike in face 389 is gone: it no longer runs back to point 362
      // along line 335.
      expect(shape.edge(SPIKE_LINE).a === SPIKE_TIP || shape.edge(SPIKE_LINE).b === SPIKE_TIP).toBe(true);
      expect(shape.face(SPIKE_FACE).loops[0]).toHaveLength(4);
      // A second clean up finds nothing more.
      expect(cleanUp(scene, { objectId: EMPTY_CUBE_OBJECT, weldDistance }).changed).toBe(false);
    });
  }
});

// The user's "want to join" tile. In o2, face 95 runs from point 51 up to
// point 153, out to point 71 and back down line 86 to point 51. Point 153
// sits 1.002 mm off line 86, a hair more than 1 mm, so the face is a thin
// spike along that line.
const TILE_FILE = 'bugs/want-to-join.json';
const TILE_OBJECT = 'o2';
const TILE_COUNTS = { points: 40, lines: 61, faces: 21 };
const SLIVER_FACE = 95;
const SLIVER_LINE = 86;
const SLIVER_TIP = 71;
const SLIVER_POINT = 153;
const SLIVER_LINE_START = 51;
// The face on the other side of line 86.
const BESIDE_SLIVER = 94;

describe('the want to join tile from a bug report', () => {
  it('folds the sliver at the Clean up button weld distance, and keeps the shape closed', () => {
    const scene = sceneFromFile(TILE_FILE);
    const shape = scene.shapeOfObject(TILE_OBJECT);
    const volume = enclosedVolume(shape);
    expect(shape.loopPoints(shape.face(SLIVER_FACE).loops[0])).toContain(SLIVER_TIP);
    expect(cleanUp(scene, { objectId: TILE_OBJECT, weldDistance: BUTTON_WELD_DISTANCE }).changed).toBe(true);
    expect(counts(shape)).toEqual(TILE_COUNTS);
    // Line 86 now stops at point 153, and face 95 no longer runs out to
    // point 71. The face beside it runs through point 153 instead.
    expect([shape.edge(SLIVER_LINE).a, shape.edge(SLIVER_LINE).b].sort(byNumber)).toEqual([SLIVER_LINE_START, SLIVER_POINT]);
    expect(shape.loopPoints(shape.face(SLIVER_FACE).loops[0])).not.toContain(SLIVER_TIP);
    expect(shape.loopPoints(shape.face(BESIDE_SLIVER).loops[0])).toContain(SLIVER_POINT);
    expect(isClosedSurface(shape)).toBe(true);
    for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
    expect(Math.abs(enclosedVolume(shape) - volume)).toBeLessThan(VOLUME_SLACK);
  });

  it('leaves the sliver at the point join distance that Cut uses', () => {
    const scene = sceneFromFile(TILE_FILE);
    const shape = scene.shapeOfObject(TILE_OBJECT);
    expect(cleanUp(scene, { objectId: TILE_OBJECT }).changed).toBe(false);
    expect(shape.loopPoints(shape.face(SLIVER_FACE).loops[0])).toContain(SLIVER_TIP);
  });
});

// The user's "thin walls" scene: a Move join filled walls inside the solid.
// Every line of faces 446, 447, 450, 451 and 452 has 3 or more faces. Face
// 451 lies on one plane over 447 and 452. Face 447 is a real face: without
// it, 4 lines would have 1 face. Ids found by hand in the file.
const THIN_FILE = 'bugs/thin-walls.json';
const THIN_OBJECT = 'o2';
const THIN_COUNTS = { points: 59, lines: 98, faces: 40 };
const THIN_WALLS = [446, 450, 451, 452];
const THIN_REAL_FACE = 447;
// A point of the solid that no wall uses.
const AWAY_FROM_WALLS = 1;

describe('the thin walls scene from a bug report', () => {
  it('removes the 4 walls inside the solid and leaves one closed solid', () => {
    const scene = sceneFromFile(THIN_FILE);
    const shape = scene.shapeOfObject(THIN_OBJECT);
    expect(counts(shape)).toEqual(THIN_COUNTS);
    const handFixed = sceneFromFile(THIN_FILE);
    erase(handFixed, { objectId: THIN_OBJECT, faceIds: THIN_WALLS });
    const before = ids(shape.faces());
    const removed = cleanUp(scene, { objectId: THIN_OBJECT, weldDistance: BUTTON_WELD_DISTANCE });
    expect(removed).toEqual({ points: 0, lines: 0, faces: THIN_WALLS.length, changed: true });
    expect(before.filter((id) => !ids(shape.faces()).includes(id))).toEqual(THIN_WALLS);
    expect(shape.hasFace(THIN_REAL_FACE)).toBe(true);
    for (const edge of shape.edges()) expect(shape.facesUsingEdge(edge.id)).toHaveLength(SOLID_FACES);
    expect(isClosedSurface(shape)).toBe(true);
    for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
    // The solid keeps all of its room: the same as removing the walls by hand.
    expect(Math.abs(enclosedVolume(shape) - enclosedVolume(handFixed.shapeOfObject(THIN_OBJECT)))).toBeLessThan(VOLUME_SLACK);
    expect(cleanUp(scene, { objectId: THIN_OBJECT, weldDistance: BUTTON_WELD_DISTANCE }).changed).toBe(false);
  });

  it('keeps the walls when the points it works on do not take in a wall', () => {
    const scene = sceneFromFile(THIN_FILE);
    const shape = scene.shapeOfObject(THIN_OBJECT);
    expect(shape.hasPoint(AWAY_FROM_WALLS)).toBe(true);
    cleanUp(scene, { objectId: THIN_OBJECT, pointIds: [AWAY_FROM_WALLS], weldDistance: BUTTON_WELD_DISTANCE });
    THIN_WALLS.forEach((faceId) => expect(shape.hasFace(faceId)).toBe(true));
  });
});
