// The overlay: draws the active tool's feedback. Lines and the drawing plane
// go into the 3D scene; the pen ink and the snap markers go on a flat canvas
// over the view.
import { BufferGeometry, Color, Line, LineDashedMaterial, Mesh, PlaneGeometry, Quaternion, Vector3 } from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { createDrawPlaneMaterial, setDrawPlane } from './drawPlaneMaterial.js';

// The live line is a little wider than finished lines, in screen pixels.
const LIVE_LINE_WIDTH = 3.5;
// The dashed guide to a point the line is level with, in meters.
const GUIDE_DASH = 0.06;
const GUIDE_GAP = 0.05;
// The drawing plane's size in meters, and its draw order: after the scene.
const DRAW_PLANE_SIZE = 60;
const DRAW_PLANE_ORDER = 1;
const PLANE_FACING = Object.freeze([0, 0, 1]);

// The pen ink, in screen pixels.
const INK_WIDTH = 2;
// Markers, in screen pixels: a snapped dot with an outline, a hollow free
// dot, and the dashed near ring with a small dot in its middle.
const SNAPPED_RADIUS = 5.5;
const SNAPPED_OUTLINE = 2;
const FREE_RADIUS = 4;
const FREE_OUTLINE = 1.5;
const NEAR_RING_WIDTH = 2;
const NEAR_RING_DASH = Object.freeze([3, 3]);
const NEAR_RING_MINIMUM = 5;
const NEAR_DOT_RADIUS = 2;
// The label pill next to a snapped dot.
const LABEL_FONT = '600 11px -apple-system, system-ui, sans-serif';
const LABEL_PADDING = 5;
const LABEL_HEIGHT = 16;
const LABEL_RADIUS = 8;
const LABEL_OFFSET_X = 10;
const LABEL_OFFSET_Y = -24;
const LABEL_BASELINE = 12;
// A snapped marker with this tone draws in grey: the line only lines up
// with a point of another object (see tools/snapFeedback.js).
const LINE_UP_TONE = 'lineUp';
const FULL_TURN = Math.PI * 2;

// Feedback line styles drawn as 3D lines, by palette color.
const LINE_STYLE_COLORS = Object.freeze({ x: 'axisX', y: 'axisY', z: 'axisZ', free: 'free', point: 'snap', cut: 'cut' });
const AXIS_COLORS = Object.freeze({ x: 'axisX', y: 'axisY', z: 'axisZ' });

