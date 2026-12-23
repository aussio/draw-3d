// The cut preview: the pink cut lines and, for each cut plan, the see-through
// piece the cut would remove. A faint copy of each piece draws over
// everything, so the part behind the shape still shows.
import { BufferGeometry, Color, DoubleSide, EdgesGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, SphereGeometry } from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { curves } from '../core/curves.js';

// Cut lines in screen pixels, as wide as the shape's lines, with a dot of
// this radius in meters at each end.
const CUT_LINE_WIDTH = 3;
const END_DOT_RADIUS = 0.035;
const END_DOT_WIDTH_SEGMENTS = 12;
const END_DOT_HEIGHT_SEGMENTS = 8;
// A straight cut line needs only its two ends.
const STRAIGHT_SEGMENTS = 1;
// How see-through the removed piece is: normal, under the pen, the faint
// copy over everything, and its outline.
const PIECE_OPACITY = 0.35;
const HOVER_OPACITY = 0.6;
const XRAY_OPACITY = 0.12;
const OUTLINE_OPACITY = 0.9;
// The piece draws a little in front of the faces it lies on.
const PIECE_POLYGON_OFFSET = -2;
// The outline shows a side only where the piece bends more than this, so
// the triangles inside one face do not show.
const OUTLINE_ANGLE_DEGREES = 20;

// needs:
//   stage     from view/stage.js
//   palette   from view/palette.js
//   document  from app/document.js, for the cut lines
//   session   from app/session.js, for the save frame and stroke segments
//   cutPlans  from cut/cutPlans.js
export function createCutPreview({ stage, palette, document, session, cutPlans }) {
  const color = new Color(palette.cut);
  const lineMaterial = new LineMaterial({ color, linewidth: CUT_LINE_WIDTH });
  const dotGeometry = new SphereGeometry(END_DOT_RADIUS, END_DOT_WIDTH_SEGMENTS, END_DOT_HEIGHT_SEGMENTS);
  const dotMaterial = new MeshBasicMaterial({ color });
  const pieceMaterial = seeThrough(color, PIECE_OPACITY, {
    polygonOffset: true,
    polygonOffsetFactor: PIECE_POLYGON_OFFSET,
    polygonOffsetUnits: PIECE_POLYGON_OFFSET,
  });
  const hoverMaterial = pieceMaterial.clone();
  hoverMaterial.opacity = HOVER_OPACITY;
  const xrayMaterial = seeThrough(color, XRAY_OPACITY, { depthTest: false });
  const outlineMaterial = new LineBasicMaterial({ color, transparent: true, opacity: OUTLINE_OPACITY });
  const root = new Group();
  stage.scene.add(root);
  // Each plan's piece mesh, so the frame can light up the one under the pen.
  let pieces = [];

  // Builds every object again. It runs after each document change, after
  // the save frame opens or closes, and once Manifold has loaded.
  function rebuild() {
    clear();
    // The save frame's picture shows the shape as it is, without cut lines.
    if (session.saveFrame !== null) return;
    for (const cut of document.cuts()) addCutLine(cut);
    for (const plan of cutPlans.current().plans) addPiece(plan);
  }

  function clear() {
    for (const item of [...root.children]) {
      root.remove(item);
      if (item.geometry !== dotGeometry) item.geometry.dispose();
    }
    pieces = [];
  }

  function addCutLine({ a, b, curve = { type: 'line' } }) {
    // A stroke cut line is drawn as finely as the lines the cut will make.
    const segments = curve.type === 'line' ? STRAIGHT_SEGMENTS : session.settings.strokeSegments;
    const geometry = new LineGeometry();
    geometry.setPositions(curves[curve.type].sample(curve, a, b, segments).flatMap((sample) => sample.point));
    lineMaterial.resolution.set(stage.size.width, stage.size.height);
    root.add(new Line2(geometry, lineMaterial));
    for (const end of [a, b]) {
      const dot = new Mesh(dotGeometry, dotMaterial);
      dot.position.fromArray(end);
      root.add(dot);
    }
  }

  function addPiece(plan) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(plan.removedTriangles, 3));
    const piece = new Mesh(geometry, pieceMaterial);
    root.add(piece, new Mesh(geometry.clone(), xrayMaterial), new LineSegments(new EdgesGeometry(geometry, OUTLINE_ANGLE_DEGREES), outlineMaterial));
    pieces.push({ plan, piece });
  }

  // Each frame: the plan in the tool's highlight list draws brighter.
  function frame(highlight) {
    lineMaterial.resolution.set(stage.size.width, stage.size.height);
    for (const { plan, piece } of pieces) piece.material = highlight.includes(plan) ? hoverMaterial : pieceMaterial;
  }

  return { rebuild, frame };
}

function seeThrough(color, opacity, extra) {
  return new MeshBasicMaterial({ color, transparent: true, opacity, side: DoubleSide, depthWrite: false, ...extra });
}
