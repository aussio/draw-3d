// Where objects lie in the world, and the free place beside other objects.
import { describe, expect, it } from 'vitest';
import { createScene } from '../../src/doc/scene.js';
import { besideOffset, worldBox } from '../../src/modeling/measure.js';
import { sceneFromFile } from '../doc/shapeChecks.js';

const FAR_AWAY = 10;
const DISC_DIAMETER = 1;
const boxAt = (x) => ({ min: [x, 0, 0], max: [x + 1, 1, 1] });

describe('worldBox', () => {
  it('holds every object, and an empty scene has none', () => {
    expect(worldBox(sceneFromFile('box.json'))).toEqual(boxAt(0));
    expect(worldBox(createScene())).toBeNull();
  });

  it('holds a closed line as it bends, not only its one point', () => {
    const { min, max } = worldBox(sceneFromFile('disc.json'));
    expect(max[0] - min[0]).toBeCloseTo(DISC_DIAMETER);
    expect(max[1] - min[1]).toBeCloseTo(DISC_DIAMETER);
  });
});

describe('besideOffset', () => {
  it('goes to the right by whole meters when the place is taken', () => {
    expect(besideOffset([boxAt(0)], boxAt(0))).toEqual([2, 0, 0]);
    expect(besideOffset([boxAt(0)], boxAt(0.5))).toEqual([2, 0, 0]);
  });

  it('stays when the place is free', () => {
    expect(besideOffset([boxAt(0)], boxAt(FAR_AWAY))).toEqual([0, 0, 0]);
    expect(besideOffset([], boxAt(0))).toEqual([0, 0, 0]);
  });

  it('passes every box in the way, in any order, and stops in the first gap', () => {
    expect(besideOffset([boxAt(2), boxAt(FAR_AWAY), boxAt(0)], boxAt(0))).toEqual([4, 0, 0]);
  });
});
