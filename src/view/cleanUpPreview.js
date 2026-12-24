// The clean up preview: what Clean up would change in the open object, in
// blue-green. The points that would join or go and the lines that would go
// or change draw over everything, so a corner behind a face still shows.
// The faces that would go or change get a see-through fill.
import { BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Matrix4, Mesh, MeshBasicMaterial, Quaternion, SphereGeometry, Vector3 } from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { sampleLines } from '../mesh/meshing.js';

// Lines in screen pixels, a little wider than the shape's lines, so the
// highlight covers them.
const LINE_WIDTH = 5;
// Points are balls of this radius in meters, a little larger than a point
// far from the pen, with this many sides around and from top to bottom.
const POINT_RADIUS = 0.022;
const POINT_WIDTH_SEGMENTS = 16;
const POINT_HEIGHT_SEGMENTS = 12;
// How see-through the face fill is, and how far it draws in front of the
// face it covers.
const FACE_OPACITY = 0.45;
const FACE_POLYGON_OFFSET = -2;
// The preview draws after the scene, so the lines and points on top of
// everything are not covered by faces drawn later.
const RENDER_ORDER = 10;

// needs:
//   stage      from view/stage.js
//   palette    from view/palette.js
//   document   from app/document.js, for the shape and its place
//   meshCache  from mesh/meshCache.js, for the face triangles
export function createCleanUpPreview({ stage, palette, document, meshCache }) {
  const color = new Color(palette.cleanUpPreview);
  const lineMaterial = new LineMaterial({ color, linewidth: LINE_WIDTH, depthTest: false, transparent: true });
  const pointGeometry = new SphereGeometry(POINT_RADIUS, POINT_WIDTH_SEGMENTS, POINT_HEIGHT_SEGMENTS);
  const pointMaterial = new MeshBasicMaterial({ color, depthTest: false, transparent: true });
  const faceMaterial = new MeshBasicMaterial({
    color: new Color(palette.cleanUpPreviewFace),
    transparent: true,
    opacity: FACE_OPACITY,
    side: DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: FACE_POLYGON_OFFSET,
    polygonOffsetUnits: FACE_POLYGON_OFFSET,
  });
  const root = new Group();
  stage.scene.add(root);
  // The preview on screen, so the same preview each frame builds nothing.
  let shown = null;

  // Shows a preview from app/objectActions.js `cleanUpPreview()`, or
  // nothing for null. Each frame may call it; it builds only when the
  // preview changes.
  function show(preview) {
    if (preview === shown) return;
    shown = preview;
    clear();
    if (preview) root.add(previewGroup(preview));
  }

  function previewGroup({ objectId, points, lines, faces }) {
    const object = document.scene.object(objectId);
    const shape = document.scene.shape(object.shape);
    const group = new Group();
    const { translation, rotation, scale } = object.transform;
    group.applyMatrix4(new Matrix4().compose(new Vector3(...translation), new Quaternion(...rotation), new Vector3(...scale)));
    const meshes = meshCache.shapeMeshes(shape);
    for (const faceId of faces) if (meshes.has(faceId)) group.add(faceObject(meshes.get(faceId)));
    const samples = sampleLines(shape);
    for (const edgeId of lines) group.add(lineObject(samples.get(edgeId)));
    for (const pointId of points) group.add(pointBall(shape.pointPosition(pointId)));
    return group;
  }

  function lineObject(samples) {
    const geometry = new LineGeometry();
    geometry.setPositions(samples.flat());
    const line = new Line2(geometry, lineMaterial);
    line.renderOrder = RENDER_ORDER;
    return line;
  }

  function faceObject({ positions, indices }) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    geometry.setIndex(indices);
    return new Mesh(geometry, faceMaterial);
  }

  function pointBall(position) {
    const ball = new Mesh(pointGeometry, pointMaterial);
    ball.position.fromArray(position);
    ball.renderOrder = RENDER_ORDER;
    return ball;
  }

  function clear() {
    for (const group of [...root.children]) {
      root.remove(group);
      group.traverse((item) => {
        if (item.geometry && item.geometry !== pointGeometry) item.geometry.dispose();
      });
    }
  }

  // Each frame: the line width follows the window size.
  function frame() {
    const { width, height } = stage.size;
    lineMaterial.resolution.set(width, height);
  }

  return { show, frame };
}
