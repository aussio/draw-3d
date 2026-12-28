// The object bar's plain helpers: the "Drawing in" text and the spot of the
// "Make new object" button.
import { describe, expect, it } from 'vitest';
import { drawLine } from '../../src/modeling/edits.js';
import { COMMANDS } from '../../src/ui/commands.js';
import { looseLineSpot, objectBarText } from '../../src/ui/objectBar.js';
import { sceneFromFile } from '../doc/shapeChecks.js';

const BOX_OBJECT = 'o2';
const MOVED_BOX = { translation: [0, 2, 0] };

describe('object bar', () => {
  it('names the open object, and shows nothing when none is open', () => {
    const scene = sceneFromFile('box.json');
    expect(objectBarText(scene, BOX_OBJECT)).toBe('Drawing in: Box');
    expect(objectBarText(scene, null)).toBeNull();
    scene.updateObject(BOX_OBJECT, { name: '' });
    expect(objectBarText(scene, BOX_OBJECT)).toBe('Drawing in: Object 2');
  });

  it('puts the button at the middle of the loose line, in world space', () => {
    const scene = sceneFromFile('box.json');
    scene.updateObject(BOX_OBJECT, { transform: MOVED_BOX });
    const { edgeId } = drawLine(scene, { objectId: BOX_OBJECT, start: { position: [2, 0, 0] }, end: { position: [3, 0, 0] } });
    expect(looseLineSpot(scene, { objectId: BOX_OBJECT, edgeId })).toEqual([2.5, 2, 0]);
    expect(looseLineSpot(scene, null)).toBeNull();
    scene.shapeOfObject(BOX_OBJECT).removeEdge(edgeId);
    expect(looseLineSpot(scene, { objectId: BOX_OBJECT, edgeId })).toBeNull();
  });

  it('has Done and New object on the bar, and Make new object for the loose line', () => {
    const names = (group) => COMMANDS.filter((row) => row.group === group).map((row) => row.name);
    expect(names('objectBar')).toEqual(['done', 'newObject']);
    expect(names('looseLine')).toEqual(['makeNewObject']);
    expect(names('objects')).toEqual(['join', 'separate', 'deleteSelection']);
    expect(names('cleanUp')).toEqual(['cleanUp', 'cleanUpAfterCut', 'showOpenings']);
  });
});