// needs:
//   stage     from view/stage.js
//   palette   from view/palette.js
//   viewport  from query/viewport.js
//   canvas    the flat canvas over the view, for ink and markers
//   view      the window, for the pixel ratio
export function createOverlay({ stage, palette, viewport, canvas, view }) {
  const context = canvas.getContext('2d');
  const lineMaterials = Object.fromEntries(
    Object.entries(LINE_STYLE_COLORS).map(([style, color]) => [style, new LineMaterial({ color: new Color(palette[color]), linewidth: LIVE_LINE_WIDTH })]),
  );
  const guideMaterial = new LineDashedMaterial({ color: new Color(palette.snap), dashSize: GUIDE_DASH, gapSize: GUIDE_GAP });
  const drawPlane = new Mesh(new PlaneGeometry(DRAW_PLANE_SIZE, DRAW_PLANE_SIZE), createDrawPlaneMaterial(palette.drawingPlane));
  drawPlane.renderOrder = DRAW_PLANE_ORDER;
  drawPlane.visible = false;
  stage.scene.add(drawPlane);
  // The 3D lines of the current feedback.
  let shownLines = [];

  // feedback: from the tool. options: { gridSize, hideMarkers }, where
  // hideMarkers is true while Space turns the view.
  function draw(feedback, { gridSize, hideMarkers }) {
    sizeCanvas();
    showLines(feedback.lines.filter((line) => line.style !== 'ink'));
    showPlane(feedback.plane, gridSize);
    clearCanvas();
    for (const line of feedback.lines) if (line.style === 'ink') drawInk(line.points);
    if (!hideMarkers) feedback.markers.forEach(drawMarker);
  }

  // --- 3D lines and the drawing plane -----------------------------------------

  function showLines(lines) {
    for (const shown of shownLines) {
      stage.scene.remove(shown);
      shown.geometry.dispose();
    }
    shownLines = lines.filter((line) => line.points.length > 1).map(lineObject);
    for (const shown of shownLines) stage.scene.add(shown);
  }

  function lineObject({ points, style }) {
    if (style === 'guide') {
      const guide = new Line(new BufferGeometry().setFromPoints(points.map((point) => new Vector3(...point))), guideMaterial);
      guide.computeLineDistances();
      return guide;
    }
    const material = lineMaterials[style];
    if (!material) throw new Error(`the overlay has no line style ${style}`);
    material.resolution.set(stage.size.width, stage.size.height);
    const geometry = new LineGeometry();
    geometry.setPositions(points.flat());
    return new Line2(geometry, material);
  }

  function showPlane(plane, gridSize) {
    drawPlane.visible = Boolean(plane);
    if (!plane) return;
    setDrawPlane(drawPlane.material, plane, gridSize, plane.rail ? palette[AXIS_COLORS[plane.rail]] : null);
    drawPlane.position.fromArray(plane.start);
    drawPlane.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(...PLANE_FACING), new Vector3(...plane.normal)));
  }

  // --- the flat canvas --------------------------------------------------------

  function sizeCanvas() {
    const ratio = view.devicePixelRatio;
    const { width, height } = stage.size;
    if (canvas.width === Math.round(width * ratio) && canvas.height === Math.round(height * ratio)) return;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }

  function clearCanvas() {
    const ratio = view.devicePixelRatio;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function drawInk(points) {
    const onScreen = points.map(viewport.toScreen).filter(Boolean);
    if (onScreen.length < 2) return;
    context.strokeStyle = palette.ink;
    context.lineWidth = INK_WIDTH;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    onScreen.forEach(([x, y], index) => (index ? context.lineTo(x, y) : context.moveTo(x, y)));
    context.stroke();
  }

  function drawMarker(marker) {
    const onScreen = viewport.toScreen(marker.position);
    if (!onScreen) return;
    if (marker.kind === 'near') drawNearRing(onScreen, marker.radius);
    else if (marker.kind === 'handle') drawHandle(onScreen, marker.label);
    else if (marker.kind === 'snapped') drawSnapped(onScreen, marker.label, marker.tone === LINE_UP_TONE ? palette.lineUp : palette.snap);
    else drawFree(onScreen);
  }

  // A dashed ring the size of the snap distance: the line snaps once its
  // end gets inside.
  function drawNearRing([x, y], radius) {
    context.setLineDash(NEAR_RING_DASH);
    context.strokeStyle = palette.nearRing;
    context.lineWidth = NEAR_RING_WIDTH;
    context.beginPath();
    context.arc(x, y, Math.max(radius, NEAR_RING_MINIMUM), 0, FULL_TURN);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = palette.nearDot;
    context.beginPath();
    context.arc(x, y, NEAR_DOT_RADIUS, 0, FULL_TURN);
    context.fill();
  }

  // `color` is grey for a point the line only lines up with.
  function drawSnapped([x, y], label, color) {
    context.fillStyle = color;
    context.strokeStyle = palette.markerOutline;
    context.lineWidth = SNAPPED_OUTLINE;
    context.beginPath();
    context.arc(x, y, SNAPPED_RADIUS, 0, FULL_TURN);
    context.fill();
    context.stroke();
    if (label) drawLabel(x + LABEL_OFFSET_X, y + LABEL_OFFSET_Y, label, color);
  }

  // A label to drag, with its middle on the spot.
  function drawHandle([x, y], label) {
    drawLabel(x - labelWidth(label) / 2, y - LABEL_HEIGHT / 2, label, palette.selected);
  }

  function labelWidth(label) {
    context.font = LABEL_FONT;
    return context.measureText(label).width + LABEL_PADDING * 2;
  }

  function drawLabel(x, y, label, color) {
    const width = labelWidth(label);
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(x, y, width, LABEL_HEIGHT, LABEL_RADIUS);
    context.fill();
    context.fillStyle = palette.labelText;
    context.fillText(label, x + LABEL_PADDING, y + LABEL_BASELINE);
  }

  function drawFree([x, y]) {
    context.fillStyle = palette.freeMarkerFill;
    context.strokeStyle = palette.line;
    context.lineWidth = FREE_OUTLINE;
    context.beginPath();
    context.arc(x, y, FREE_RADIUS, 0, FULL_TURN);
    context.fill();
    context.stroke();
  }

  return { draw };
}
