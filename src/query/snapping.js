// Snapping: turns a screen position into a world position on a guide, then
// pulls it onto a nearby point, line, level or grid spot. The start and the
// end of a line go through the same `snap` call with the same rules. The
// snapping code never knows which tool called it.
import { Plane, Vector3 } from 'three';
import { distance } from '../core/planar.js';
import { NEAR_ZERO, ON_SURFACE_TOLERANCE, PARALLEL_SINE, POINT_JOIN_DISTANCE } from '../core/tolerances.js';
import { screenDistance } from './viewport.js';

// A point pulls from a little farther than the other targets, so joining
// lines is easy. With the default snap distance of 10 pixels this gives the
// old app's 14.
const POINT_REACH_FACTOR = 1.4;
// A target that is not in reach yet shows as a dashed ring while it is
// within this many snap distances.
const NEAR_FACTOR = 3;
// Meters: the farthest an axis guide reaches from its start, so a ray that
// runs almost along the axis cannot send the end far away.
const AXIS_GUIDE_LIMIT = 50;
// Rounds of moving between the axis guide and a line's curve to find where
// they cross. Each round brings the two closer.
const CROSSING_ROUNDS = 8;

// The order of the rules. The first rule in reach wins; a later rule only
// shows as the dashed ring.
const SNAP_KINDS = Object.freeze({ point: 'point', line: 'line', align: 'align', grid: 'grid' });

