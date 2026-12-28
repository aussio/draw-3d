// The clean up preview in modeling/cleanUpPreview.js, which must match what a
// real Clean up does, and the user's two untidy corners from a bug report.
import { describe, expect, it } from 'vitest';
import { ON_SURFACE_TOLERANCE } from '../../src/core/tolerances.js';
import { meshFace } from '../../src/mesh/meshing.js';
import { cleanUp } from '../../src/modeling/cleanUp.js';
import { previewCleanUp } from '../../src/modeling/cleanUpPreview.js';
import { enclosedVolume, sceneFromFile, sharedLineSigns } from '../doc/shapeChecks.js';

// The user's shape: thin walls, with two corners at the bottom where a few
// points sit close together because the walls do not quite line up. Points
// 248, 309 and 322 are 8.2 to 25.2 mm apart, and points 336 and 370 are
// 9.1 mm apart. No other two points are closer than 50 mm. It is the same
// file as the thin walls scene in test/modeling/cleanUp.test.js, so it also has
// the 4 walls inside its solid, and face 447, which is real.
const CORNERS_FILE = 'bugs/cleanup-corners.json';
const CORNERS_OBJECT = 'o2';
const CORNERS_COUNTS = { points: 59, lines: 98, faces: 40 };
const CORNERS_CLEAN = { points: 56, lines: 96, faces: 36 };
const CORNERS_WALLS = [446, 450, 451, 452];
const CORNERS_REAL_FACE = 447;
// Every line of a closed solid has exactly 2 faces.
const SOLID_FACES = 2;
// A distance a little over the widest gap, 25.2 mm.
const CORNER_DISTANCE = 0.026;
// Each corner becomes its oldest point.
const FIRST_CORNER = [248, 309, 322];
const SECOND_CORNER = [336, 370];
const CORNER_JOINS = [
  [309, 248],
  [322, 248],
  [370, 336],
];
// What else changes at that distance: the lines between the corner points
// go, the lines that ran to the newer points now run to the corner that
// stays, the faces around both corners change, and the walls go.
const CORNER_LINES = [310, 312, 323, 324, 337, 371, 372, 378];
const CORNER_LINES_GONE = [310, 323];
const CORNER_FACES = [286, 293, 381, 385, 386, 392, 396, ...CORNERS_WALLS];
// Once point 370 joins point 336, line 371 runs between the same two points
// as line 339. Each has 2 faces from a different part of the surface, so
// they stay two lines: as one, it would have 4 faces.
const BESIDE_LINES = [339, 371];
const BESIDE_ENDS = [336, 368];
// Each distance gives the same result as the one above, up to the most the
// slider allows: 25 mm joins only the two closest pairs, and 50 mm does
// nothing more than 26 mm.
const JUST_UNDER = 0.025;
const SLIDER_MOST = 0.05;
// The volume inside moves by less than this share of the volume after a
// Clean up at 1 mm, which only removes the walls. Joining a corner tilts the
// walls at it by up to 24 mm, which moves about 1 liter.
const VOLUME_SHARE_SLACK = 1e-3;
// The user's empty cube, which Clean up tidies at 1 mm.
const EMPTY_CUBE_FILE = 'bugs/empty-cube.json';
const EMPTY_CUBE_OBJECT = 'o2';

// What a real Clean up changes, found by comparing the shape before and
// after: the same lists the preview gives.
function realChanges(fileName, objectId, weldDistance) {
  const scene = sceneFromFile(fileName);
  const shape = scene.shapeOfObject(objectId);
  const before = { points: shape.points(), lines: shape.edges(), faces: shape.faces() };
  const joins = [];
  const removed = cleanUp(scene, { objectId, weldDistance, onWeld: (from, into) => joins.push([from, into]) });
  const joined = new Set(joins.flat());
  const lines = before.lines.filter((edge) => !shape.hasEdge(edge.id) || shape.edge(edge.id) !== edge).map((edge) => edge.id);
  const faces = before.faces
    .filter((face) => !shape.hasFace(face.id) || shape.face(face.id) !== face || face.loops.flat().some((entry) => lines.includes(Math.abs(entry))))
    .map((face) => face.id);
  const points = before.points.filter((point) => joined.has(point.id) || !shape.hasPoint(point.id)).map((point) => point.id);
  return { scene, shape, preview: { objectId, points, lines, faces, joins, removed } };
}

function counts(shape) {
  return { points: shape.points().length, lines: shape.edges().length, faces: shape.faces().length };
}

