// The scene: plain model data in and out, the model-wide counter, extract
// and the world-to-object conversion.
import { describe, expect, it } from 'vitest';
import { writeScene } from '../../src/format/sceneFormat.js';
import { createScene, objectName } from '../../src/doc/scene.js';
import { insertSceneData } from '../../src/modeling/edits.js';
import { readShapeFile, sceneFromFile, shapeFileText } from './shapeChecks.js';

const TEST_SHAPE_FILES = ['box.json', 'donut.json', 'faceWithHole.json', 'strokes.json', 'cutLines.json'];
const POSITION_DIGITS = 9;
// An object 2 m up, turned a quarter turn about +Z, at twice the size.
const QUARTER_TURN_ABOUT_Z = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
const PLACED_TRANSFORM = { translation: [0, 0, 2], rotation: QUARTER_TURN_ABOUT_Z, scale: [2, 2, 2] };
const SECOND_BOX_OFFSET = [3, 0, 0];

describe('scene data', () => {
  for (const fileName of TEST_SHAPE_FILES) {
    it(`${fileName}: gives back the model it loaded, with the same bytes`, () => {
      const data = readShapeFile(fileName);
      const scene = createScene(data.model);
      expect(scene.toData()).toEqual(data.model);
      expect(writeScene({ model: scene.toData(), view: data.view })).toBe(shapeFileText(fileName));
    });
  }

  it('fromData replaces everything in place', () => {
    const scene = sceneFromFile('box.json');
    const donut = readShapeFile('donut.json').model;
    scene.fromData(donut);
    expect(scene.toData()).toEqual(donut);
  });

  it('shares one counter between shapes and objects', () => {
    const scene = sceneFromFile('box.json');
    const shape = scene.addShape();
    const objectId = scene.addObject({ shape: shape.id });
    expect([shape.id, objectId]).toEqual(['s3', 'o4']);
    expect(scene.nextId).toBe(5);
    expect(() => scene.addObject({ id: 'o3' })).toThrow('same number as s3');
  });

  it('never hands out a removed id again', () => {
    const scene = sceneFromFile('box.json');
    scene.removeObject('o2');
    scene.removeShape('s1');
    expect(scene.addShape().id).toBe('s3');
  });

  it('fails loudly on a missing object or a shape still in use', () => {
    const scene = sceneFromFile('box.json');
    expect(() => scene.object('o9')).toThrow('object o9 does not exist');
    expect(() => scene.removeShape('s1')).toThrow('still used by o2');
  });

  it('extract gives the objects and their shapes, with no view', () => {
    const scene = sceneFromFile('box.json');
    const { objectIds } = insertSceneData(scene, { model: readShapeFile('donut.json').model, offset: SECOND_BOX_OFFSET });
    const extracted = scene.extract(objectIds);
    expect(extracted.objects.map((object) => object.id)).toEqual(objectIds);
    expect(extracted.shapes.map((shape) => shape.id)).toEqual([scene.object(objectIds[0]).shape]);
    expect(extracted.nextId).toBe(5);
    expect(extracted.objects[0].transform.translation).toEqual(SECOND_BOX_OFFSET);
    expect(extracted).not.toHaveProperty('view');
    expect(createScene(extracted).toData()).toEqual(extracted);
  });

  it('converts between world space and object space', () => {
    const scene = createScene();
    const objectId = scene.addObject({ transform: PLACED_TRANSFORM });
    const space = scene.space(objectId);
    const world = space.toWorld([1, 0, 0]);
    [0, 2, 2].forEach((value, axis) => expect(world[axis]).toBeCloseTo(value, POSITION_DIGITS));
    space.toObject(world).forEach((value, axis) => expect(value).toBeCloseTo([1, 0, 0][axis], POSITION_DIGITS));
    const direction = space.directionToWorld([0, 1, 0]);
    [-1, 0, 0].forEach((value, axis) => expect(direction[axis]).toBeCloseTo(value, POSITION_DIGITS));
  });
});

describe('objectName', () => {
  it('gives the name, or "Object" and the id number for an object with none', () => {
    const scene = createScene();
    const named = scene.addObject({ name: 'Table' });
    const unnamed = scene.addObject({});
    expect(objectName(scene.object(named))).toBe('Table');
    expect(objectName(scene.object(unnamed))).toBe(`Object ${unnamed.slice(1)}`);
  });
});
