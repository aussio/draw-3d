// Picking: which point, line or face of the scene sits under a screen
// position. It reads the scene data and the mesh cache, never the meshes on
// screen, so faces hidden by "Show faces" still pick. Every hit holds a
// `{ objectId, kind, id }` tag, the same tag the selection holds.
import { Ray, Vector3 } from 'three';
import { curves } from '../core/curves.js';
import { closestOnSegment } from '../core/planar.js';
import { screenDistance } from './viewport.js';

// Screen pixels: how close the pen must be for `pick` to take a point or a
// line. The old app used the same values for Select and Erase.
const POINT_PICK_RADIUS = 10;
const LINE_PICK_RADIUS = 8;

const TRIANGLE_CORNERS = 3;

// needs:
//   document   from app/document.js, read through `document.scene`
//   meshCache  from mesh/meshCache.js
//   viewport   from query/viewport.js
export function createPicking({ document, meshCache, viewport }) {
  // Each object that places a shape, with its shape and its space.
  function placedShapes() {
    const scene = document.scene;
    return scene
      .objects()
      .filter((object) => object.shape !== null)
      .map((object) => ({ objectId: object.id, shape: scene.shape(object.shape), space: scene.space(object.id) }));
  }

  // Every point of every object, in world space.
  function worldPoints() {
    return placedShapes().flatMap(({ objectId, shape, space }) =>
      shape.points().map((point) => ({ tag: pointTag(objectId, point.id), position: space.toWorld(shape.pointPosition(point.id)) })),
    );
  }

  // The point closest to `screen` on screen, within `radius` pixels, as
  // { tag, position, distance }, or null. `exclude` lists point tags to skip.
  function pointNear(screen, { radius = POINT_PICK_RADIUS, exclude = [] } = {}) {
    let best = null;
    for (const point of worldPoints()) {
      if (exclude.some((tag) => isSamePoint(tag, point.tag))) continue;
      const onScreen = viewport.toScreen(point.position);
      if (!onScreen) continue;
      const distance = screenDistance(onScreen, screen);
      if (distance < radius && (!best || distance < best.distance)) best = { ...point, distance };
    }
    return best;
  }

  // The line closest to `screen` on screen, within `radius` pixels, as
  // { tag, t, position, distance }, or null. `t` and `position` are on the
  // drawn curve, not on the straight line between its points.
  function edgeNear(screen, { radius = LINE_PICK_RADIUS } = {}) {
    let best = null;
    for (const placed of placedShapes()) {
      const hulls = meshCache.shapeLineHulls(placed.shape);
      const toScreen = (position) => viewport.toScreen(placed.space.toWorld(position));
      for (const [edgeId, samples] of meshCache.shapeLines(placed.shape)) {
        const reach = best?.distance ?? radius;
        if (isOutOfReach(screen, hulls.get(edgeId).map(toScreen), reach)) continue;
        const hit = closestPieceOnScreen(samples.map(placed.space.toWorld), screen, reach);
        if (hit) best = { placed, edgeId, ...hit };
      }
    }
    return best && onCurve(best.placed, best.edgeId, best.position, best.distance);
  }

  // The spot on the sampled line, given in world points, that is closest to
  // `screen` on screen and less than `limit` pixels from it, or null.
  function closestPieceOnScreen(worldSamples, screen, limit) {
    const onScreen = worldSamples.map(viewport.toScreen);
    let best = null;
    for (let index = 1; index < worldSamples.length; index++) {
      const start = onScreen[index - 1];
      const end = onScreen[index];
      const reach = best?.distance ?? limit;
      if (!start || !end || isOutOfReach(screen, [start, end], reach)) continue;
      const hit = closestOnSegment(screen, start, end);
      if (hit.distance >= reach) continue;
      best = { distance: hit.distance, position: viewport.mixOnScreen(worldSamples[index - 1], worldSamples[index], hit.t) };
    }
    return best;
  }

  // Moves a hit near a line onto the line's exact curve.
  function onCurve({ objectId, shape, space }, edgeId, worldPosition, distance) {
    const edge = shape.edge(edgeId);
    const a = shape.pointPosition(edge.a);
    const b = shape.pointPosition(edge.b);
    const curve = curves[edge.curve.type];
    const t = curve.closestT(edge.curve, a, b, space.toObject(worldPosition));
    return { tag: { objectId, kind: 'edge', id: edgeId }, t, position: space.toWorld(curve.pointAt(edge.curve, a, b, t)), distance };
  }

  // The spot on a line's drawn curve closest to a world position, as
  // { tag, t, position }. `tag` names the line.
  function closestOnEdge(tag, worldPosition) {
    const scene = document.scene;
    const placed = { objectId: tag.objectId, shape: scene.shapeOfObject(tag.objectId), space: scene.space(tag.objectId) };
    const { distance, ...spot } = onCurve(placed, tag.id, worldPosition, 0);
    return spot;
  }

  // The face nearest the camera under `screen`, as { tag, position, depth },
  // or null. `depth` is the world distance along the pen's ray.
  function faceAt(screen) {
    const { origin, direction } = viewport.rayAt(screen);
    let best = null;
    for (const placed of placedShapes()) {
      const hit = nearestFaceHit(placed, origin, direction);
      if (hit && (!best || hit.depth < best.depth)) best = hit;
    }
    return best;
  }

  // The ray goes into object space, so the triangles stay as the mesh cache
  // holds them.
  function nearestFaceHit({ objectId, shape, space }, origin, direction) {
    const ray = new Ray(new Vector3(...space.toObject(origin)), new Vector3(...space.directionToObject(direction)).normalize());
    const worldOrigin = new Vector3(...origin);
    const boxes = meshCache.shapeFaceBoxes(shape);
    let best = null;
    for (const [faceId, mesh] of meshCache.shapeMeshes(shape)) {
      if (!ray.intersectsBox(boxes.get(faceId))) continue;
      for (const objectHit of triangleHits(ray, mesh)) {
        const position = space.toWorld(objectHit.toArray());
        const depth = worldOrigin.distanceTo(new Vector3(...position));
        if (!best || depth < best.depth) best = { tag: { objectId, kind: 'face', id: faceId }, position, depth };
      }
    }
    return best;
  }

  // The first point, line or face under `screen`, in that order, or null.
  function pick(screen) {
    return pointNear(screen) ?? edgeNear(screen) ?? faceAt(screen);
  }

  return { worldPoints, pointNear, edgeNear, closestOnEdge, faceAt, pick };
}

function pointTag(objectId, id) {
  return { objectId, kind: 'point', id };
}

function isSamePoint(first, second) {
  return first.objectId === second.objectId && first.id === second.id;
}

// Whether all the points are at least `reach` pixels past the same side of
// `screen`, so no spot between them is closer. It is a quick test that most
// lines of a big scene stop at. A point that is null, because it is not in
// front of the camera, leaves the answer open, so it counts as in reach.
function isOutOfReach([x, y], points, reach) {
  if (points.includes(null)) return false;
  return (
    points.every((point) => point[0] - x >= reach) ||
    points.every((point) => x - point[0] >= reach) ||
    points.every((point) => point[1] - y >= reach) ||
    points.every((point) => y - point[1] >= reach)
  );
}

// Every spot where the ray meets one of the mesh's triangles, from either side.
function triangleHits(ray, { positions, indices }) {
  const corner = (index) => new Vector3(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
  const hits = [];
  for (let index = 0; index < indices.length; index += TRIANGLE_CORNERS) {
    const hit = ray.intersectTriangle(corner(indices[index]), corner(indices[index + 1]), corner(indices[index + 2]), false, new Vector3());
    if (hit) hits.push(hit);
  }
  return hits;
}