// needs:
//   picking   from query/picking.js
//   viewport  from query/viewport.js
export function createSnapping({ picking, viewport }) {
  // screen: the pen's [x, y]. options:
  //   settings     the frozen settings: snapToPoints, snapToGrid, gridSize
  //                and snapDistance are read
  //   guide        where the position may go: a plane { origin, normal } or
  //                an axis { origin, direction }, in world space. An axis can
  //                also have the `normal` of a plane it lies on. The pen then
  //                points at that plane, and the spot there drops onto the axis.
  //   noSnap       true while Shift is held: the position stays on the guide
  //   from         the world position the line starts at, or null. Targets
  //                on it are skipped, so a line never ends where it starts.
  //   closingPoint { tag, position } of the line's start, or null. It can
  //                pull like a point even though it is `from`, so a drawn
  //                line can close on its own start. Nothing lines up with it.
  //   exclude      point tags to skip, such as the point being moved
  //   extraPoints  world positions that snap like points, such as cut line ends
  //   lines        also snap onto lines, on their drawn curve
  //   stayOnGuide  the position must stay on the guide, so points off it
  //                cannot pull
  //   preferObjectId  where points of several objects share one spot, the
  //                point of this object wins, such as the open object's
  //   onPlane      a plane { origin, normal, reach } that the guide lies on,
  //                such as the chosen face's. Only points and lines within
  //                `reach` meters of it can pull, so the position stays on it.
  // Returns { position, snap, point, edge, alignedWith, near }, or null when
  // the guide cannot be reached from this screen position:
  //   snap         'point', 'line', 'align', 'grid' or null
  //   point        the tag of the point at the position, or null
  //   edge         { tag, t } of the line the position sits on, or null
  //   alignedWith  for 'align', the point the position lines up with
  //   near         the closest target not yet in reach, as
  //                { position, kind, radius } with the radius in pixels
  function snap(screen, options) {
    const rules = rulesFor(screen, options);
    const grabbed = grabPoint(rules);
    if (grabbed) return grabbed;
    const onGuide = guidePosition(screen, options.guide);
    if (!onGuide) return null;
    const result = snapOnGuide(rules, onGuide);
    return withPointAt(result, options);
  }

  // What every rule reads, worked out once per call.
  function rulesFor(screen, options) {
    const { settings, noSnap = false, from = null, exclude = [], extraPoints = [], lines = false, stayOnGuide = false, preferObjectId = null, onPlane = null, closingPoint = null } = options;
    const reach = settings.snapDistance;
    const candidates = noSnap ? [] : targetPoints(exclude, extraPoints, from);
    const pullers = closingPoint && !noSnap ? [...candidates, closingPoint] : candidates;
    return { screen, options, settings, noSnap, from, exclude, lines, stayOnGuide, preferObjectId, onPlane, reach, candidates, pullers, near: null };
  }

  // Every point that can pull or line up: the scene's points and the extra
  // points, without excluded ones and without the start of the line.
  function targetPoints(exclude, extraPoints, from) {
    const scenePoints = picking.worldPoints().filter((point) => !exclude.some((tag) => tag.objectId === point.tag.objectId && tag.id === point.tag.id));
    const extras = extraPoints.map((position) => ({ tag: null, position }));
    return [...scenePoints, ...extras].filter((point) => !from || distance(point.position, from) >= POINT_JOIN_DISTANCE);
  }

  // Remembers the closest target that is not in reach yet.
  function noteNear(rules, position, pixels, reach, kind) {
    if (pixels < reach || pixels >= reach * NEAR_FACTOR) return;
    const score = pixels / reach;
    if (!rules.near || score < rules.near.score) rules.near = { position, kind, radius: reach, score };
  }

  // --- rule 1: grab a point -----------------------------------------------------

  // A point within reach pulls the position off the guide onto itself. With
  // `onPlane`, only points on that plane can pull.
  function grabPoint(rules) {
    if (rules.noSnap || rules.stayOnGuide || !rules.settings.snapToPoints) return null;
    const reach = rules.reach * POINT_REACH_FACTOR;
    let best = null;
    for (const point of rules.pullers) {
      if (!isOnPlane(point.position, rules.onPlane)) continue;
      const onScreen = viewport.toScreen(point.position);
      if (!onScreen) continue;
      const pixels = screenDistance(onScreen, rules.screen);
      if (pixels < reach && (!best || pixels < best.pixels)) best = { point, pixels };
      else noteNear(rules, point.position, pixels, reach, SNAP_KINDS.point);
    }
    if (!best) return null;
    const point = preferredAt(rules.candidates, best.point, rules.preferObjectId);
    return result({ position: point.position, snap: SNAP_KINDS.point, point: point.tag });
  }

  // --- the guide ------------------------------------------------------------------

  // The spot on the guide under the pen, before any snapping.
  function guidePosition(screen, guide) {
    const { origin, direction } = viewport.rayAt(screen);
    const onPlaneSpot = guide.normal ? onPlane(origin, direction, guide) : null;
    if (!guide.direction) return onPlaneSpot;
    if (guide.normal) return onPlaneSpot && closestOnAxis(onPlaneSpot, guide, AXIS_GUIDE_LIMIT);
    return onAxis(origin, direction, guide);
  }

  function onPlane(origin, direction, { origin: planeOrigin, normal }) {
    const plane = new Plane().setFromNormalAndCoplanarPoint(new Vector3(...normal).normalize(), new Vector3(...planeOrigin));
    const rayDirection = new Vector3(...direction);
    if (Math.abs(plane.normal.dot(rayDirection)) < PARALLEL_SINE) return null;
    const along = -plane.distanceToPoint(new Vector3(...origin)) / plane.normal.dot(rayDirection);
    if (along < 0) return null;
    return new Vector3(...origin).addScaledVector(rayDirection, along).toArray();
  }

  // The spot on the axis closest to the pen's ray.
  function onAxis(origin, direction, guide) {
    const axisDirection = new Vector3(...guide.direction).normalize();
    const along = closestAlongLine(new Vector3(...guide.origin), axisDirection, new Vector3(...origin), new Vector3(...direction));
    if (along === null) return null;
    const limited = Math.min(AXIS_GUIDE_LIMIT, Math.max(-AXIS_GUIDE_LIMIT, along));
    return new Vector3(...guide.origin).addScaledVector(axisDirection, limited).toArray();
  }

  // --- rules 2 to 4: on the guide ---------------------------------------------------

  // The guide position, moved onto a line, a level or the grid when one is
  // in reach. Each later rule only counts when the earlier ones found nothing.
  function snapOnGuide(rules, onGuide) {
    const here = viewport.toScreen(onGuide);
    const guide = rules.options.guide;
    if (rules.noSnap || !here) return result({ position: onGuide, near: null });
    const found = snapToLine(rules, onGuide, here) ?? snapToLevel(rules, guide, here) ?? snapToGrid(rules, guide, onGuide, here);
    return result({ position: onGuide, ...found, near: rules.near });
  }

  // Rule 2: a line under the pen, on its drawn curve. On an axis guide the
  // position must be where the axis crosses the line.
  function snapToLine(rules, onGuide, here) {
    if (!rules.lines) return null;
    const hit = picking.edgeNear(here, { radius: rules.reach * NEAR_FACTOR });
    if (!hit) return null;
    const guide = rules.options.guide;
    const spot = guide.direction ? crossingWithAxis(hit, guide) : hit;
    if (!spot || !isOnPlane(spot.position, rules.onPlane)) return null;
    if (rules.from && distance(spot.position, rules.from) < POINT_JOIN_DISTANCE) return null;
    const onScreen = viewport.toScreen(spot.position);
    if (!onScreen) return null;
    const pixels = screenDistance(onScreen, here);
    if (pixels >= rules.reach) {
      noteNear(rules, spot.position, pixels, rules.reach, SNAP_KINDS.line);
      return null;
    }
    return { position: spot.position, snap: SNAP_KINDS.line, edge: { tag: spot.tag, t: spot.t } };
  }

  // Moves back and forth between the axis and the line's curve, starting at
  // the line hit. Each round goes to the closest spot on the other one, so if
  // the two meet, the rounds end at the crossing.
  function crossingWithAxis(hit, guide) {
    let spot = hit;
    for (let round = 0; round < CROSSING_ROUNDS; round++) {
      spot = picking.closestOnEdge(hit.tag, closestOnAxis(spot.position, guide));
    }
    const onAxisSpot = closestOnAxis(spot.position, guide);
    if (distance(onAxisSpot, spot.position) >= ON_SURFACE_TOLERANCE) return null;
    return { ...spot, position: onAxisSpot };
  }

  // Rule 3: on an axis guide, the spot level with another point.
  function snapToLevel(rules, guide, here) {
    if (!guide.direction || !rules.settings.snapToPoints) return null;
    let best = null;
    for (const point of rules.candidates) {
      const spot = closestOnAxis(point.position, guide);
      if (distance(spot, guide.origin) < POINT_JOIN_DISTANCE) continue;
      const onScreen = viewport.toScreen(spot);
      if (!onScreen) continue;
      const pixels = screenDistance(onScreen, here);
      if (pixels < rules.reach && (!best || pixels < best.pixels)) best = { spot, point, pixels };
      else noteNear(rules, spot, pixels, rules.reach, SNAP_KINDS.align);
    }
    if (!best) return null;
    return { position: best.spot, snap: SNAP_KINDS.align, alignedWith: best.point.position };
  }

  // Rule 4: the nearest grid spot on the guide. On a plane, the two axes
  // across the plane round to the grid; on an axis, only the axis does.
  function snapToGrid(rules, guide, onGuide, here) {
    if (!rules.settings.snapToGrid) return null;
    const spot = gridSpot(onGuide, guide, rules.settings.gridSize);
    const onScreen = viewport.toScreen(spot);
    if (!onScreen) return null;
    const pixels = screenDistance(onScreen, here);
    if (pixels >= rules.reach) {
      noteNear(rules, spot, pixels, rules.reach, SNAP_KINDS.grid);
      return null;
    }
    return { position: spot, snap: SNAP_KINDS.grid };
  }

  // --- the result -------------------------------------------------------------------

  // A position on an existing point counts as that point, whatever rule put
  // it there, so the new line joins it.
  function withPointAt(found, options) {
    if (found.point) return found;
    const { exclude = [], preferObjectId = null } = options;
    const atSpot = picking
      .worldPoints()
      .filter((point) => distance(point.position, found.position) < POINT_JOIN_DISTANCE && !exclude.some((tag) => tag.objectId === point.tag.objectId && tag.id === point.tag.id));
    if (!atSpot.length || (options.from && distance(atSpot[0].position, options.from) < POINT_JOIN_DISTANCE)) return found;
    const atPoint = preferredAt(atSpot, atSpot[0], preferObjectId);
    return { ...found, snap: SNAP_KINDS.point, point: atPoint.tag };
  }

  return { snap };
}