describe('the clean up preview', () => {
  for (const [title, fileName, objectId, weldDistance] of [
    ['the corners at 26 mm', CORNERS_FILE, CORNERS_OBJECT, CORNER_DISTANCE],
    ['the corners at 1 mm', CORNERS_FILE, CORNERS_OBJECT, ON_SURFACE_TOLERANCE],
    ['the empty cube at 1 mm', EMPTY_CUBE_FILE, EMPTY_CUBE_OBJECT, ON_SURFACE_TOLERANCE],
  ]) {
    it(`matches a real Clean up on ${title}, and leaves the scene alone`, () => {
      const scene = sceneFromFile(fileName);
      const before = scene.toData();
      const preview = previewCleanUp(scene, { objectId, weldDistance });
      expect(scene.toData()).toEqual(before);
      expect(preview).toEqual(realChanges(fileName, objectId, weldDistance).preview);
    });
  }

  it('shows nothing when the object is already clean', () => {
    // A first Clean up removes the file's 4 thin walls, so the object is clean.
    const scene = sceneFromFile(CORNERS_FILE);
    cleanUp(scene, { objectId: CORNERS_OBJECT, weldDistance: ON_SURFACE_TOLERANCE });
    const preview = previewCleanUp(scene, { objectId: CORNERS_OBJECT, weldDistance: ON_SURFACE_TOLERANCE });
    expect(preview).toMatchObject({ points: [], lines: [], faces: [], joins: [], removed: { changed: false } });
  });

  it('shows each corner point, the lines that go or move and the faces around them on the corners at 26 mm', () => {
    const preview = previewCleanUp(sceneFromFile(CORNERS_FILE), { objectId: CORNERS_OBJECT, weldDistance: CORNER_DISTANCE });
    expect(preview.points).toEqual([...FIRST_CORNER, ...SECOND_CORNER]);
    expect(preview.joins).toEqual(CORNER_JOINS);
    expect(preview.lines).toEqual(CORNER_LINES);
    expect(preview.faces).toEqual(CORNER_FACES);
  });
});

describe('the untidy corners from a bug report', () => {
  it('joins each corner into one point at 26 mm, removes the walls, and leaves one closed solid', () => {
    const scene = sceneFromFile(CORNERS_FILE);
    const shape = scene.shapeOfObject(CORNERS_OBJECT);
    expect(counts(shape)).toEqual(CORNERS_COUNTS);
    const wallsOnly = sceneFromFile(CORNERS_FILE);
    cleanUp(wallsOnly, { objectId: CORNERS_OBJECT, weldDistance: ON_SURFACE_TOLERANCE });
    const volume = enclosedVolume(wallsOnly.shapeOfObject(CORNERS_OBJECT));
    const lines = shape.edges().map((edge) => edge.id);
    expect(cleanUp(scene, { objectId: CORNERS_OBJECT, weldDistance: CORNER_DISTANCE })).toEqual({ points: 3, lines: 2, faces: 4, changed: true });
    expect(counts(shape)).toEqual(CORNERS_CLEAN);
    expect(FIRST_CORNER.filter((pointId) => shape.hasPoint(pointId))).toEqual([FIRST_CORNER[0]]);
    expect(SECOND_CORNER.filter((pointId) => shape.hasPoint(pointId))).toEqual([SECOND_CORNER[0]]);
    expect(lines.filter((edgeId) => !shape.hasEdge(edgeId))).toEqual(CORNER_LINES_GONE);
    expect(CORNERS_WALLS.filter((faceId) => shape.hasFace(faceId))).toEqual([]);
    expect(shape.hasFace(CORNERS_REAL_FACE)).toBe(true);
    expect(shape.edgesBetween(...BESIDE_ENDS)).toEqual(BESIDE_LINES);
    // Every line has exactly 2 faces, the faces point outward, and every
    // face still fills.
    for (const edge of shape.edges()) expect(shape.facesUsingEdge(edge.id), `line ${edge.id}`).toHaveLength(SOLID_FACES);
    for (const signs of sharedLineSigns(shape)) expect(signs).toEqual([-1, 1]);
    for (const face of shape.faces()) expect(meshFace(shape, face).indices.length, `face ${face.id}`).toBeGreaterThan(0);
    expect(Math.abs(enclosedVolume(shape) - volume)).toBeLessThan(volume * VOLUME_SHARE_SLACK);
    // A second clean up finds nothing more.
    expect(cleanUp(scene, { objectId: CORNERS_OBJECT, weldDistance: CORNER_DISTANCE }).changed).toBe(false);
  });

  it('gives the same shape at 26 mm after a Clean up at 1 mm has removed the walls', () => {
    const atOnce = sceneFromFile(CORNERS_FILE);
    cleanUp(atOnce, { objectId: CORNERS_OBJECT, weldDistance: CORNER_DISTANCE });
    const inTwo = sceneFromFile(CORNERS_FILE);
    expect(cleanUp(inTwo, { objectId: CORNERS_OBJECT, weldDistance: ON_SURFACE_TOLERANCE })).toMatchObject({ faces: CORNERS_WALLS.length });
    expect(cleanUp(inTwo, { objectId: CORNERS_OBJECT, weldDistance: CORNER_DISTANCE })).toEqual({ points: 3, lines: 2, faces: 0, changed: true });
    expect(inTwo.toData()).toEqual(atOnce.toData());
  });

  it('joins only the closest pairs just under the widest gap, and nothing more at the most the slider allows', () => {
    const under = previewCleanUp(sceneFromFile(CORNERS_FILE), { objectId: CORNERS_OBJECT, weldDistance: JUST_UNDER });
    expect(under.joins).toEqual([
      [322, 309],
      [370, 336],
    ]);
    const most = previewCleanUp(sceneFromFile(CORNERS_FILE), { objectId: CORNERS_OBJECT, weldDistance: SLIDER_MOST });
    const corner = previewCleanUp(sceneFromFile(CORNERS_FILE), { objectId: CORNERS_OBJECT, weldDistance: CORNER_DISTANCE });
    expect(most).toEqual(corner);
  });
});
