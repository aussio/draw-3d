// Picking against the scene data and the mesh cache. Picking never reads
// the settings, so faces pick even with show faces off.
import { describe, expect, it } from 'vitest';
import { SCREEN_MIDDLE, queryParts } from './viewHelpers.js';

// Box ids from test/shapes/buildShapes.js: point 7 sits at (1, 1, 1), and
// line 9 runs from point 5 at (0, 0, 1) to point 6 at (1, 0, 1).
const BOX_OBJECT = 'o2';
const CORNER_POINT = 7;
const FRONT_BOTTOM_LINE = 9;
const BOX_MIDDLE = [0.5, 0.5, 0.5];
const FROM_FRONT = [0.5, 0.5, 6];
const FROM_BEHIND = [0.5, 0.5, -5];
const CLOSE = 6;
const DISC_CAMERA = [2, 5, 6];
const PIXELS_AWAY = 3;
// Close to the box and low, so its lines run away from the camera.
const FROM_NEARBY = [1.6, 1.1, 2.2];
const RIGHT_TOP_LINE_SPOTS = [0.1, 0.5, 0.9].map((z) => [1, 1, z]);

describe('picking', () => {
  it('finds the point under the pen first', () => {
    const { picking, viewport } = queryParts('box.json', FROM_FRONT, BOX_MIDDLE);
    const [x, y] = viewport.toScreen([1, 1, 1]);
    const picked = picking.pick([x + PIXELS_AWAY, y]);
    expect(picked.tag).toEqual({ objectId: BOX_OBJECT, kind: 'point', id: CORNER_POINT });
  });

  it('finds a line, with t on the line', () => {
    const { picking, viewport } = queryParts('box.json', FROM_FRONT, BOX_MIDDLE);
    const [x, y] = viewport.toScreen([0.25, 0, 1]);
    const picked = picking.edgeNear([x, y + PIXELS_AWAY]);
    expect(picked.tag).toEqual({ objectId: BOX_OBJECT, kind: 'edge', id: FRONT_BOTTOM_LINE });
    expect(picked.t).toBeCloseTo(0.25, CLOSE);
  });

  it('finds the spot under the pen on a line that runs away from the camera', () => {
    const { picking, viewport } = queryParts('box.json', FROM_NEARBY, BOX_MIDDLE);
    for (const spot of RIGHT_TOP_LINE_SPOTS) {
      const { position } = picking.edgeNear(viewport.toScreen(spot));
      position.forEach((value, axis) => expect(value).toBeCloseTo(spot[axis], CLOSE));
    }
  });

  it('finds a curved line anywhere along it, and nothing just out of reach', () => {
    const { doc, meshCache, picking, viewport } = queryParts('disc.json', DISC_CAMERA, [0, 0, 0]);
    const [object] = doc.scene.objects();
    const space = doc.scene.space(object.id);
    for (const [edgeId, samples] of meshCache.shapeLines(doc.scene.shape(object.shape))) {
      for (const sample of samples) {
        const spot = viewport.toScreen(space.toWorld(sample));
        expect(picking.edgeNear(spot, { radius: PIXELS_AWAY })?.tag.kind, `line ${edgeId}`).toBe('edge');
      }
    }
    expect(picking.edgeNear([0, 0], { radius: PIXELS_AWAY })).toBeNull();
  });

  it('picks the face nearest the camera when two faces lie under the pen', () => {
    const front = queryParts('box.json', FROM_FRONT, BOX_MIDDLE).picking.faceAt(SCREEN_MIDDLE);
    const behind = queryParts('box.json', FROM_BEHIND, BOX_MIDDLE).picking.faceAt(SCREEN_MIDDLE);
    expect(front.tag.kind).toBe('face');
    expect(front.position[2]).toBeCloseTo(1, CLOSE);
    expect(behind.position[2]).toBeCloseTo(0, CLOSE);
    expect(front.tag.id).not.toBe(behind.tag.id);
  });

  it('picks faces with no regard to the show faces setting', () => {
    // The pick needs no settings at all: hidden faces still pick, so tools
    // behave the same with show faces on or off.
    const { picking } = queryParts('box.json', FROM_FRONT, BOX_MIDDLE);
    expect(picking.pick(SCREEN_MIDDLE).tag.kind).toBe('face');
  });

  it('finds nothing on empty screen', () => {
    const { picking } = queryParts('box.json', FROM_FRONT, BOX_MIDDLE);
    expect(picking.pick([1, 1])).toBeNull();
  });
});
