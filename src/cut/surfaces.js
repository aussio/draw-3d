// The flat surfaces of a piece that cut lines lie on. Faces that touch and lie
// on one plane are one surface, because the user draws across them as if they
// were one. The lines between them are no edge of the surface.
import { Vector3 } from 'three';
import { distance, planeFrame, pointInLoops, signedArea, toFlat } from '../core/planar.js';
import { ON_SURFACE_TOLERANCE, POINT_JOIN_DISTANCE, SAME_DIRECTION_COSINE } from '../core/tolerances.js';
import { facePlane, isOnPlane } from '../doc/faceFinding.js';
import { entryPath, loopPath } from '../doc/linePath.js';
import { partsInside, stretch } from './areas.js';
import { sheetOfFace } from './sheets.js';

// A face that bends by more than this share of its width is round, such as
// half of a tube. It has no flat side, so it takes no cut lines.
const ROUND_BEND_SHARE = 0.1;
// Where the outline runs along an edge of the surface that has a bent face
// beside it, the cutter reaches past that edge by this many times the most
// any gently bent face of the piece bends. A bent face and the cutter's wall
// then never run side by side, which would leave thin slivers of solid.
export const BEND_GROWTH_FACTOR = 2;
// A bent wall that goes straight in from the edge, such as the wall of an
// earlier cut, meets the cutter exactly, but only to within the tolerance
// that saved lines have. The cutter reaches this far past such a wall.
const STRAIGHT_IN_GROWTH = 2 * ON_SURFACE_TOLERANCE;

// The surfaces of a piece, each as:
//   faceIds    its faces
//   frame      its plane
//   loops      its outline and holes, flat
//   edges      the lines around it: { path, flat, growth }. `growth` is how
//              far the cutter reaches past that line.
//   bent       whether its face bends a little
//   reach      how far off the plane a cut line on it can lie
//   lines      the cut lines that run across it, from placeCutLines
//   edgeLines  the cut lines that only run along its edge. The edge does
//              their work, so they change nothing, but the cut uses them up.
export function pieceSurfaces(shape, faceIds) {
  const faces = faceIds.map((faceId) => bentFace(shape, faceId)).filter(Boolean);
  const faceOf = new Map(faces.map((face) => [face.faceId, face]));
  const grouped = new Set();
  const surfaces = [];
  for (const face of faces) {
    if (face.round || grouped.has(face.faceId)) continue;
    const members = touchingFaces(shape, face, faceOf).filter((member) => !grouped.has(member.faceId));
    members.forEach((member) => grouped.add(member.faceId));
    surfaces.push(surfaceOf(shape, members, faceOf));
  }
  return surfaces;
}

function bentFace(shape, faceId) {
  const found = faceBend(shape, faceId);
  if (!found) return null;
  const { bend, share } = found;
  return { ...found, faceId, entries: shape.face(faceId).loops.flat(), bent: bend > 0, round: share > ROUND_BEND_SHARE, sheet: bend ? sheetOfFace(shape, faceId) : null };
}

// The face, and every flat face on its plane that a line joins to it, one
// after another.
function touchingFaces(shape, face, faceOf) {
  if (face.bent) return [face];
  const normal = new Vector3(...face.plane.normal);
  const found = new Set([face]);
  for (const member of found) {
    for (const edgeId of member.entries.map(Math.abs)) {
      for (const other of shape.facesUsingEdge(edgeId).map((faceId) => faceOf.get(faceId))) {
        if (other && !other.bent && normal.dot(new Vector3(...other.plane.normal)) > SAME_DIRECTION_COSINE && isOnPlane(other.points, face.plane)) found.add(other);
      }
    }
  }
  return [...found];
}

function surfaceOf(shape, members, faceOf) {
  const { plane } = members[0];
  const frame = planeFrame(plane.normal, plane.origin);
  const memberIds = new Set(members.map((member) => member.faceId));
  const loops = members.length === 1 ? shape.face(members[0].faceId).loops : outerLoops(shape, members.flatMap((member) => member.entries));
  const bend = Math.max(...members.map((member) => member.bend));
  const growth = BEND_GROWTH_FACTOR * Math.max(...[...faceOf.values()].map((face) => bendBeside(face, frame)));
  const edges = [...new Set(loops.flat().map(Math.abs))].map((edgeId) => {
    const path = entryPath(shape, edgeId);
    const beside = shape.facesUsingEdge(edgeId).filter((faceId) => faceOf.has(faceId));
    const grows = growth >= POINT_JOIN_DISTANCE && beside.some((faceId) => bendBeside(faceOf.get(faceId), frame) > 0);
    const besideWall = beside.some((faceId) => faceOf.get(faceId).sheet);
    return { path, flat: path.map((point) => toFlat(point, frame)), growth: grows ? growth : besideWall ? STRAIGHT_IN_GROWTH : 0 };
  });
  return { faceIds: [...memberIds], frame, bent: bend > 0, loops: loops.map((loop) => loopPath(shape, loop).map((point) => toFlat(point, frame))), edges, reach: Math.max(ON_SURFACE_TOLERANCE, bend), lines: [], edgeLines: [] };
}

