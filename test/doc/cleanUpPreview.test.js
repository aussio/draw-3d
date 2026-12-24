// The clean up preview in doc/cleanUpPreview.js, which must match what a
// real Clean up does, and the user's two untidy corners from a bug report.
import { describe, expect, it } from 'vitest';
import { ON_SURFACE_TOLERANCE } from '../../src/core/tolerances.js';
import { cleanUp } from '../../src/doc/cleanUp.js';
import { previewCleanUp } from '../../src/doc/cleanUpPreview.js';
import { meshFace } from '../../src/mesh/meshing.js';
import { enclosedVolume, sceneFromFile } from './shapeChecks.js';

// The user's shape: thin walls, with two corners at the bottom where a few
// points sit close together because the walls do not quite line up. Points
// 248, 309 and 322 are 8.2 to 25.2 mm apart, and points 336 and 370 are
// 9.1 mm apart. No other two points are closer than 50 mm.
const CORNERS_FILE = 'bugs/cleanup-corners.json';
const CORNERS_OBJECT = 'o2';
const CORNERS_COUNTS = { points: 59, lines: 98, faces: 40 };
const CORNERS_CLEAN = { points: 56, lines: 95, faces: 40 };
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
// stays, and the faces around both corners change.
const CORNER_LINES = [310, 312, 323, 324, 337, 371, 372, 378];
const CORNER_LINES_GONE = [310, 323, 371];
const CORNER_FACES = [286, 293, 381, 385, 386, 392, 396, 450];
// Each distance gives the same result as the one above, up to the most the
// slider allows: 25 mm joins only the two closest pairs, and 50 mm does
// nothing more than 26 mm.
const JUST_UNDER = 0.025;
const SLIDER_MOST = 0.05;
// The volume inside moves by less than this share of it. Joining a corner
// tilts the walls at it by up to 24 mm, which moves about 3 liters.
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
  it('joins each corner into one point at 26 mm, and the shape stays closed and filled', () => {
    const scene = sceneFromFile(CORNERS_FILE);
    const shape = scene.shapeOfObject(CORNERS_OBJECT);
    expect(counts(shape)).toEqual(CORNERS_COUNTS);
    const volume = enclosedVolume(shape);
    const lines = shape.edges().map((edge) => edge.id);
    expect(cleanUp(scene, { objectId: CORNERS_OBJECT, weldDistance: CORNER_DISTANCE })).toEqual({ points: 3, lines: 3, faces: 0, changed: true });
    expect(counts(shape)).toEqual(CORNERS_CLEAN);
    expect(FIRST_CORNER.filter((pointId) => shape.hasPoint(pointId))).toEqual([FIRST_CORNER[0]]);
    expect(SECOND_CORNER.filter((pointId) => shape.hasPoint(pointId))).toEqual([SECOND_CORNER[0]]);
    expect(lines.filter((edgeId) => !shape.hasEdge(edgeId))).toEqual(CORNER_LINES_GONE);
    // No line is left with only one face, and every face still fills.
    for (const edge of shape.edges()) expect(shape.facesUsingEdge(edge.id).length, `line ${edge.id}`).toBeGreaterThanOrEqual(2);
    for (const face of shape.faces()) expect(meshFace(shape, face).indices.length, `face ${face.id}`).toBeGreaterThan(0);
    expect(Math.abs(enclosedVolume(shape) - volume)).toBeLessThan(Math.abs(volume) * VOLUME_SHARE_SLACK);
    // A second clean up finds nothing more.
    expect(cleanUp(scene, { objectId: CORNERS_OBJECT, weldDistance: CORNER_DISTANCE }).changed).toBe(false);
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
