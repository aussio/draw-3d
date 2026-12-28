// Show openings: the lines with 1 face (openings) and with 3 or more faces
// (extra faces), and how many openings they make.
import { describe, expect, it } from 'vitest';
import { faceUses, findOpenings, shapeOpenings } from '../../src/modeling/openings.js';
import { createScene } from '../../src/doc/scene.js';
import { readScene } from '../../src/format/sceneFormat.js';
import { sceneFromFile } from '../doc/shapeChecks.js';

// The user's "empty cube open corner" tile: two holes, each a loop of 6 lines.
const FIRST_OPENING = [227, 229, 350, 366, 236, 234];
const SECOND_OPENING = [301, 324, 337, 372, 318, 303];
// The thin walls scene before Clean up: lines with 3, 4 and 5 faces.
const THIN_WALL_LINES = [227, 234, 236, 320, 335, 341, 364, 366, 369, 371, 372, 377];

const sorted = (ids) => [...ids].sort((first, second) => first - second);

describe('Show openings', () => {
  it('finds the two openings of the open corner tile, and no extra faces', () => {
    const scene = sceneFromFile('bugs/open-corner.json');
    const found = findOpenings(scene);
    expect(found.objects.map((objectFound) => objectFound.objectId)).toEqual(['o2']);
    expect(found.objects[0].openingLines).toEqual(sorted([...FIRST_OPENING, ...SECOND_OPENING]));
    expect(found.objects[0].extraFaceLines).toEqual([]);
    expect(found).toMatchObject({ openings: 2, openingLines: 12, extraFaceLines: 0 });
  });

  it('counts each loop of 1-face lines around a hole as one opening', () => {
    const shape = sceneFromFile('bugs/open-corner.json').shapeOfObject('o2');
    const pointsAround = (edgeIds) => sorted(new Set(edgeIds.flatMap((edgeId) => [shape.edge(edgeId).a, shape.edge(edgeId).b])));
    expect(pointsAround(FIRST_OPENING)).toEqual(sorted([225, 226, 228, 264, 235, 233]));
    expect(pointsAround(SECOND_OPENING)).toEqual(sorted([300, 298, 248, 336, 239, 302]));
    expect(shapeOpenings(shape).openings).toBe(2);
  });

  it('finds the lines with extra faces in the thin walls scene, and no openings', () => {
    const found = findOpenings(sceneFromFile('bugs/thin-walls.json'));
    expect(found.objects[0].extraFaceLines).toEqual(THIN_WALL_LINES);
    expect(found.objects[0].openingLines).toEqual([]);
    expect(found).toMatchObject({ openings: 0, openingLines: 0, extraFaceLines: THIN_WALL_LINES.length });
  });

  it('finds nothing on a closed box, and leaves lines with no face alone', () => {
    expect(findOpenings(sceneFromFile('box.json'))).toMatchObject({ objects: [], openings: 0, openingLines: 0, extraFaceLines: 0 });
    expect(findOpenings(sceneFromFile('strokes.json')).objects).toEqual([]);
  });

  it('counts the outline and the hole of a single face as two openings', () => {
    const found = findOpenings(sceneFromFile('faceWithHole.json'));
    expect(found).toMatchObject({ openings: 2, openingLines: 8, extraFaceLines: 0 });
  });

  it('looks at every object, and counts a shape that two objects place twice', () => {
    const data = sceneFromFile('bugs/open-corner.json').toData();
    const copy = { ...data.objects[0], id: 'o99', transform: { translation: [3, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } };
    const found = findOpenings(createScene({ ...data, nextId: undefined, objects: [...data.objects, copy] }));
    expect(found.objects.map((objectFound) => objectFound.objectId)).toEqual(['o2', 'o99']);
    expect(found).toMatchObject({ openings: 4, openingLines: 24 });
  });

  it('counts a line that one face runs along out and back as closed', () => {
    const file = {
      format: 'line-cube-scene',
      version: 3,
      model: {
        shapes: [
          {
            id: 's1',
            points: [
              [1, 0, 0, 0],
              [2, 1, 0, 0],
              [3, 1, 1, 0],
              [4, 0, 1, 0],
              [5, 0.5, 0.5, 0],
            ],
            edges: [
              { id: 6, a: 1, b: 2 },
              { id: 7, a: 2, b: 3 },
              { id: 8, a: 3, b: 4 },
              { id: 9, a: 4, b: 1 },
              { id: 10, a: 1, b: 5 },
            ],
            // A slit from point 1 in to point 5 and back.
            faces: [{ id: 11, loops: [[6, 7, 8, 9, 10, -10]] }],
          },
        ],
        objects: [{ id: 'o2', shape: 's1' }],
      },
    };
    const found = findOpenings(createScene(readScene(JSON.stringify(file)).model)).objects[0];
    expect(found.openingLines).toEqual([6, 7, 8, 9]);
    expect(found.openings).toBe(1);
  });
});

describe('faceUses', () => {
  it('counts each use of a line, so a face that runs out and back along it counts twice', () => {
    const uses = faceUses([{ loops: [[1, 2, 3, -2]] }, { loops: [[-1], [4]] }]);
    expect([...uses]).toEqual([[1, 2], [2, 2], [3, 1], [4, 1]]);
  });
});
