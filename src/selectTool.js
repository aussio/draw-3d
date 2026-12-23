import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { AXES, AXIS_NAMES } from './snapping.js';

// Select tool: tap a point, line or face to select the whole connected shape.
// While a shape is selected, three rings (X, Y, Z) appear around it. Drag a
// ring to turn the shape around that axis. The turn snaps to 15° steps when
// the pen is close to one (hold Shift to turn freely).

const RING_SEGMENTS = 96;
const RING_HIT_PX = 12;
const ANGLE_STEP = THREE.MathUtils.degToRad(15);
const ANGLE_PULL = THREE.MathUtils.degToRad(4);

export function createSelectTool({ scene, camera, model, snapper, settings, lineMat, colors, pickVertex }) {
  const selection = new Set();

  // ---- rings ---------------------------------------------------------------

  const gizmo = new THREE.Group();
  gizmo.visible = false;
  scene.add(gizmo);

  const ringMats = colors.axis.map((c) => {
    const m = lineMat(c, 3);
    m.depthTest = false;
    m.transparent = true;
    return m;
  });

  // Unit circle around each axis.
  const ringPoints = AXES.map((A, i) => {
    const u = AXES[(i + 1) % 3];
    const v = AXES[(i + 2) % 3];
    const pts = [];
    for (let k = 0; k <= RING_SEGMENTS; k++) {
      const a = (k / RING_SEGMENTS) * Math.PI * 2;
      pts.push(u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a)));
    }
    return pts;
  });

  const rings = ringPoints.map((pts, i) => {
    const g = new LineGeometry();
    g.setPositions(pts.flatMap((p) => [p.x, p.y, p.z]));
    const line = new Line2(g, ringMats[i]);
    line.renderOrder = 10;
    gizmo.add(line);
    return line;
  });

  let ringCenter = new THREE.Vector3();
  let ringRadius = 1;
  let hoverAxis = null;
  let drag = null;

  function selectedPoints() {
    return [...selection].map((id) => model.pos(id));
  }

  function updateGizmo() {
    for (const id of [...selection]) if (!model.vertices.has(id)) selection.delete(id);
    if (!selection.size || settings.tool !== 'select') {
      gizmo.visible = false;
      return;
    }
    // While turning, keep the rings still so they do not jump around.
    if (!drag) {
      const box = new THREE.Box3().setFromPoints(selectedPoints());
      ringCenter = box.getCenter(new THREE.Vector3());
      let r = 0;
      for (const p of selectedPoints()) r = Math.max(r, p.distanceTo(ringCenter));
      ringRadius = r * 1.2 + 0.25;
    }
    gizmo.position.copy(ringCenter);
    gizmo.scale.setScalar(ringRadius);
    gizmo.visible = true;
    const active = drag ? drag.axis : hoverAxis;
    ringMats.forEach((m, i) => {
      m.linewidth = i === active ? 5 : 3;
      m.opacity = active === null || i === active ? 1 : 0.35;
    });
  }

  // Which ring (if any) is under the pen.
  function ringAt(q) {
    if (!gizmo.visible) return null;
    let best = null;
    let bestD = RING_HIT_PX;
    ringPoints.forEach((pts, i) => {
      const s = pts.map((p) => snapper.toScreen(p.clone().multiplyScalar(ringRadius).add(ringCenter)));
      for (let k = 1; k < s.length; k++) {
        const d = distToSegment(q, s[k - 1], s[k]);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    });
    return best;
  }

  // ---- selecting -------------------------------------------------------------

  function selectComponent(startId) {
    selection.clear();
    const stack = [startId];
    while (stack.length) {
      const id = stack.pop();
      if (selection.has(id)) continue;
      selection.add(id);
      for (const n of model.neighbors(id)) if (!selection.has(n)) stack.push(n);
    }
  }

  function clear() {
    selection.clear();
    drag = null;
    hoverAxis = null;
  }

  // ---- turning ---------------------------------------------------------------

  // Angle of the pen around the ring's axis, measured in the ring's own plane.
  // If the ring is seen nearly edge-on, measure on screen instead.
  function penAngle(q, axis, mode) {
    const A = AXES[axis];
    if (mode === 'plane') {
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(A, ringCenter);
      const hit = snapper.ray(q.x, q.y).intersectPlane(plane, new THREE.Vector3());
      if (!hit) return null;
      const v = hit.sub(ringCenter);
      const u = AXES[(axis + 1) % 3];
      const w = AXES[(axis + 2) % 3];
      return Math.atan2(v.dot(w), v.dot(u));
    }
    const c = snapper.toScreen(ringCenter);
    const facing = A.dot(camera.position.clone().sub(ringCenter)) > 0 ? -1 : 1;
    return facing * Math.atan2(q.y - c.y, q.x - c.x);
  }

  function startTurn(q, axis) {
    const ray = snapper.ray(q.x, q.y);
    const mode = Math.abs(ray.direction.dot(AXES[axis])) > 0.2 ? 'plane' : 'screen';
    const a0 = penAngle(q, axis, mode);
    if (a0 === null) return false;
    const orig = new Map();
    for (const id of selection) orig.set(id, model.pos(id).clone());
    const origN = new Map();
    for (const e of model.edges.values()) {
      if (selection.has(e.a) && selection.has(e.b) && e.n) origN.set(e.id, e.n.clone());
    }
    drag = { axis, mode, last: a0, total: 0, shown: 0, orig, origN, before: model.snapshot() };
    return true;
  }

  // Returns a status message, or null if nothing changed.
  function updateTurn(q, shift) {
    const a = penAngle(q, drag.axis, drag.mode);
    if (a === null) return null;
    let d = a - drag.last;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    drag.total += d;
    drag.last = a;

    let angle = drag.total;
    let snapped = false;
    const nearest = Math.round(angle / ANGLE_STEP) * ANGLE_STEP;
    if (!shift && Math.abs(angle - nearest) < ANGLE_PULL) {
      angle = nearest;
      snapped = true;
    }
    drag.shown = angle;

    const rot = new THREE.Quaternion().setFromAxisAngle(AXES[drag.axis], angle);
    for (const [id, p] of drag.orig) {
      model.pos(id).copy(p).sub(ringCenter).applyQuaternion(rot).add(ringCenter);
    }
    // The wobble of each line lives in a plane, so turn that plane too.
    for (const [id, n] of drag.origN) model.edges.get(id).n.copy(n).applyQuaternion(rot);

    const deg = Math.round(THREE.MathUtils.radToDeg(angle));
    return `Turning around ${AXIS_NAMES[drag.axis]} · ${deg}° · ${snapped ? 'snapped to 15° steps' : 'no snapping'}`;
  }

  // Returns the snapshot from before the turn if the shape moved, else null.
  function endTurn() {
    const result = drag && Math.abs(drag.shown) > 1e-6 ? drag.before : null;
    drag = null;
    return result;
  }

  function cancelTurn() {
    if (!drag) return;
    model.restore(drag.before);
    drag = null;
  }

  // ---- pen events (called from main.js) ----------------------------------------

  // Returns 'turn' if a ring drag started, 'select' / 'clear' for a tap.
  function pointerDown(q) {
    const axis = ringAt(q);
    if (axis !== null && startTurn(q, axis)) return 'turn';
    const id = pickVertex(q);
    if (id !== null) {
      selectComponent(id);
      return 'select';
    }
    clear();
    return 'clear';
  }

  function hover(q) {
    const axis = ringAt(q);
    if (axis !== hoverAxis) {
      hoverAxis = axis;
      updateGizmo();
    }
    return axis;
  }

  return {
    selection,
    get turning() {
      return drag !== null;
    },
    updateGizmo,
    pointerDown,
    hover,
    updateTurn,
    endTurn,
    cancelTurn,
    clear,
  };
}

function distToSegment(p, a, b) {
  const ab = b.clone().sub(a);
  const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / (ab.lengthSq() || 1), 0, 1);
  return a.clone().addScaledVector(ab, t).distanceTo(p);
}
