import { Mesh, Scene } from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/app/session.js';
import { createMeshCache } from '../../src/mesh/meshCache.js';
import { movePoints } from '../../src/modeling/edits.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { createSceneView } from '../../src/view/sceneView.js';
import { memoryStorage } from '../app/fakes.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { queryParts, queryPartsForModel } from '../query/viewHelpers.js';

const CAMERA = [3, 4, 5];
const TARGET = [0.5, 0.5, 0.5];
// The box's object, and how many lines and faces the box has.
const BOX = 'o2';
const BOX_LINES = 12;
const BOX_FACES = 6;
// Any two colors that differ.
const PALETTE = { line: '#000000', selected: '#ff0000' };

function viewSetup() {
  const { doc, viewport } = queryParts('box.json', CAMERA, TARGET);
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document: doc });
  session.setSetting('showPoints', false);
  const scene = new Scene();
  const meshCache = createMeshCache({ shapeVersion: doc.shapeVersion });
  const sceneView = createSceneView({ stage: { scene }, palette: PALETTE, document: doc, session, meshCache, viewport });
  const drawn = () => {
    sceneView.rebuild();
    const lines = [];
    const faces = [];
    // Line2 is a Mesh too.
    scene.traverse((item) => (item instanceof Line2 ? lines : item instanceof Mesh ? faces : []).push(item));
    return { lineColors: lines.map((line) => `#${line.material.color.getHexString()}`), faceCount: faces.length };
  };
  return { doc, session, drawn };
}

describe('Show lines', () => {
  it('draws every line while it is on', () => {
    const { drawn } = viewSetup();
    expect(drawn()).toEqual({ lineColors: Array(BOX_LINES).fill(PALETTE.line), faceCount: BOX_FACES });
  });

  it('hides the lines and keeps the faces while it is off', () => {
    const { session, drawn } = viewSetup();
    session.setSetting('showLines', false);
    expect(drawn()).toEqual({ lineColors: [], faceCount: BOX_FACES });
  });

  it('still draws a selected line in the selection color while it is off', () => {
    const { doc, session, drawn } = viewSetup();
    session.setSetting('showLines', false);
    session.setSelection([{ objectId: BOX, kind: 'edge', id: doc.scene.shapeOfObject(BOX).edges()[0].id }]);
    expect(drawn()).toEqual({ lineColors: [PALETTE.selected], faceCount: BOX_FACES });
  });
});

// A second box next to the first one.
const OTHER_BOX = 'o4';
const OTHER_PLACE = [3, 0, 0];
const MOVED_CORNER = [2, 2, 2];
const FULL_PALETTE = { ...PALETTE, face: '#111111', selectedFace: '#222222', fadedLine: '#333333', fadedFace: '#444444', openBox: '#555555' };

function twoBoxes() {
  const { model } = readShapeFile('box.json');
  const [shape] = model.shapes;
  const otherObject = { id: OTHER_BOX, shape: 's3', transform: { translation: OTHER_PLACE } };
  const { doc, viewport } = queryPartsForModel({ shapes: [shape, { ...shape, id: 's3' }], objects: [...model.objects, otherObject] }, CAMERA, TARGET);
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document: doc });
  const newView = () => {
    const scene = new Scene();
    const meshCache = createMeshCache({ shapeVersion: doc.shapeVersion });
    const { rebuild } = createSceneView({ stage: { scene }, palette: FULL_PALETTE, document: doc, session, meshCache, viewport });
    rebuild();
    return { rebuild, items: () => scene.children[0].children };
  };
  const cornerOf = (objectId) => doc.scene.shapeOfObject(objectId).points()[0].id;
  const moveCorner = (objectId) =>
    doc.update((scene) => movePoints(scene, { objectId, moves: [{ pointId: cornerOf(objectId), position: MOVED_CORNER }] }));
  return { doc, session, newView, cornerOf, moveCorner };
}

// What the drawn items look like: the kind, place, color and positions of each.
// The order does not matter.
function looks(items) {
  const found = [];
  for (const item of items) {
    item.updateMatrixWorld();
    item.traverse((part) => {
      if (!part.geometry) return;
      const positions = part.geometry.attributes.instanceStart ?? part.geometry.attributes.position;
      found.push(JSON.stringify([part.type, part.matrixWorld.elements, part.material.color.getHexString(), [...(positions.data?.array ?? positions.array)]]));
    });
  }
  return found.sort();
}

describe('rebuild', () => {
  it('builds only the object that a drag moves, and keeps the others', () => {
    const { doc, newView, moveCorner } = twoBoxes();
    const view = newView();
    const [boxBefore, otherBefore] = view.items();
    doc.begin('Move');
    moveCorner(OTHER_BOX);
    view.rebuild();
    expect(view.items()).toHaveLength(2);
    expect(view.items()).toContain(boxBefore);
    expect(view.items()).not.toContain(otherBefore);
  });

  it('frees the lines and faces of the object that it builds again', () => {
    const { doc, newView, moveCorner } = twoBoxes();
    const view = newView();
    const freed = view.items().map((group) => {
      const counts = { freed: 0 };
      group.traverse((item) => item.geometry?.addEventListener('dispose', () => (counts.freed += 1)));
      return counts;
    });
    doc.begin('Move');
    moveCorner(OTHER_BOX);
    view.rebuild();
    expect(freed.map((counts) => counts.freed)).toEqual([0, BOX_LINES + BOX_FACES]);
  });

  it('looks the same as a new view after each change', () => {
    const { doc, session, newView, cornerOf, moveCorner } = twoBoxes();
    const view = newView();
    const steps = [
      () => session.setSetting('showPoints', !session.settings.showPoints),
      () => session.setSetting('showFaces', false),
      () => session.setSetting('showFaces', true),
      () => session.setOpenObject(OTHER_BOX),
      () => session.setSelection([{ objectId: OTHER_BOX, kind: 'point', id: cornerOf(OTHER_BOX) }]),
      () => session.setSetting('showLines', false),
      () => session.setSetting('showLines', true),
      () => doc.edit('Move', (scene) => movePoints(scene, { objectId: OTHER_BOX, moves: [{ pointId: cornerOf(OTHER_BOX), position: MOVED_CORNER }] })),
      () => doc.edit('Place', (scene) => scene.updateObject(BOX, { transform: { translation: MOVED_CORNER } })),
      () => doc.undo(),
      () => doc.undo(),
      () => doc.redo(),
      () => session.setOpenObject(BOX),
      () => session.setOpenObject(null),
      () => doc.edit('Remove', (scene) => scene.removeObject(OTHER_BOX)),
      () => doc.undo(),
    ];
    for (const step of steps) {
      step();
      view.rebuild();
      expect(looks(view.items()), step.toString()).toEqual(looks(newView().items()));
    }
  });
});