// The loops around several faces that touch: their lines without the ones
// between two of them.
function outerLoops(shape, entries) {
  const used = new Set(entries);
  const outer = entries.filter((entry) => !used.has(-entry));
  const loops = [];
  while (outer.length) {
    const loop = [outer.shift()];
    const start = shape.entryEnds(loop[0]).start;
    for (let at = shape.entryEnds(loop[0]).end; at !== start; at = shape.entryEnds(loop[loop.length - 1]).end) {
      const next = outer.findIndex((entry) => shape.entryEnds(entry).start === at);
      if (next < 0) break;
      loop.push(...outer.splice(next, 1));
    }
    loops.push(loop);
  }
  return loops;
}

// How much the bend of the next face matters to a cutter that goes straight
// into the surface. A round face turns away from the cutter, and a wall that
// goes straight in along the cutter needs only STRAIGHT_IN_GROWTH.
function bendBeside(face, frame) {
  if (face.round || (face.sheet && Math.abs(new Vector3(...face.sheet.direction).dot(new Vector3(...frame.normal))) > SAME_DIRECTION_COSINE)) return 0;
  return face.bend;
}

// Adds to each surface the cut lines that lie on it. `lines` gets each as:
//   cutLine  the cut line
//   flat     its points on the plane
//   parts    the parts of it inside the surface, as flat points
//   span     the part from where it first runs inside to where it last does,
//            as points in space
//   ring     for a closed cut line, its flat points without the repeated one
// Only the part inside counts, so a cut line that runs past an edge works. A
// closed line that runs all the way round the surface counts too, because
// the whole surface is inside it.
export function placeCutLines(surfaces, cutLines) {
  for (const cutLine of cutLines) {
    for (const surface of surfaces) {
      if (cutLine.points.some((point) => Math.abs(heightAbove(point, surface.frame)) > surface.reach)) continue;
      const flat = cutLine.points.map((point) => toFlat(point, surface.frame));
      const ring = cutLine.closed ? flat.slice(0, -1) : null;
      const { parts, alongEdge } = partsInside(flat, surface.loops, surface.edges.map((edge) => edge.flat));
      const allInside = ring !== null && (alongEdge || pointInLoops(surface.loops[0][0], [ring]));
      if (!parts.length && !allInside) {
        if (alongEdge) surface.edgeLines.push(cutLine);
        continue;
      }
      const span = parts.length ? stretch(cutLine.points, parts[0][0], parts[parts.length - 1][1]) : cutLine.points;
      surface.lines.push({ cutLine, flat, parts: parts.map(([start, end]) => stretch(flat, start, end)), span, ring });
    }
  }
}

// How much a face bends, or null for a face with no area:
//   plane   its average plane
//   points  the points of its lines
//   bend    how far those stray from the plane at the most, or 0 when they
//           are all on it
//   share   the bend as a share of the face's width
export function faceBend(shape, faceId) {
  const plane = facePlane(shape, faceId);
  if (!plane) return null;
  const paths = shape.face(faceId).loops.map((loop) => loopPath(shape, loop));
  const points = paths.flat();
  if (isOnPlane(points, plane)) return { plane, points, bend: 0, share: 0 };
  const bend = Math.max(...points.map((point) => Math.abs(heightAbove(point, plane))));
  return { plane, points, bend, share: bend / widthOf(paths[0], plane) };
}

// A face's area over its longest reach, which is about its short side.
function widthOf(path, plane) {
  const frame = planeFrame(plane.normal, plane.origin);
  const longest = Math.max(...path.map((point) => Math.max(...path.map((other) => distance(point, other)))));
  return Math.abs(signedArea(path.map((point) => toFlat(point, frame)))) / longest;
}

// The place in space of a flat point on a plane frame.
export function fromFlat([x, y], frame) {
  return new Vector3(...frame.origin).addScaledVector(new Vector3(...frame.u), x).addScaledVector(new Vector3(...frame.v), y).toArray();
}

// How far a spot is above a plane or a plane frame.
export function heightAbove(point, plane) {
  return new Vector3(...point).sub(new Vector3(...plane.origin)).dot(new Vector3(...plane.normal));
}
