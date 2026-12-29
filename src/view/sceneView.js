// The scene view: turns the scene into Three.js objects. Lines come from the
// same samples the faces use, faces from the mesh cache, and points are small
// balls that grow near the pen. The selection draws in its own color. The
// open object sits inside a dotted box, and the other objects fade.
import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  EdgesGeometry,
  Group,
  LineDashedMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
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

// The dotted box around the open object stands this far out from it, in
// meters, with dashes and gaps of these lengths.
const OPEN_BOX_MARGIN = 0.08;
const OPEN_BOX_DASH = 0.06;
const OPEN_BOX_GAP = 0.04;

// needs:
//   stage      from view/stage.js
//   palette    from view/palette.js
//   document   from app/document.js
//   session    from app/session.js, for show faces, show lines, show
//              points, the selection, the open object and the save frame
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
  // While an object is open, the other objects draw in these.
  const fadedLineMaterial = new LineMaterial({ color: new Color(palette.fadedLine), linewidth: LINE_WIDTH });
  const fadedFaceMaterial = createFaceMaterial(palette.fadedFace);
  const fadedPointMaterial = new MeshStandardMaterial({ color: new Color(palette.fadedLine) });
  const openBoxMaterial = new LineDashedMaterial({ color: new Color(palette.openBox), dashSize: OPEN_BOX_DASH, gapSize: OPEN_BOX_GAP });
  const root = new Group();
  stage.scene.add(root);
  // What is drawn for each object, by object id: { key, items, pointBalls }.
  // `items` are its Three.js objects in the root. Each entry of `pointBalls`
  // is a point ball with its world position and its current size.
  const drawnObjects = new Map();

  // Brings the screen up to date after each document change and after show
  // faces, show lines, show points, the selection, the open object or the
  // save frame changes. It builds only the objects that look different now,
  // so a drag costs what the moved object costs, not the whole scene.
  function rebuild() {
    const scene = document.scene;
    meshCache.dropMissing(scene.shapes().map((shape) => shape.id));
    const shown = scene.objects().filter((object) => object.shape !== null && isShown(object.id));
    const shownIds = new Set(shown.map((object) => object.id));
    for (const objectId of [...drawnObjects.keys()]) if (!shownIds.has(objectId)) removeDrawn(objectId);
    for (const object of shown) {
      const key = lookKey(object);
      if (drawnObjects.get(object.id)?.key === key) continue;
      removeDrawn(object.id);
      const drawn = { key, ...drawObject(object, scene.shape(object.shape)) };
      drawnObjects.set(object.id, drawn);
      root.add(...drawn.items);
    }
  }

  // Everything that decides how an object looks. Anything new that
  // `drawObject` reads must go in here too, or the object keeps its old look.
  function lookKey({ id, shape, transform }) {
    const { showLines, showFaces, showPoints } = session.settings;
    const selected = Object.values(selectedIds(id)).map((ids) => [...ids]);
    return JSON.stringify([shape, document.shapeVersion(shape), transform, showLines, showFaces, showPoints, selected, isFaded(id), id === shownOpenObject()]);
  }

  function drawObject(object, shape) {
    const { group, pointBalls } = objectGroup(object, shape);
    const box = object.id === shownOpenObject() ? openBox(group, shape) : null;
    return { items: box ? [group, box] : [group], pointBalls };
  }

  // The open object, or null. The save frame hides it, so the view looks
  // like the tile's picture.
  function shownOpenObject() {
    return session.saveFrame ? null : session.openObjectId;
  }

  // While an object is open, every other object fades.
  function isFaded(objectId) {
    const openId = shownOpenObject();
    return openId !== null && objectId !== openId;
  }

  // The dotted box around the open object's lines and points, in world
  // space, or null when it has none.
  function openBox(group, shape) {
    const bounds = new Box3();
    const add = (position) => bounds.expandByPoint(new Vector3(...position).applyMatrix4(group.matrixWorld));
    for (const samples of meshCache.shapeLines(shape).values()) samples.forEach(add);
    for (const point of shape.points()) add(shape.pointPosition(point.id));
    if (bounds.isEmpty()) return null;
    bounds.expandByScalar(OPEN_BOX_MARGIN);
    const size = bounds.getSize(new Vector3());
    const box = new LineSegments(new EdgesGeometry(new BoxGeometry(size.x, size.y, size.z)), openBoxMaterial);
    bounds.getCenter(box.position);
    box.computeLineDistances();
    return box;
  }

  // While the library save frame is up, only the objects the tile will hold
  // show, so the view looks like the picture. The document stays whole.
  function isShown(objectId) {
    const frame = session.saveFrame;
    return frame === null || frame.objectIds.includes(objectId);
  }

  function removeDrawn(objectId) {
    for (const drawn of drawnObjects.get(objectId)?.items ?? []) {
      root.remove(drawn);
      drawn.traverse((item) => {
        if (item.geometry && item.geometry !== pointGeometry) item.geometry.dispose();
      });
    }
    drawnObjects.delete(objectId);
  }

  // One group per object, placed by its transform, holding its shape in
  // shape space, with its point balls.
  function objectGroup(object, shape) {
    const group = new Group();
    const { translation, rotation, scale } = object.transform;
    group.applyMatrix4(new Matrix4().compose(new Vector3(...translation), new Quaternion(...rotation), new Vector3(...scale)));
    group.updateMatrixWorld();
    const selected = selectedIds(object.id);
    const faded = isFaded(object.id);
    for (const [edgeId, samples] of meshCache.shapeLines(shape)) {
      const isSelected = selected.edge.has(edgeId);
      if (session.settings.showLines || isSelected) group.add(lineObject(samples, isSelected, faded));
    }
    if (session.settings.showFaces) {
      for (const [faceId, mesh] of meshCache.shapeMeshes(shape)) group.add(faceObject(mesh, selected.face.has(faceId), faded));
    }
    const pointBalls = [];
    for (const point of shape.points()) {
      const isSelected = selected.point.has(point.id);
      if (session.settings.showPoints || isSelected) pointBalls.push(pointBall(group, shape.pointPosition(point.id), isSelected, faded));
    }
    for (const { ball } of pointBalls) group.add(ball);
    return { group, pointBalls };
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

  // A selected item draws in the selected color, even when it fades.
  function lineObject(samples, selected, faded) {
    const geometry = new LineGeometry();
    geometry.setPositions(samples.flat());
    return new Line2(geometry, selected ? selectedLineMaterial : faded ? fadedLineMaterial : lineMaterial);
  }

  function faceObject({ positions, indices }, selected, faded) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return new Mesh(geometry, selected ? selectedFaceMaterial : faded ? fadedFaceMaterial : faceMaterial);
  }

  function pointBall(group, position, selected, faded) {
    const ball = new Mesh(pointGeometry, selected ? selectedPointMaterial : faded ? fadedPointMaterial : pointMaterial);
    ball.position.fromArray(position);
    return { ball, world: ball.position.clone().applyMatrix4(group.matrixWorld).toArray(), size: null };
  }

  // Each frame: line widths follow the window size, and points near the pen
  // grow. `hoverScreen` is where the pen is, or null.
  function frame(hoverScreen) {
    const { width, height } = stage.size;
    lineMaterial.resolution.set(width, height);
    selectedLineMaterial.resolution.set(width, height);
    fadedLineMaterial.resolution.set(width, height);
    for (const entry of [...drawnObjects.values()].flatMap((drawn) => drawn.pointBalls)) {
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
