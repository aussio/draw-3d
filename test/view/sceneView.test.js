import { Mesh, Scene } from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/app/session.js';
import { createMeshCache } from '../../src/mesh/meshCache.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { createSceneView } from '../../src/view/sceneView.js';
import { memoryStorage } from '../app/fakes.js';
import { queryParts } from '../query/viewHelpers.js';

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
