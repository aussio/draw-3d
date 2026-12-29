// Show openings: the lines with only 1 face in purple and the lines with 3
// or more faces in green, on every object. They draw over everything, so an
// opening behind a wall still shows. The warning after an edit that broke a
// shape uses the same look, and adds the places where walls cross, in purple.
import { Color, Group, Matrix4, Quaternion, Vector3 } from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { sampleLines } from '../mesh/meshing.js';

// Lines in screen pixels, wider than the shape's lines, so the color covers
// them.
const LINE_WIDTH = 5;
// These lines draw after the scene, so faces drawn later do not cover them,
// and before the Clean up preview, so the preview stays on top.
const RENDER_ORDER = 9;

// needs:
//   stage     from view/stage.js
//   palette   from view/palette.js
//   document  from app/document.js, for each object's shape and place
export function createOpeningsView({ stage, palette, document }) {
  const openingMaterial = lineMaterial(palette.opening);
  const extraFacesMaterial = lineMaterial(palette.extraFaces);
  const root = new Group();
  stage.scene.add(root);
  // What is on screen, so the same result twice builds nothing.
  let shown = null;

  function lineMaterial(color) {
    return new LineMaterial({ color: new Color(color), linewidth: LINE_WIDTH, depthTest: false, transparent: true });
  }

  // Shows what modeling/openings.js `findOpenings(scene)` found, or what
  // app/breakWarning.js did, or nothing for null. It builds only when it gets a
  // new result.
  function show(found) {
    if (found === shown) return;
    shown = found;
    clear();
    if (found) for (const objectFound of found.objects) root.add(objectGroup(objectFound));
  }

  function objectGroup({ objectId, openingLines = [], extraFaceLines = [], crossings = [] }) {
    const object = document.scene.object(objectId);
    const shape = document.scene.shape(object.shape);
    const group = new Group();
    const { translation, rotation, scale } = object.transform;
    group.applyMatrix4(new Matrix4().compose(new Vector3(...translation), new Quaternion(...rotation), new Vector3(...scale)));
    const samples = sampleLines(shape);
    for (const edgeId of openingLines) group.add(lineObject(Line2, new LineGeometry(), samples.get(edgeId), openingMaterial));
    for (const edgeId of extraFaceLines) group.add(lineObject(Line2, new LineGeometry(), samples.get(edgeId), extraFacesMaterial));
    if (crossings.length) group.add(lineObject(LineSegments2, new LineSegmentsGeometry(), crossings.flat(), openingMaterial));
    return group;
  }

  function lineObject(Kind, geometry, positions, material) {
    geometry.setPositions(positions.flat());
    const line = new Kind(geometry, material);
    line.renderOrder = RENDER_ORDER;
    return line;
  }

  function clear() {
    for (const group of [...root.children]) {
      root.remove(group);
      group.traverse((item) => item.geometry?.dispose());
    }
  }

  // Each frame: the line width follows the window size. `opacity` is from 0 for
  // hidden to 1.
  function frame(opacity = 1) {
    const { width, height } = stage.size;
    root.visible = opacity > 0;
    for (const material of [openingMaterial, extraFacesMaterial]) {
      material.resolution.set(width, height);
      material.opacity = opacity;
    }
  }

  return { show, frame };
}
