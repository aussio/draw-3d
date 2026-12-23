import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { Model } from './model.js';
import { faceGeometry } from './geometry.js';
import { Snapper, AXIS_NAMES } from './snapping.js';
import { createSelectTool } from './selectTool.js';
import { findCutPlans, applyCut, cutReady } from './cut.js';
import { setupTooltips } from './tooltips.js';
import { setupLibrary } from './library.js';
import { setupSceneFile } from './sceneFile.js';

// ---------------------------------------------------------------------------
// Settings (the panel on the left edits these)
// ---------------------------------------------------------------------------

const settings = {
  tool: 'draw', // draw | select | move | cut | erase
  axisMode: 'auto', // auto | x | y | z | free
  gridSnap: true,
  grid: 0.5,
  pointSnap: true,
  snapRadius: 10, // px: how close the pen must get before a line snaps
  autoFaces: true,
  boxMode: false,
  wobble: 1,
  showPlane: true, // light grid on the plane the line is drawn in
};

// The settings are kept in the browser (localStorage), so a reload brings
// the panel back the way you left it. A saved value is only used if it is
// one the panel could have set; anything else keeps the default.
const SETTINGS_KEY = 'lineCube.settings';
const SETTING_CHOICES = {
  tool: ['draw', 'select', 'move', 'cut', 'erase'],
  axisMode: ['auto', 'x', 'y', 'z', 'free'],
  grid: [0.25, 0.5, 1],
};
const SETTING_RANGES = { snapRadius: [0, 30], wobble: [0, 2] };

function validSetting(key, value) {
  if (!Object.hasOwn(settings, key) || typeof value !== typeof settings[key]) return false;
  if (SETTING_CHOICES[key]) return SETTING_CHOICES[key].includes(value);
  if (SETTING_RANGES[key]) return Number.isFinite(value) && value >= SETTING_RANGES[key][0] && value <= SETTING_RANGES[key][1];
  return true;
}

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (!saved || typeof saved !== 'object') return;
    for (const [key, value] of Object.entries(saved)) if (validSetting(key, value)) settings[key] = value;
  } catch {
    // Unreadable or blocked storage: keep the defaults.
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the settings still work, they just won't last.
  }
}

loadSettings();

const COLORS = {
  edge: 0x23211d,
  axis: [0xe5484d, 0x30a46c, 0x3e63dd],
  free: 0x8e4ec6,
  point: 0xf76b15,
  face: 0xf0c36a,
  selected: 0xe8590c,
  selectedFace: 0xf7d9a0,
  cut: 0xd6409f,
};

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
app.appendChild(renderer.domElement);
const canvas = renderer.domElement;

// A flat 2D layer on top, used to show the raw pen ink while drawing.
const ink = document.createElement('canvas');
ink.id = 'ink';
app.appendChild(ink);
const inkCtx = ink.getContext('2d');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf3f1ec);

const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
// The pen (left button) draws. Turning the view is Space+drag or right-drag.
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
// Fingers (if used directly on an iPad) turn and zoom the view.
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b0a0, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(3, 6, 4);
scene.add(sun);

let gridHelper = null;
function buildGrid() {
  if (gridHelper) {
    scene.remove(gridHelper);
    gridHelper.geometry.dispose();
  }
  gridHelper = new THREE.GridHelper(10, Math.round(10 / settings.grid), 0xbdb7ab, 0xdcd8cf);
  gridHelper.position.y = -0.001;
  scene.add(gridHelper);
}
buildGrid();

// Coloured axis lines through the middle of the grid.
for (const [i, from, to] of [
  [0, [-5, 0, 0], [5, 0, 0]],
  [1, [0, 0, 0], [0, 1, 0]],
  [2, [0, 0, -5], [0, 0, 5]],
]) {
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...from), new THREE.Vector3(...to)]);
  scene.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLORS.axis[i], transparent: true, opacity: 0.55 })));
}

// Materials
const lineMaterials = [];
function lineMat(color, linewidth) {
  const m = new LineMaterial({ color, linewidth });
  lineMaterials.push(m);
  return m;
}
const edgeMat = lineMat(COLORS.edge, 3);
const previewMats = {
  0: lineMat(COLORS.axis[0], 3.5),
  1: lineMat(COLORS.axis[1], 3.5),
  2: lineMat(COLORS.axis[2], 3.5),
  [-1]: lineMat(COLORS.free, 3.5),
  point: lineMat(COLORS.point, 3.5),
};
const faceMat = new THREE.MeshStandardMaterial({
  color: COLORS.face,
  roughness: 0.85,
  side: THREE.DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});
const vertGeo = new THREE.SphereGeometry(0.045, 16, 12);
const vertMat = new THREE.MeshStandardMaterial({ color: COLORS.edge });
// The selected shape is drawn in orange.
const selEdgeMat = lineMat(COLORS.selected, 4);
const selFaceMat = faceMat.clone();
selFaceMat.color.set(COLORS.selectedFace);
const selVertMat = new THREE.MeshStandardMaterial({ color: COLORS.selected });
// Pending cut lines, and the see-through preview of what the cut removes.
const cutMat = lineMat(COLORS.cut, 3);
const cutDotGeo = new THREE.SphereGeometry(0.035, 12, 8);
const cutDotMat = new THREE.MeshBasicMaterial({ color: COLORS.cut });
const ghostMat = new THREE.MeshBasicMaterial({
  color: COLORS.cut,
  transparent: true,
  opacity: 0.35,
  side: THREE.DoubleSide,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});
