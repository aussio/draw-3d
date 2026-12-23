// The scene view: turns the scene into Three.js objects. Lines come from the
// same samples the faces use, faces from the mesh cache, and points are small
// balls that grow near the pen. The selection draws in its own color.
import { BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Matrix4, Mesh, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3 } from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { sampleLines } from '../mesh/meshing.js';
import { screenDistance } from '../query/viewport.js';

// Line width in screen pixels. Selected lines are a little wider, as in the
// old app.
const LINE_WIDTH = 3;
const SELECTED_LINE_WIDTH = 4;
const FACE_ROUGHNESS = 0.85;
// Faces sit a little behind their lines, so the lines stay sharp.
const FACE_POLYGON_OFFSET = 1;

// Points are balls of this radius in meters, with this many sides around
// and from top to bottom.
const POINT_RADIUS = 0.045;
const POINT_WIDTH_SEGMENTS = 16;
const POINT_HEIGHT_SEGMENTS = 12;
// A point is at full size when the pen is on it and shrinks to
// POINT_FAR_SCALE at POINT_NEAR_PIXELS away. Each frame it moves this part
// of the way to its new size, so it grows smoothly.
const POINT_NEAR_PIXELS = 120;
const POINT_FAR_SCALE = 0.4;
const POINT_EASING = 0.25;

// needs:
//   stage      from view/stage.js
//   palette    from view/palette.js
//   document   from app/document.js
//   session    from app/session.js, for show faces, the selection and the
//              save frame
//   meshCache  from mesh/meshCache.js
//   viewport   from query/viewport.js
export function createSceneView({ stage, palette, document, session, meshCache, viewport }) {
  const lineMaterial = new LineMaterial({ color: new Color(palette.line), linewidth: LINE_WIDTH });
  const selectedLineMaterial = new LineMaterial({ color: new Color(palette.selected), linewidth: SELECTED_LINE_WIDTH });
  const faceMaterial = createFaceMaterial(palette.face);
  const selectedFaceMaterial = createFaceMaterial(palette.selectedFace);
  const pointGeometry = new SphereGeometry(POINT_RADIUS, POINT_WIDTH_SEGMENTS, POINT_HEIGHT_SEGMENTS);
  const pointMaterial = new MeshStandardMaterial({ color: new Color(palette.line) });
  const selectedPointMaterial = new MeshStandardMaterial({ color: new Color(palette.selected) });
  const root = new Group();
  stage.scene.add(root);
  // Each point ball with its world position and its current size.
  let pointBalls = [];

  // Builds every object again. It runs after each document change and
  // after show faces, the selection or the save frame changes.
  function rebuild() {
    clear();
    const scene = document.scene;
    meshCache.dropMissing(scene.shapes().map((shape) => shape.id));
    for (const object of scene.objects()) {
      if (object.shape !== null && isShown(object.id)) root.add(objectGroup(object, scene.shape(object.shape)));
    }
  }

  // While the library save frame is up, only the objects the tile will hold
  // show, so the view looks like the picture. The document stays whole.
  function isShown(objectId) {
    const frame = session.saveFrame;
    return frame === null || frame.objectIds.includes(objectId);
  }

  function clear() {
    for (const group of [...root.children]) {
      root.remove(group);
      group.traverse((item) => {
        if (item.geometry && item.geometry !== pointGeometry) item.geometry.dispose();
      });
    }
    pointBalls = [];
  }

  // One group per object, placed by its transform, holding its shape in
  // shape space.
  function objectGroup(object, shape) {
    const group = new Group();
    const { translation, rotation, scale } = object.transform;
    group.applyMatrix4(new Matrix4().compose(new Vector3(...translation), new Quaternion(...rotation), new Vector3(...scale)));
    group.updateMatrixWorld();
    const selected = selectedIds(object.id);
    for (const [edgeId, samples] of sampleLines(shape)) group.add(lineObject(samples, selected.edge.has(edgeId)));
    if (session.settings.showFaces) {
      for (const [faceId, mesh] of meshCache.shapeMeshes(shape)) group.add(faceObject(mesh, selected.face.has(faceId)));
    }
    for (const point of shape.points()) group.add(pointBall(group, shape.pointPosition(point.id), selected.point.has(point.id)));
    return group;
  }

  // The ids of one object's selected points, lines and faces, by tag kind.
  // While the save frame is up, nothing shows as selected, so the view
  // looks like the tile's picture.
  function selectedIds(objectId) {
    const ids = { point: new Set(), edge: new Set(), face: new Set() };
    if (session.saveFrame) return ids;
    for (const tag of session.selection) if (tag.objectId === objectId) ids[tag.kind].add(tag.id);
    return ids;
  }

  function lineObject(samples, selected) {
    const geometry = new LineGeometry();
    geometry.setPositions(samples.flat());
    return new Line2(geometry, selected ? selectedLineMaterial : lineMaterial);
  }

  function faceObject({ positions, indices }, selected) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return new Mesh(geometry, selected ? selectedFaceMaterial : faceMaterial);
  }

  function pointBall(group, position, selected) {
    const ball = new Mesh(pointGeometry, selected ? selectedPointMaterial : pointMaterial);
    ball.position.fromArray(position);
    pointBalls.push({ ball, world: ball.position.clone().applyMatrix4(group.matrixWorld).toArray(), size: null });
    return ball;
  }

  // Each frame: line widths follow the window size, and points near the pen
  // grow. `hoverScreen` is where the pen is, or null.
  function frame(hoverScreen) {
    const { width, height } = stage.size;
    lineMaterial.resolution.set(width, height);
    selectedLineMaterial.resolution.set(width, height);
    for (const entry of pointBalls) {
      const target = pointSize(entry.world, hoverScreen);
      entry.size = entry.size === null ? target : entry.size + (target - entry.size) * POINT_EASING;
      entry.ball.scale.setScalar(entry.size);
    }
  }

  function pointSize(world, hoverScreen) {
    const onScreen = hoverScreen && viewport.toScreen(world);
    if (!onScreen) return POINT_FAR_SCALE;
    const closeness = Math.min(1, Math.max(0, 1 - screenDistance(onScreen, hoverScreen) / POINT_NEAR_PIXELS));
    const eased = closeness * closeness * (3 - 2 * closeness);
    return POINT_FAR_SCALE + (1 - POINT_FAR_SCALE) * eased;
  }

  return { rebuild, frame };
}

function createFaceMaterial(color) {
  return new MeshStandardMaterial({
    color: new Color(color),
    roughness: FACE_ROUGHNESS,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: FACE_POLYGON_OFFSET,
    polygonOffsetUnits: FACE_POLYGON_OFFSET,
  });
}
