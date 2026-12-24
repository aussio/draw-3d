// Helpers for the query/ and tools/ tests: a real viewport from a Three.js
// camera in Node, and the parts that picking and snapping need.
import { PerspectiveCamera, Vector3 } from 'three';
import { createDocument } from '../../src/app/document.js';
import { defaultSettings } from '../../src/core/settings.js';
import { createMeshCache } from '../../src/mesh/meshCache.js';
import { createPicking } from '../../src/query/picking.js';
import { createSnapping } from '../../src/query/snapping.js';
import { createViewport } from '../../src/query/viewport.js';
import { readShapeFile } from '../doc/shapeChecks.js';

// The app's camera lens, and a screen the size of a small window.
const FIELD_OF_VIEW = 40;
const NEAR_PLANE = 0.05;
const FAR_PLANE = 200;
export const SCREEN = Object.freeze({ width: 800, height: 600 });
export const SCREEN_MIDDLE = Object.freeze([SCREEN.width / 2, SCREEN.height / 2]);

// A viewport for a camera at `position` that looks at `target`.
export function viewportLookingAt(position, target) {
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, SCREEN.width / SCREEN.height, NEAR_PLANE, FAR_PLANE);
  camera.position.fromArray(position);
  camera.lookAt(new Vector3(...target));
  camera.updateMatrixWorld();
  const viewport = createViewport();
  viewport.setCamera(camera, SCREEN);
  return viewport;
}

// A document from a test shape file, with picking and snapping on it.
export function queryParts(fileName, cameraPosition, cameraTarget) {
  return queryPartsForModel(fileName ? readShapeFile(fileName).model : null, cameraPosition, cameraTarget);
}

// The same for a model in memory, or an empty scene for null.
export function queryPartsForModel(model, cameraPosition, cameraTarget) {
  const doc = createDocument(model ? { model } : {});
  const meshCache = createMeshCache({ shapeVersion: doc.shapeVersion });
  const viewport = viewportLookingAt(cameraPosition, cameraTarget);
  const picking = createPicking({ document: doc, meshCache, viewport });
  const snapping = createSnapping({ picking, viewport });
  return { doc, meshCache, viewport, picking, snapping };
}

// The default settings with some changed, frozen as the session gives them.
export function settingsWith(changes = {}) {
  return Object.freeze({ ...defaultSettings(), ...changes });
}

export function distance(first, second) {
  return Math.hypot(...first.map((value, axis) => value - second[axis]));
}