const ghostHoverMat = ghostMat.clone();
ghostHoverMat.opacity = 0.6;
// A faint copy drawn on top of everything, so the hidden part still shows.
const ghostXrayMat = new THREE.MeshBasicMaterial({
  color: COLORS.cut,
  transparent: true,
  opacity: 0.12,
  side: THREE.DoubleSide,
  depthWrite: false,
  depthTest: false,
});
const ghostEdgeMat = new THREE.LineBasicMaterial({ color: COLORS.cut, transparent: true, opacity: 0.9 });

const facesGroup = new THREE.Group();
const edgesGroup = new THREE.Group();
const vertsGroup = new THREE.Group();
const cutsGroup = new THREE.Group();
const ghostGroup = new THREE.Group(); // the parts you can tap
const ghostExtrasGroup = new THREE.Group(); // x-ray copy and outline
scene.add(facesGroup, edgesGroup, vertsGroup, cutsGroup, ghostGroup, ghostExtrasGroup);

// Live preview while drawing
const previewLine = new Line2(new LineGeometry(), previewMats[1]);
previewLine.visible = false;
scene.add(previewLine);

const guideLine = new THREE.Line(
  new THREE.BufferGeometry(),
  new THREE.LineDashedMaterial({ color: COLORS.point, dashSize: 0.06, gapSize: 0.05 }),
);
guideLine.visible = false;
scene.add(guideLine);