// Among the points at the chosen point's spot, a point of `preferObjectId`
// wins, so a line that starts where two objects meet joins the open one.
export function preferredAt(points, chosen, preferObjectId) {
  if (preferObjectId === null || chosen.tag?.objectId === preferObjectId) return chosen;
  const preferred = points.find((point) => point.tag?.objectId === preferObjectId && distance(point.position, chosen.position) < POINT_JOIN_DISTANCE);
  return preferred ?? chosen;
}

function result({ position, snap = null, point = null, edge = null, alignedWith = null, near = null }) {
  const shownNear = near && distance(near.position, position) >= NEAR_ZERO ? { position: near.position, kind: near.kind, radius: near.radius } : null;
  return { position, snap, point, edge, alignedWith, near: shownNear };
}

// The spot on the axis guide closest to a position, at most `limit` meters
// from the guide's origin.
function closestOnAxis(position, guide, limit = Infinity) {
  const direction = new Vector3(...guide.direction).normalize();
  const origin = new Vector3(...guide.origin);
  const along = new Vector3(...position).sub(origin).dot(direction);
  return origin.addScaledVector(direction, Math.min(limit, Math.max(-limit, along))).toArray();
}

// How far along the first line (start + s * direction) its closest spot to
// the second line lies, or null when the two run side by side.
function closestAlongLine(start, direction, otherStart, otherDirection) {
  const between = start.clone().sub(otherStart);
  const cosine = direction.dot(otherDirection);
  const across = 1 - cosine * cosine;
  if (Math.sqrt(Math.max(0, across)) < PARALLEL_SINE) return null;
  return (cosine * otherDirection.dot(between) - direction.dot(between)) / across;
}