// A light grid on the flat plane the current line is drawn in. It only shows
// near the line and fades out, so it does not cover the shape. The colored
// stripe through it is the axis the line slides along.
const drawPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(60, 60),
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms: {
      uA: { value: new THREE.Vector3() }, // the line being drawn, from uA to uB
      uB: { value: new THREE.Vector3() },
      uU: { value: new THREE.Vector3() }, // the two world axes that lie in the plane
      uV: { value: new THREE.Vector3() },
      uGrid: { value: 0.5 },
      uReach: { value: 1.5 }, // how far from the line the grid shows
      uColor: { value: new THREE.Color(0x5d584f) },
      uRail: { value: 0 },
      uRailDir: { value: new THREE.Vector3() },
      uRailColor: { value: new THREE.Color() },
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform vec3 uA, uB, uU, uV, uColor, uRailDir, uRailColor;
      uniform float uGrid, uReach, uRail;
      varying vec3 vWorld;
      // 1 on a grid line, 0 between lines, about 1px wide on screen.
      float gridLine(float c) {
        float d = abs(fract(c + 0.5) - 0.5);
        return 1.0 - smoothstep(0.0, fwidth(c) * 1.2, d);
      }
      void main() {
        vec3 ab = uB - uA;
        float t = clamp(dot(vWorld - uA, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
        float dist = length(vWorld - (uA + ab * t));
        float fade = 1.0 - smoothstep(uReach * 0.35, uReach, dist);
        float railFade = 1.0 - smoothstep(uReach * 0.5, uReach * 1.6, dist);
        if (fade <= 0.0 && (uRail < 0.5 || railFade <= 0.0)) discard;
        vec2 c = vec2(dot(vWorld, uU), dot(vWorld, uV)) / uGrid;
        float line = max(gridLine(c.x), gridLine(c.y));
        vec3 col = uColor;
        float alpha = (0.05 + 0.4 * line) * fade;
        if (uRail > 0.5) {
          vec3 d = vWorld - uA;
          float off = length(d - uRailDir * dot(d, uRailDir));
          float rail = (1.0 - smoothstep(0.6, 1.6, off / max(fwidth(off), 1e-6))) * railFade;
          // Only beyond the two ends, so it does not cover the line itself.
          float along = dot(d, uRailDir);
          float lo = min(0.0, dot(ab, uRailDir));
          float hi = max(0.0, dot(ab, uRailDir));
          rail *= step(hi, along) + step(along, lo);
          col = mix(col, uRailColor, rail);
          alpha = max(alpha, 0.5 * rail);
        }
        gl_FragColor = vec4(col, alpha);
      }`,
  }),
);
drawPlane.visible = false;
drawPlane.renderOrder = 1;
scene.add(drawPlane);

const hoverMarker = new THREE.Mesh(
  new THREE.SphereGeometry(0.09, 16, 12),
  new THREE.MeshBasicMaterial({ color: COLORS.point, transparent: true, opacity: 0.45, depthTest: false }),
);
hoverMarker.visible = false;
scene.add(hoverMarker);

// ---------------------------------------------------------------------------
// Model + rebuilding the visible shape
// ---------------------------------------------------------------------------

const model = new Model();
const snapper = new Snapper(camera, canvas, model, settings);
// In the Cut tool, the ends of cut lines can be snapped to like points.
snapper.extraPoints = () => (settings.tool === 'cut' ? [...model.cuts.values()].flatMap((c) => [c.a, c.b]) : []);
// The flat face under the pen (for starting cut lines on a face).
snapper.faceAt = (x, y) => {
  if (!facesGroup.children.length) return null;
  const caster = new THREE.Raycaster();
  caster.ray.copy(snapper.ray(x, y));
  const hit = caster.intersectObjects(facesGroup.children, false)[0];
  if (!hit) return null;
  const pts = hit.object.userData.loop.map((id) => model.pos(id));
  for (let k = 0; k < 3; k++) {
    const c = pts[0].getComponent(k);
    if (pts.every((q) => Math.abs(q.getComponent(k) - c) < 1e-3)) return { p: hit.point.clone().setComponent(k, c), k };
  }
  return null; // slanted faces are not supported yet
};
const selectTool = createSelectTool({
  scene,
  camera,
  model,
  snapper,
  settings,
  lineMat,
  colors: COLORS,
  pickVertex: (q) => pickVertex(q),
});

function linePositions(points) {
  return points.flatMap((p) => [p.x, p.y, p.z]);
}

function makeLine(points, mat) {
  const g = new LineGeometry();
  g.setPositions(linePositions(points));
  return new Line2(g, mat);
}

function clearGroup(group) {
  for (const child of [...group.children]) {
    group.remove(child);
    if (child.geometry !== vertGeo && child.geometry !== cutDotGeo) child.geometry.dispose();
  }
}

let faceCount = 0;
let cutProblem = null; // why the cut lines cannot be used, if they cannot
function rebuild() {
  clearGroup(facesGroup);
  clearGroup(edgesGroup);
  clearGroup(vertsGroup);
  clearGroup(cutsGroup);
  clearGroup(ghostGroup);
  clearGroup(ghostExtrasGroup);
  faceCount = 0;
  selectTool.updateGizmo(); // also drops selected points that no longer exist
  const sel = selectTool.selection;
  if (settings.autoFaces) {
    for (const { loop, holes } of model.faces.values()) {
      const geo = faceGeometry(model, loop, 1, 16, holes);
      const mesh = new THREE.Mesh(geo, loop.every((id) => sel.has(id)) ? selFaceMat : faceMat);
      mesh.userData.loop = loop;
      facesGroup.add(mesh);
      faceCount++;
    }
  }
  for (const e of model.edges.values()) {
    const mat = sel.has(e.a) && sel.has(e.b) ? selEdgeMat : edgeMat;
    edgesGroup.add(makeLine(model.edgePoints(e), mat));
  }
  for (const v of model.vertices.values()) {
    const m = new THREE.Mesh(vertGeo, sel.has(v.id) ? selVertMat : vertMat);
    m.position.copy(v.p);
    vertsGroup.add(m);
  }
  for (const c of model.cuts.values()) {
    cutsGroup.add(makeLine(edgePointsBetween(c.a, c.b, { a: 0, b: 1, shape: c.shape, n: c.n }), cutMat));
    for (const p of [c.a, c.b]) {
      const dot = new THREE.Mesh(cutDotGeo, cutDotMat);
      dot.position.copy(p);
      cutsGroup.add(dot);
    }
  }
  const found = findCutPlans(model);
  cutProblem = found.problem;
  for (const plan of found.plans) {
    const { g, outline } = previewOf(plan);
    const mesh = new THREE.Mesh(g, ghostMat);
    mesh.userData.plan = plan;
    ghostGroup.add(mesh);
    ghostExtrasGroup.add(new THREE.Mesh(g, ghostXrayMat));
    for (const line of outline) ghostExtrasGroup.add(line);
  }
  const cuts = model.cuts.size ? ` · ${model.cuts.size} cut lines` : '';
  document.getElementById('counts').textContent =
    `${model.vertices.size} points · ${model.edges.size} lines · ${faceCount} faces${cuts}`;
}

// The pink preview of what a cut removes, with the same wobble the cut will
// give the new lines and faces. It does the cut on a copy of the model, keeping
// the removed piece instead of the rest, and draws that piece's faces and lines.
function previewOf(plan) {
  try {
    const copy = new Model();
    copy.restore(model.snapshot());
    const faceIds = applyCut(copy, plan, 'removed');
    const positions = [];
    const sides = new Map();
    for (const id of faceIds) {
      const f = copy.faces.get(id);
      const pos = faceGeometry(copy, f.loop, 1, 16, f.holes).toNonIndexed().getAttribute('position');
      positions.push(...pos.array);
      for (const r of [f.loop, ...f.holes]) {
        for (let i = 0; i < r.length; i++) {
          const e = copy.findEdge(r[i], r[(i + 1) % r.length]);
          if (e) sides.set(e.id, e);
        }
      }
    }
    if (!positions.length) throw new Error('empty preview');
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const outline = [...sides.values()].map(
      (e) => new THREE.Line(new THREE.BufferGeometry().setFromPoints(copy.edgePoints(e)), ghostEdgeMat),
    );
    return { g, outline };
  } catch (err) {
    // If the copy fails, fall back to the straight piece.
    console.error(err);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(plan.positions, 3));
    return { g, outline: [new THREE.LineSegments(new THREE.EdgesGeometry(g), ghostEdgeMat)] };
  }
}

// The cut preview under the pen, if one is ready and not hidden behind the shape.
function ghostAt(q) {
  if (!ghostGroup.children.length) return null;
  const caster = new THREE.Raycaster();
  caster.ray.copy(snapper.ray(q.x, q.y));
  const ghost = caster.intersectObjects(ghostGroup.children, false)[0];
  if (!ghost) return null;
  const face = caster.intersectObjects(facesGroup.children, false)[0];
  if (face && face.distance < ghost.distance - 1e-3) return null;
  return ghost.object;
}

// ---------------------------------------------------------------------------
// Undo / redo
// ---------------------------------------------------------------------------

const undoStack = [];
const redoStack = [];

function pushUndo(snap = model.snapshot()) {
  undoStack.push(snap);
  if (undoStack.length > 200) undoStack.shift();
  redoStack.length = 0;
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(model.snapshot());
  model.restore(undoStack.pop());
  rebuild();
}

function redo() {
  if (!redoStack.length) return;
  undoStack.push(model.snapshot());
  model.restore(redoStack.pop());
  rebuild();
}

// ---------------------------------------------------------------------------
// Status line
// ---------------------------------------------------------------------------

const statusText = document.getElementById('statusText');
let flashUntil = 0;

function flash(msg) {
  statusText.textContent = msg;
  flashUntil = performance.now() + 2500;
}

// When nothing is going on, the status line is empty. The only lasting
// message is why the cut lines cannot be used, while the Cut tool is on.
// (Short messages from flash() and the live line info while drawing still show.)
function idleStatus() {
  if (performance.now() < flashUntil) return;
  statusText.textContent = settings.tool === 'cut' && cutProblem ? cutProblem : '';
}

const SNAP_TEXT = {
  point: 'joined to a point',
  align: 'level with another point',
  grid: 'on the grid',
  line: 'on a line',
};

function strokeStatus(start, end, verb) {
  const dir = end.snap === 'point' && settings.axisMode === 'auto' ? 'to a point' : end.axis >= 0 ? `along ${AXIS_NAMES[end.axis]}` : 'freely';
  const len = end.p.distanceTo(start.p).toFixed(2);
  const snap = SNAP_TEXT[end.snap] ?? 'no snapping';
  statusText.textContent = `${verb} ${dir} · ${len} long · ${snap}`;
}

// ---------------------------------------------------------------------------
// Pen input
// ---------------------------------------------------------------------------

let stroke = null; // drawing a line
let tapGhost = null; // Cut tool: the preview under the pen when it went down
let moveDrag = null; // moving a point
let erase = null; // erasing
let turning = false; // turning a selected shape with a ring
let spaceHeld = false;
let lastPointer = null; // { x, y, shift } used to refresh when keys change mid-stroke
let pointerOver = null; // where the pen hovers over the canvas, or null

function local(ev) {
  const r = canvas.getBoundingClientRect();
  return new THREE.Vector2(ev.clientX - r.left, ev.clientY - r.top);
}

function setPreview(points, mat) {
  previewLine.geometry.dispose();
  const g = new LineGeometry();
  g.setPositions(linePositions(points));
  previewLine.geometry = g;
  previewLine.material = mat;
  previewLine.visible = true;
}

function setGuide(guide) {
  if (!guide) {
    guideLine.visible = false;
    return;
  }
  guideLine.geometry.dispose();
  guideLine.geometry = new THREE.BufferGeometry().setFromPoints([guide.from, guide.to]);
  guideLine.computeLineDistances();
  guideLine.visible = true;
}

function hidePreview() {
  previewLine.visible = false;
  guideLine.visible = false;
  drawPlane.visible = false;
  hint = null;
}

// Show the drawing plane for a line from A to B (`res` comes from snapper.endPoint).
function showPlane(A, res) {
  if (!settings.showPlane || res.plane === null || res.plane === undefined) {
    drawPlane.visible = false;
    return;
  }
  const AXES3 = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
  const k = res.plane;
  const [i, j] = [0, 1, 2].filter((n) => n !== k);
  const u = drawPlane.material.uniforms;
  u.uA.value.copy(A);
  u.uB.value.copy(res.p);
  u.uU.value.copy(AXES3[i]);
  u.uV.value.copy(AXES3[j]);
  u.uGrid.value = settings.grid;
  u.uReach.value = Math.max(1, settings.grid * 3);
  u.uRail.value = res.axis >= 0 && res.snap !== 'point' ? 1 : 0;
  if (res.axis >= 0) {
    u.uRailDir.value.copy(AXES3[res.axis]);
    u.uRailColor.value.set(COLORS.axis[res.axis]);
  }
  drawPlane.position.copy(A);
  drawPlane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), AXES3[k]);
  drawPlane.visible = true;
}

// ---- Flat markers on top of the view -----------------------------------------
// `hint` says where the line starts or ends and how it snapped:
//   { at: Vector3, snap: 'point' | 'grid' | 'align' | 'line' | 'middle' | null,
//     near: { p, kind, radius } | null }
// Snapped: a solid orange dot with a small label.
// Free (not snapped): a small hollow dot.
// Close to a target: a dashed ring around the target. Its size is the snap
// distance, so the line snaps when its end gets inside the ring.
let hint = null;

const HINT_LABEL = { point: 'point', grid: 'grid', align: 'level', line: 'on line', middle: 'middle' };
const ORANGE = '#f76b15';

function drawOverlay() {
  const dpr = window.devicePixelRatio;
  inkCtx.setTransform(1, 0, 0, 1, 0, 0);
  inkCtx.clearRect(0, 0, ink.width, ink.height);
  inkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // The raw pen stroke.
  if (stroke && stroke.samples.length > 1) {
    inkCtx.strokeStyle = 'rgba(40, 36, 30, 0.22)';
    inkCtx.lineWidth = 2;
    inkCtx.lineCap = 'round';
    inkCtx.lineJoin = 'round';
    inkCtx.beginPath();
    stroke.samples.forEach((q, i) => (i ? inkCtx.lineTo(q.x, q.y) : inkCtx.moveTo(q.x, q.y)));
    inkCtx.stroke();
  }
  if (!hint || spaceHeld) return;

  if (hint.near) {
    const c = snapper.toScreen(hint.near.p);
    inkCtx.setLineDash([3, 3]);
    inkCtx.strokeStyle = 'rgba(247, 107, 21, 0.9)';
    inkCtx.lineWidth = 2;
    inkCtx.beginPath();
    inkCtx.arc(c.x, c.y, Math.max(hint.near.radius, 5), 0, Math.PI * 2);
    inkCtx.stroke();
    inkCtx.setLineDash([]);
    inkCtx.fillStyle = 'rgba(247, 107, 21, 0.75)';
    inkCtx.beginPath();
    inkCtx.arc(c.x, c.y, 2, 0, Math.PI * 2);
    inkCtx.fill();
  }

  const at = snapper.toScreen(hint.at);
  if (hint.snap) {
    inkCtx.fillStyle = ORANGE;
    inkCtx.strokeStyle = '#fff';
    inkCtx.lineWidth = 2;
    inkCtx.beginPath();
    inkCtx.arc(at.x, at.y, 5.5, 0, Math.PI * 2);
    inkCtx.fill();
    inkCtx.stroke();
    const text = HINT_LABEL[hint.snap];
    if (text) {
      inkCtx.font = '600 11px -apple-system, system-ui, sans-serif';
      const w = inkCtx.measureText(text).width + 10;
      const x = at.x + 10;
      const y = at.y - 24;
      inkCtx.fillStyle = ORANGE;
      inkCtx.beginPath();
      inkCtx.roundRect(x, y, w, 16, 8);
      inkCtx.fill();
      inkCtx.fillStyle = '#fff';
      inkCtx.fillText(text, x + 5, y + 12);
    }
  } else {
    inkCtx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    inkCtx.strokeStyle = '#23211d';
    inkCtx.lineWidth = 1.5;
    inkCtx.beginPath();
    inkCtx.arc(at.x, at.y, 4, 0, Math.PI * 2);
    inkCtx.fill();
    inkCtx.stroke();
  }
}

// Work out where the current line ends and show it.
function updateStroke(x, y, shift) {
  const res = snapper.endPoint(stroke.start, stroke.startScreen, x, y, stroke.axis, {
    noSnap: shift,
    edgeSnap: stroke.cut,
    faceAxis: stroke.start.onFace,
  });
  if (!res) return;
  stroke.axis = res.axis;
  stroke.end = res;
  const { shape, n } = drawnShape(stroke.start.p, res.p);
  const tmp = { a: 0, b: 1, shape, n };
  const pts = edgePointsBetween(stroke.start.p, res.p, tmp);
  const mat = res.snap === 'point' ? previewMats.point : previewMats[res.axis ?? -1] ?? previewMats[-1];
  setPreview(pts, mat);
  setGuide(res.guide);
  showPlane(stroke.start.p, res);
  hint = { at: res.p, snap: res.snap, near: res.near };
  strokeStatus(stroke.start, res, stroke.cut ? 'Cut line' : 'Line');
}

// The wobble of the line being drawn, from the pen path. The Hand wobble
// slider is applied here, once, and the result is stored in the line. Lines
// that are already drawn keep the wobble they were drawn with.
function drawnShape(S, E, faceN = null) {
  const { shape, n } = snapper.wobbleShape(stroke.samples, S, E, faceN);
  const k = settings.wobble;
  if (k === 0 || !n) return { shape: [], n: null };
  return { shape: shape.map(({ t, o }) => ({ t, o: o * k })), n };
}

// Same as Model.edgePoints but for a line that is not in the model yet.
function edgePointsBetween(A, B, e) {
  const tmpModel = { pos: (id) => (id === 0 ? A : B) };
  return Model.prototype.edgePoints.call(tmpModel, e);
}

function commitStroke() {
  pushUndo();
  if (stroke.cut) {
    // A face under the stroke that the line lies in. The middle of the stroke
    // is tried first; a line that runs past the shape can have its middle off it.
    const mid = Math.floor(stroke.samples.length / 2);
    const order = stroke.samples.map((_, i) => i).sort((i, j) => Math.abs(i - mid) - Math.abs(j - mid));
    let faceN = null;
    for (const i of order) {
      const f = snapper.faceAt(stroke.samples[i].x, stroke.samples[i].y);
      if (!f) continue;
      const n = new THREE.Vector3().setComponent(f.k, 1);
      if ([stroke.start.p, stroke.end.p].every((q) => Math.abs(n.dot(q.clone().sub(f.p))) < 1e-3)) {
        faceN = n;
        break;
      }
    }
    const { shape, n } = drawnShape(stroke.start.p, stroke.end.p, faceN);
    model.addCut(stroke.start.p, stroke.end.p, shape, n);
    rebuild();
    if (cutProblem) flash(cutProblem);
    return;
  }
  const a = stroke.start.vertexId ?? model.addVertex(stroke.start.p);
  const b = stroke.end.vertexId ?? model.addVertex(stroke.end.p);
  const { shape, n } = drawnShape(model.pos(a), model.pos(b));
  model.detectFaces(model.addEdge(a, b, shape, n));
  if (settings.boxMode && (model.tryCompleteBox(a) || model.tryCompleteBox(b))) flash('Finished the box from 3 lines.');
  rebuild();
}

function updateMove(x, y, shift) {
  const id = moveDrag.vertexId;
  const res = snapper.endPoint(moveDrag.start, moveDrag.startScreen, x, y, moveDrag.axis, {
    noSnap: shift,
    excludeId: id,
    allowZero: true,
  });
  if (!res) return;
  moveDrag.axis = res.axis;
  moveDrag.moved = true;
  model.pos(id).copy(res.p);
  // Let go on top of another point to join the two (like drawing onto one).
  moveDrag.joinTo = res.vertexId != null && res.vertexId !== id ? res.vertexId : pointOnTop(id);
  rebuild();
  setGuide(res.guide);
  showPlane(moveDrag.start.p, res);
  hint = { at: res.p, snap: res.snap, near: res.near };
  strokeStatus(moveDrag.start, res, 'Moved');
}

// Another point in the same spot as point `id`, or null.
function pointOnTop(id) {
  const p = model.pos(id);
  for (const v of model.vertices.values()) if (v.id !== id && v.p.distanceTo(p) < 1e-4) return v.id;
  return null;
}

function doCut(plan) {
  const before = model.snapshot();
  try {
    applyCut(model, plan);
  } catch (err) {
    console.error(err);
    model.restore(before);
    rebuild();
    flash('Sorry, that cut did not work.');
    return;
  }
  pushUndo(before);
  rebuild();
  flash('Cut it out. Undo puts it back.');
}

function distToSegment(p, a, b) {
  const ab = b.clone().sub(a);
  const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / (ab.lengthSq() || 1), 0, 1);
  return a.clone().addScaledVector(ab, t).distanceTo(p);
}

// The line under the pen, if any.
function edgeNear(q, radius = 8) {
  for (const e of model.edges.values()) {
    const pts = model.edgePoints(e).map((p) => snapper.toScreen(p));
    for (let i = 1; i < pts.length; i++) if (distToSegment(q, pts[i - 1], pts[i]) < radius) return e;
  }
  return null;
}

// A point that belongs to whatever is under the pen: a point, a line or a face.
function pickVertex(q) {
  const vid = snapper.vertexNear(q.x, q.y, null, 10);
  if (vid !== null) return vid;
  const e = edgeNear(q);
  if (e) return e.a;
  const hit = new THREE.Raycaster();
  hit.ray.copy(snapper.ray(q.x, q.y));
  const faces = hit.intersectObjects(facesGroup.children, false);
  return faces.length ? faces[0].object.userData.loop[0] : null;
}

function eraseAt(q) {
  let changed = false;
  const vid = snapper.vertexNear(q.x, q.y, null, 10);
  if (vid !== null) {
    model.removeVertex(vid);
    changed = true;
  } else {
    // Scrubbing can cross several lines in one move.
    let e;
    while ((e = edgeNear(q))) {
      model.removeEdge(e.id);
      changed = true;
    }
  }
  if (!changed) return;
  // Remove points left without any line.
  for (const id of [...model.vertices.keys()]) if (model.neighbors(id).length === 0) model.vertices.delete(id);
  if (!erase.pushed) {
    pushUndo(erase.before);
    erase.pushed = true;
  }
  rebuild();
}

function samplesFrom(ev) {
  const list = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
  return (list.length ? list : [ev]).map(local);
}

canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

canvas.addEventListener('pointerdown', (ev) => {
  if (ev.pointerType === 'touch') return; // fingers move the view, the pen draws
  if (ev.button !== 0 || spaceHeld || library.isFraming()) return; // while saving, a drag turns the view
  const q = local(ev);
  lastPointer = { x: q.x, y: q.y, shift: ev.shiftKey };
  hoverMarker.visible = false;

  if (settings.tool === 'draw') {
    const start = snapper.startPoint(q.x, q.y, ev.shiftKey);
    if (!start) return;
    stroke = { start, startScreen: snapper.toScreen(start.p), down: q, samples: [q], axis: null, end: null };
    hint = { at: start.p, snap: start.snap, near: null };
  } else if (settings.tool === 'select') {
    const result = selectTool.pointerDown(q);
    turning = result === 'turn';
    if (!turning) rebuild();
  } else if (settings.tool === 'cut') {
    // A tap on the pink preview cuts. A drag draws a cut line, even on top of it.
    const ghost = ghostAt(q);
    tapGhost = ghost ? { plan: ghost.userData.plan, down: q } : null;
    const start = snapper.startPoint(q.x, q.y, ev.shiftKey, true);
    if (start) {
      stroke = { start, startScreen: snapper.toScreen(start.p), down: q, samples: [q], axis: null, end: null, cut: true };
      hint = { at: start.p, snap: start.snap, near: null };
    } else if (!ghost) {
      flash('Start a cut line on the shape: on a face, on a line, or on the end of another cut line.');
      return;
    }
  } else if (settings.tool === 'move') {
    const id = snapper.vertexNear(q.x, q.y);
    if (id === null) return;
    const p = model.pos(id).clone();
    moveDrag = { vertexId: id, start: { p, vertexId: id }, startScreen: snapper.toScreen(p), down: q, axis: null, before: model.snapshot(), moved: false };
  } else {
    erase = { before: model.snapshot(), pushed: false };
    eraseAt(q);
  }
  canvas.setPointerCapture(ev.pointerId);
});

canvas.addEventListener('pointermove', (ev) => {
  if (ev.pointerType === 'touch') return;
  const q = local(ev);
  lastPointer = { x: q.x, y: q.y, shift: ev.shiftKey };
  pointerOver = q;

  if (tapGhost && q.distanceTo(tapGhost.down) >= 6) tapGhost = null;
  if (stroke) {
    stroke.samples.push(...samplesFrom(ev));
    if (!stroke.end && q.distanceTo(stroke.down) < 6) return; // wait for a real movement
    updateStroke(q.x, q.y, ev.shiftKey);
  } else if (moveDrag) {
    if (!moveDrag.moved && q.distanceTo(moveDrag.down) < 4) return;
    updateMove(q.x, q.y, ev.shiftKey);
  } else if (erase) {
    eraseAt(q);
  } else if (turning) {
    const msg = selectTool.updateTurn(q, ev.shiftKey);
    if (msg) {
      rebuild();
      statusText.textContent = msg;
    }
  } else if (settings.tool === 'select') {
    const axis = spaceHeld ? null : selectTool.hover(q);
    canvas.style.cursor = spaceHeld ? 'grab' : axis !== null ? 'pointer' : 'default';
  } else if (settings.tool === 'cut' && !spaceHeld) {
    const ghost = ghostAt(q);
    for (const m of ghostGroup.children) m.material = m === ghost ? ghostHoverMat : ghostMat;
    const start = snapper.startPoint(q.x, q.y, ev.shiftKey, true);
    hint = start ? { at: start.p, snap: start.snap, near: start.near } : null;
    canvas.style.cursor = ghost ? 'pointer' : 'crosshair';
  } else if (settings.tool === 'draw' && !spaceHeld) {
    // Show where a line would start, and whether it would snap there.
    const start = snapper.startPoint(q.x, q.y, ev.shiftKey);
    hint = start ? { at: start.p, snap: start.snap, near: start.near } : null;
  } else if (!spaceHeld) {
    const id = snapper.vertexNear(q.x, q.y);
    hoverMarker.visible = id !== null;
    if (id !== null) hoverMarker.position.copy(model.pos(id));
  }
});

function endPointer() {
  if (stroke?.end) commitStroke();
  else if (tapGhost) doCut(tapGhost.plan);
  stroke = null;
  tapGhost = null;
  if (moveDrag) {
    if (moveDrag.moved) pushUndo(moveDrag.before);
    if (moveDrag.moved && moveDrag.joinTo != null && model.vertices.has(moveDrag.joinTo)) {
      model.mergeVertex(moveDrag.vertexId, moveDrag.joinTo);
      rebuild();
      flash('Joined the two points.');
    }
    moveDrag = null;
  }
  if (turning) {
    const before = selectTool.endTurn();
    if (before) pushUndo(before);
    turning = false;
    rebuild();
  }
  erase = null;
  hidePreview();
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointerleave', () => {
  pointerOver = null;
  if (!stroke && !moveDrag) hint = null;
});
canvas.addEventListener('pointercancel', () => {
  stroke = null;
  tapGhost = null;
  if (moveDrag?.moved) {
    model.restore(moveDrag.before);
    rebuild();
  }
  moveDrag = null;
  if (turning) {
    selectTool.cancelTurn();
    turning = false;
    rebuild();
  }
  erase = null;
  hidePreview();
});

// If a key changes the direction or snapping mid-stroke, update right away.
function refreshActive(shift = lastPointer?.shift ?? false) {
  if (!lastPointer) return;
  if (stroke && stroke.end) {
    stroke.axis = null;
    updateStroke(lastPointer.x, lastPointer.y, shift);
  } else if (moveDrag && moveDrag.moved) {
    moveDrag.axis = null;
    updateMove(lastPointer.x, lastPointer.y, shift);
  }
}

// ---------------------------------------------------------------------------
// Panel + keyboard
// ---------------------------------------------------------------------------

function syncUI() {
  for (const seg of document.querySelectorAll('.seg[data-group]')) {
    const key = seg.dataset.group;
    for (const b of seg.querySelectorAll('button')) b.classList.toggle('active', b.dataset.value === settings[key]);
  }
  for (const input of document.querySelectorAll('[data-setting]')) {
    const key = input.dataset.setting;
    if (input.type === 'checkbox') input.checked = settings[key];
    else input.value = String(settings[key]);
  }
  document.getElementById('wobbleValue').textContent = `${Math.round(settings.wobble * 100)}%`;
  document.getElementById('snapRadiusValue').textContent = `${settings.snapRadius} px`;
  canvas.style.cursor = spaceHeld ? 'grab' : settings.tool === 'draw' || settings.tool === 'cut' ? 'crosshair' : 'default';
  idleStatus();
}

function set(key, value) {
  settings[key] = value;
  saveSettings();
  if (key === 'tool') {
    selectTool.clear();
    hoverMarker.visible = false;
    hint = null;
    rebuild();
  }
  if (key === 'grid') buildGrid();
  if (key === 'showPlane' && !settings.showPlane) drawPlane.visible = false;
  if (key === 'autoFaces') rebuild();
  syncUI();
  refreshActive();
}

function toggleAxis(axis) {
  set('axisMode', settings.axisMode === axis ? 'auto' : axis);
}

for (const seg of document.querySelectorAll('.seg[data-group]')) {
  for (const b of seg.querySelectorAll('button')) {
    b.addEventListener('click', () => {
      const key = seg.dataset.group;
      if (key === 'axisMode' && ['x', 'y', 'z'].includes(b.dataset.value)) toggleAxis(b.dataset.value);
      else set(key, b.dataset.value);
      b.blur();
    });
  }
}

for (const input of document.querySelectorAll('[data-setting]')) {
  input.addEventListener('input', () => {
    const key = input.dataset.setting;
    if (input.type === 'checkbox') set(key, input.checked);
    else set(key, parseFloat(input.value));
  });
  input.addEventListener('change', () => input.blur());
}

function setView(name) {
  const t = controls.target;
  const d = camera.position.distanceTo(t);
  const dirs = {
    iso: new THREE.Vector3(0.55, 0.45, 0.7),
    front: new THREE.Vector3(0, 0, 1),
    top: new THREE.Vector3(0, 1, 0.0001),
    side: new THREE.Vector3(1, 0, 0),
  };
  camera.position.copy(t).addScaledVector(dirs[name].normalize(), d);
  camera.lookAt(t);
}

for (const b of document.querySelectorAll('[data-view]')) {
  b.addEventListener('click', () => {
    setView(b.dataset.view);
    b.blur();
  });
}

document.getElementById('undo').addEventListener('click', undo);
document.getElementById('redo').addEventListener('click', redo);
document.getElementById('clear').addEventListener('click', () => {
  if (!model.vertices.size) return;
  pushUndo();
  model.clear();
  rebuild();
});
setupTooltips(document.getElementById('panel'));

// The shape library on the right, and saving to it (⌘S).
const library = setupLibrary({
  renderer,
  scene,
  camera,
  controls,
  model,
  selectTool,
  content: [facesGroup, edgesGroup, vertsGroup],
  pushUndo,
  rebuild,
  flash,
});

// Saving the scene to a file and opening it again (for sharing shapes and bugs).
const sceneFile = setupSceneFile({
  model,
  settings,
  camera,
  controls,
  set,
  pushUndo,
  rebuild,
  flash,
  beforeLoad: () => {
    if (library.isFraming()) library.cancelSave();
    selectTool.clear();
  },
});
document.getElementById('saveFile').addEventListener('click', (ev) => {
  sceneFile.save();
  ev.currentTarget.blur();
});
document.getElementById('openFile').addEventListener('click', (ev) => {
  sceneFile.open();
  ev.currentTarget.blur();
});

window.addEventListener('keydown', (ev) => {
  if (sceneFile.onKey(ev)) return; // ⇧⌘S and ⌘O
  if (library.onKey(ev)) return; // ⌘S, keys while saving, and typing in a text box
  if (ev.target.tagName === 'SELECT') return;
  if (ev.code === 'Space') {
    ev.preventDefault();
    if (!spaceHeld) {
      spaceHeld = true;
      controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
      hoverMarker.visible = false;
      syncUI();
    }
    return;
  }
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
    ev.preventDefault();
    if (ev.shiftKey) redo();
    else undo();
    return;
  }
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (ev.key === 'Shift') {
    refreshActive(true);
    return;
  }
  const actions = {
    d: () => set('tool', 'draw'),
    s: () => set('tool', 'select'),
    escape: () => {
      if (settings.tool === 'cut' && model.cuts.size) {
        pushUndo();
        model.cuts.clear();
        flash('Removed the cut lines.');
      }
      selectTool.clear();
      rebuild();
    },
    c: () => set('tool', 'cut'),
    v: () => set('tool', 'move'),
    e: () => set('tool', 'erase'),
    a: () => set('axisMode', 'auto'),
    x: () => toggleAxis('x'),
    y: () => toggleAxis('y'),
    z: () => toggleAxis('z'),
    f: () => set('axisMode', settings.axisMode === 'free' ? 'auto' : 'free'),
    g: () => set('gridSnap', !settings.gridSnap),
    p: () => set('pointSnap', !settings.pointSnap),
    l: () => set('autoFaces', !settings.autoFaces),
    b: () => set('boxMode', !settings.boxMode),
    n: () => set('showPlane', !settings.showPlane),
    1: () => setView('iso'),
    2: () => setView('front'),
    3: () => setView('top'),
    4: () => setView('side'),
  };
  const fn = actions[ev.key.toLowerCase()];
  if (fn) {
    ev.preventDefault();
    fn();
  }
});

window.addEventListener('keyup', (ev) => {
  if (ev.code === 'Space') {
    spaceHeld = false;
    controls.mouseButtons.LEFT = null;
    syncUI();
  }
  if (ev.key === 'Shift') refreshActive(false);
});

// ---------------------------------------------------------------------------
// Size + render loop
// ---------------------------------------------------------------------------

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  for (const m of lineMaterials) m.resolution.set(w, h);
  ink.width = w * window.devicePixelRatio;
  ink.height = h * window.devicePixelRatio;
  ink.style.width = `${w}px`;
  ink.style.height = `${h}px`;
}
window.addEventListener('resize', resize);

camera.position.set(5, 4, 6.5);
controls.target.set(0, 0.6, 0);
resize();
rebuild();
cutReady.then(rebuild); // the cut math loads in the background
syncUI();

// Corner balls are small until the pen comes near them. Within
// CORNER_NEAR_PX they grow to full size, so they show up where you work
// without covering the shape everywhere else.
const CORNER_NEAR_PX = 120;
const CORNER_FAR_SCALE = 0.4;
function updateCornerSizes() {
  const r = canvas.getBoundingClientRect();
  const v = new THREE.Vector3();
  for (const m of vertsGroup.children) {
    let t = 0;
    if (pointerOver) {
      v.copy(m.position).project(camera);
      const d = Math.hypot(((v.x + 1) / 2) * r.width - pointerOver.x, ((1 - v.y) / 2) * r.height - pointerOver.y);
      t = THREE.MathUtils.clamp(1 - d / CORNER_NEAR_PX, 0, 1);
      t = t * t * (3 - 2 * t);
    }
    const target = THREE.MathUtils.lerp(CORNER_FAR_SCALE, 1, t);
    const now = m.userData.size ?? target;
    m.userData.size = now + (target - now) * 0.25;
    m.scale.setScalar(m.userData.size);
  }
}

renderer.setAnimationLoop(() => {
  controls.update();
  updateCornerSizes();
  renderer.render(scene, camera);
  drawOverlay();
  if (!stroke && !moveDrag && !turning) idleStatus();
});

// Handy for poking at things from the browser console.
window.lineCube = { model, settings, rebuild, snapper, camera, controls, findCutPlans, applyCut, library, sceneFile };