// The grid spot nearest a position on the guide. The guide's own axis (an
// axis guide) or the plane's normal axis (a plane guide) decides which
// coordinates round. On a slanted plane the rounding moves the spot off the
// plane, so the normal axis slides it back on. On a slanted axis the spot
// slides along the axis until its main coordinate is round.
function gridSpot(position, guide, gridSize) {
  const roundAxes = guide.direction ? [mainAxis(guide.direction)] : [0, 1, 2].filter((axis) => axis !== mainAxis(guide.normal));
  const spot = position.map((value, axis) => (roundAxes.includes(axis) ? Math.round(value / gridSize) * gridSize : value));
  if (guide.direction) {
    const main = roundAxes[0];
    const move = (spot[main] - position[main]) / guide.direction[main];
    return spot.map((value, axis) => (axis === main ? value : value + guide.direction[axis] * move));
  }
  const normal = new Vector3(...guide.normal);
  const slideAxis = mainAxis(guide.normal);
  spot[slideAxis] += new Vector3(...guide.origin).sub(new Vector3(...spot)).dot(normal) / guide.normal[slideAxis];
  return spot;
}

// Whether a position is within the plane's reach, or there is no plane.
export function isOnPlane(position, plane) {
  if (!plane) return true;
  const offset = new Vector3(...position).sub(new Vector3(...plane.origin));
  return Math.abs(offset.dot(new Vector3(...plane.normal).normalize())) <= plane.reach;
}

// The axis a direction runs closest to: 0 for X, 1 for Y, 2 for Z.
function mainAxis(direction) {
  const sizes = direction.map(Math.abs);
  return sizes.indexOf(Math.max(...sizes));
}
