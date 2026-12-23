import * as THREE from 'three';

// Turns a 2D pen position into a 3D point.
//
// The trick is that a 2D position alone does not say how far away something
// is. So every line is drawn along a "guide": one of the three axes (X, Y, Z)
// through the start point, or a flat plane through it. The pen position is
// matched to the nearest spot on that guide, then snapped.

export const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
export const AXIS_NAMES = ['X', 'Y', 'Z'];

// Snapping is magnetic: the line follows the pen exactly, and only jumps to
// a snap target when the pen is within `settings.snapRadius` pixels of it.
const START_RADIUS = 14; // px: how close the pen must be to start on a point
const NEAR = 3; // a target counts as "close" within this many snap distances
const GROUND = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export class Snapper {
  constructor(camera, dom, model, settings) {
    this.camera = camera;
    this.dom = dom;
    this.model = model;
    this.settings = settings;
    this.raycaster = new THREE.Raycaster();
  }

  // 3D point -> pixel position inside the canvas.
  toScreen(p) {
    const r = this.dom.getBoundingClientRect();
    const v = p.clone().project(this.camera);
    return new THREE.Vector2(((v.x + 1) / 2) * r.width, ((1 - v.y) / 2) * r.height);
  }

  // Pixel position -> ray going into the scene.
  ray(x, y) {
    const r = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.clone();
  }

  snapValue(x) {
    const g = this.settings.grid;
    return Math.round(x / g) * g;
  }

  // Return `snapped` if it is close to `p` on screen, otherwise null.
  magnet(p, snapped, radius = this.settings.snapRadius) {
    return this.toScreen(snapped).distanceTo(this.toScreen(p)) < radius ? snapped : null;
  }

  // Extra points that lines can start on, end on, or line up with, besides the
  // shape's own points (the ends of pending cut lines). Set by main.js.
  extraPoints() {
    return [];
  }

  // The face under the pen, as { p, k }: the spot on the face and the axis the
  // face points along (only for faces that line up with X, Y or Z). Set by main.js.
  faceAt() {
    return null;
  }

  // True if p lies on one of the shape's lines.
  onAnyEdge(p) {
    for (const e of this.model.edges.values()) {
      const A = this.model.pos(e.a);
      const u = this.model.pos(e.b).clone().sub(A);
      const t = THREE.MathUtils.clamp(p.clone().sub(A).dot(u) / (u.lengthSq() || 1), 0, 1);
      if (A.clone().addScaledVector(u, t).distanceTo(p) < 1e-3) return true;
    }
    return false;
  }

  // The closest snap point on screen: a shape point ({ id, p }) or an extra
  // point ({ id: null, p }), or null.
  pointNear(x, y, exclude = null, radius = START_RADIUS) {
    const id = this.vertexNear(x, y, exclude, radius);
    if (id !== null) return { id, p: this.model.pos(id).clone() };
    const at = new THREE.Vector2(x, y);
    let best = null;
    let bestD = radius;
    for (const p of this.extraPoints()) {
      const d = this.toScreen(p).distanceTo(at);
      if (d < bestD) {
        bestD = d;
        best = { id: null, p: p.clone() };
      }
    }
    return best;
  }

  // For the Cut tool: the shape line under the pen and the spot on it,
  // measured on the straight line between its two points.
  // Snaps to the middle of the line or to the grid when close.
  edgeNear(x, y, noSnap = false, radius = START_RADIUS) {
    const ray = this.ray(x, y);
    const at = new THREE.Vector2(x, y);
    let best = null;
    let bestD = radius;
    for (const e of this.model.edges.values()) {
      const A = this.model.pos(e.a);
      const B = this.model.pos(e.b);
      const u = B.clone().sub(A);
      const len = u.length();
      if (len < 1e-6) continue;
      const p = this.closestOnAxis(A, u.clone().divideScalar(len), ray);
      if (!p) continue;
      let t = THREE.MathUtils.clamp(p.clone().sub(A).dot(u) / (len * len), 0, 1);
      const d = this.toScreen(A.clone().lerp(B, t)).distanceTo(at);
      if (d >= bestD) continue;
      bestD = d;
      best = { edgeId: e.id, t, p: A.clone().lerp(B, t) };
    }
    if (!best) return null;
    const e = this.model.edges.get(best.edgeId);
    const A = this.model.pos(e.a);
    const B = this.model.pos(e.b);
    const targets = [0.5];
    if (this.settings.gridSnap && !noSnap) {
      // Spots along the line where it crosses a grid step on its main axis.
      const u = B.clone().sub(A);
      let k = 0;
      for (let i = 1; i < 3; i++) if (Math.abs(u.getComponent(i)) > Math.abs(u.getComponent(k))) k = i;
      const g = this.settings.grid;
      const a = A.getComponent(k);
      const b = B.getComponent(k);
      for (let c = Math.ceil(Math.min(a, b) / g) * g; c <= Math.max(a, b) + 1e-9; c += g) targets.push((c - a) / (b - a));
    }
    let pick = null;
    let pickD = this.settings.snapRadius;
    for (const t of noSnap ? [] : targets) {
      if (t <= 0.02 || t >= 0.98) continue;
      const cand = A.clone().lerp(B, t);
      const d = this.toScreen(cand).distanceTo(this.toScreen(best.p));
      if (d < pickD) {
        pickD = d;
        pick = { t, p: cand };
      }
    }
    best.snap = null;
    if (pick) Object.assign(best, pick, { snap: pick.t === 0.5 ? 'middle' : 'grid' });
    if (best.t <= 0.02 || best.t >= 0.98) return null; // too close to a corner
    return best;
  }

  vertexNear(x, y, exclude = null, radius = START_RADIUS) {
    const at = new THREE.Vector2(x, y);
    let best = null;
    let bestD = radius;
    for (const v of this.model.vertices.values()) {
      if (v.id === exclude) continue;
      const d = this.toScreen(v.p).distanceTo(at);
      if (d < bestD) {
        bestD = d;
        best = v.id;
      }
    }
    return best;
  }

  // Where a new line starts: on an existing point, or on the ground grid.
  // With `onEdges` (the Cut tool), it can also start partway along a line or
  // anywhere on a face, and it must start on the shape (never on the ground).
  // Returns { p, vertexId, snap, near, onFace } or null. `near` is a snap
  // target that is close but not yet in reach (shown as a dashed ring).
  // `onFace` is the axis of the face the line starts inside, if any.
  startPoint(x, y, noSnap, onEdges = false) {
    const hit = this.pointNear(x, y);
    if (hit) {
      const res = { p: hit.p, vertexId: hit.id, snap: 'point', near: null };
      // The end of a cut line in the middle of a face: stay in that face.
      if (onEdges && hit.id === null && !this.onAnyEdge(hit.p)) {
        const f = this.faceAt(x, y);
        if (f && Math.abs(f.p.getComponent(f.k) - hit.p.getComponent(f.k)) < 1e-3) res.onFace = f.k;
      }
      return res;
    }
    if (onEdges) {
      const e = this.edgeNear(x, y, noSnap);
      if (e) return { p: e.p, vertexId: null, onEdge: e, snap: e.snap, near: null };
      const f = this.faceAt(x, y);
      if (!f) return null;
      let p = f.p.clone();
      let snap = null;
      let near = null;
      if (this.settings.gridSnap && !noSnap) {
        const R = this.settings.snapRadius;
        const g = p.clone();
        for (let i = 0; i < 3; i++) if (i !== f.k) g.setComponent(i, this.snapValue(g.getComponent(i)));
        const d = this.toScreen(g).distanceTo(this.toScreen(p));
        if (d < R) {
          p = g;
          snap = 'grid';
        } else if (d < R * NEAR) {
          near = { p: g, kind: 'grid', radius: R };
        }
      }
      return { p, vertexId: null, snap, near, onFace: f.k };
    }
    const p = this.ray(x, y).intersectPlane(GROUND, new THREE.Vector3());
    if (!p) return null;
    let snap = null;
    let near = null;
    if (this.settings.gridSnap && !noSnap) {
      const R = this.settings.snapRadius;
      const g = new THREE.Vector3(this.snapValue(p.x), 0, this.snapValue(p.z));
      const d = this.toScreen(g).distanceTo(this.toScreen(p));
      if (d < R) {
        p.copy(g);
        snap = 'grid';
      } else if (d < R * NEAR) {
        near = { p: g, kind: 'grid', radius: R };
      }
    }
    if (!noSnap && !near) {
      const v = this.pointNear(x, y, null, START_RADIUS * NEAR);
      if (v) near = { p: v.p, kind: 'point', radius: START_RADIUS };
    }
    return { p, vertexId: null, snap, near };
  }

  // Which axis best matches the direction the pen is moving on screen.
  // Sticks with the current axis unless another one is clearly better.
  inferAxis(startP, drag, current, skip = -1) {
    if (drag.length() < 6) return current;
    const dir = drag.clone().normalize();
    const s0 = this.toScreen(startP);
    const probe = 0.1 * this.camera.position.distanceTo(startP);
    const scores = AXES.map((A) => {
      const s = this.toScreen(startP.clone().addScaledVector(A, probe)).sub(s0);
      return s.length() < 1e-3 ? 0 : Math.abs(dir.dot(s.normalize()));
    });
    if (skip >= 0) scores[skip] = -1; // never pick this axis
    let best = skip === 0 ? 1 : 0;
    for (let i = 1; i < 3; i++) if (scores[i] > scores[best]) best = i;
    if (current !== null && current >= 0 && scores[current] > scores[best] - 0.08) return current;
    return best;
  }

  // The point on the line start + t * A that is closest to the pen's ray.
  closestOnAxis(S, A, ray) {
    const w0 = S.clone().sub(ray.origin);
    const b = A.dot(ray.direction);
    const d = A.dot(w0);
    const e = ray.direction.dot(w0);
    const denom = 1 - b * b;
    if (denom < 1e-6) return null; // looking straight down the axis
    const t = THREE.MathUtils.clamp((b * e - d) / denom, -50, 50);
    return S.clone().addScaledVector(A, t);
  }

  // Where the line currently ends.
  //   start:   { p, vertexId } from startPoint()
  //   axis:    the axis chosen so far (for "auto" mode), or null
  //   opts:    { noSnap, excludeId, allowPointGrab, allowZero, edgeSnap, faceAxis }
  //            faceAxis: keep the line flat in the face that points along this axis
  // Returns { p, vertexId, axis, snap, guide, near, plane } or null.
  //   near:  the closest snap target that is not in reach yet, { p, kind, radius }
  //   plane: index of the flat plane (XY, YZ or XZ) the line is drawn in, by its
  //          normal axis. Used to show the drawing plane.
  endPoint(start, startScreen, x, y, axis, opts = {}) {
    const { noSnap = false, excludeId = start.vertexId, allowPointGrab = true, allowZero = false, edgeSnap = false } = opts;
    const faceAxis = opts.faceAxis ?? -1;
    const s = this.settings;
    const mode = s.axisMode;
    const ray = this.ray(x, y);
    const snapping = !noSnap;
    const R = s.snapRadius;
    const pen = new THREE.Vector2(x, y);

    // Remember the closest target that is not in reach yet.
    let near = null;
    const noteNear = (q, d, r, kind) => {
      if (d < r || d >= r * NEAR) return;
      if (!near || d / r < near.score) near = { p: q.clone(), kind, radius: r, score: d / r };
    };

    // 1. Grab an existing point (only when the direction is not locked).
    if (snapping && allowPointGrab && s.pointSnap && (mode === 'auto' || mode === 'free')) {
      const r = R * 1.4;
      const hit = this.pointNear(x, y, excludeId, r * NEAR);
      if (hit && hit.p.distanceTo(start.p) > 1e-4) {
        const d = this.toScreen(hit.p).distanceTo(pen);
        if (d < r) return { p: hit.p, vertexId: hit.id, axis, snap: 'point', guide: null, near: null, plane: null };
        noteNear(hit.p, d, r, 'point');
      }
    }

    // 2. Decide the guide (an axis or a plane).
    if (mode === 'x') axis = 0;
    else if (mode === 'y') axis = 1;
    else if (mode === 'z') axis = 2;
    else if (mode === 'free') axis = -1;
    else axis = this.inferAxis(start.p, new THREE.Vector2(x, y).sub(startScreen), axis, faceAxis);
    if (axis === null) return null; // pen has not moved enough to pick a direction

    // The flat plane that faces the camera most (and holds the axis, if any).
    const view = this.camera.getWorldDirection(new THREE.Vector3());
    let plane = -1;
    for (let i = 0; i < 3; i++) {
      if (i === axis) continue;
      if (plane < 0 || Math.abs(view.getComponent(i)) > Math.abs(view.getComponent(plane))) plane = i;
    }
    if (faceAxis >= 0 && faceAxis !== axis) plane = faceAxis;

    let p;
    let snap = null;
    let guide = null;

    if (axis >= 0) {
      const A = AXES[axis];
      p = this.closestOnAxis(start.p, A, ray);
      if (!p) return null;
      const free = p.clone();
      const here = this.toScreen(free);

      // 3a. Cut tool: stop where the guide crosses one of the shape's lines.
      if (snapping && edgeSnap) {
        let bestD = R;
        for (const e of this.model.edges.values()) {
          const hit = crossing(start.p, A, this.model.pos(e.a), this.model.pos(e.b));
          if (!hit || hit.distanceTo(start.p) < 1e-4) continue;
          const d = this.toScreen(hit).distanceTo(here);
          if (d < bestD) {
            bestD = d;
            p = hit;
            snap = 'line';
          } else noteNear(hit, d, R, 'line');
        }
      }
      // 3b. Stop level with another point ("align" snap), shown with a dashed guide.
      if (snapping && s.pointSnap) {
        let bestD = R;
        const others = [...this.model.vertices.values()].filter((v) => v.id !== excludeId).map((v) => v.p);
        for (const q of [...others, ...this.extraPoints()]) {
          const t = q.clone().sub(start.p).dot(A);
          if (Math.abs(t) < 1e-6) continue;
          const cand = start.p.clone().addScaledVector(A, t);
          const d = this.toScreen(cand).distanceTo(here);
          if (!snap && d < bestD) {
            bestD = d;
            p = cand;
            guide = { from: q.clone(), to: cand.clone() };
          } else noteNear(cand, d, R, 'align');
        }
        if (guide) snap = 'align';
      }
      // 4. Otherwise snap to the grid along the axis.
      if (snapping && s.gridSnap) {
        const g = free.clone().setComponent(axis, this.snapValue(free.getComponent(axis)));
        const d = this.toScreen(g).distanceTo(here);
        if (!snap && d < R) {
          p = g;
          snap = 'grid';
        } else noteNear(g, d, R, 'grid');
      }
    } else {
      // Free direction: move on the flat plane that faces the camera most.
      const k = plane;
      const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(AXES[k], start.p);
      p = ray.intersectPlane(pl, new THREE.Vector3());
      if (!p) return null;
      if (snapping && s.gridSnap) {
        const g = p.clone();
        for (let i = 0; i < 3; i++) if (i !== k) g.setComponent(i, this.snapValue(g.getComponent(i)));
        const d = this.toScreen(g).distanceTo(this.toScreen(p));
        if (d < R) {
          p = g;
          snap = 'grid';
        } else noteNear(g, d, R, 'grid');
      }
    }

    if (!allowZero && p.distanceTo(start.p) < 1e-4) return null;
    const existing = this.model.vertexAt(p);
    const vertexId = existing !== null && existing !== excludeId ? existing : null;
    if (vertexId !== null) snap = 'point';
    if (near && near.p.distanceTo(p) < 1e-6) near = null;
    return { p, vertexId, axis, snap, guide, near, plane };
  }

  // Turn the raw pen path into the wobble of a line from S to E.
  // The path is placed on a plane that holds the line and faces the camera,
  // then stretched so its two ends land exactly on S and E.
  // `faceN`: keep the wobble flat in a face with this normal (cut lines).
  wobbleShape(samples, S, E, faceN = null) {
    if (samples.length < 3) return { shape: [], n: null };
    const u = E.clone().sub(S);
    if (u.length() < 1e-6) return { shape: [], n: null };
    u.normalize();
    const mid = S.clone().add(E).multiplyScalar(0.5);
    const view = faceN ? faceN.clone() : mid.clone().sub(this.camera.position).normalize();
    const n = view.clone().addScaledVector(u, -view.dot(u));
    if (n.length() < 1e-3) return { shape: [], n: null };
    n.normalize();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, S);

    const pts2d = smooth(resample2d(samples, Math.round(pathLength(samples) / 10)));
    const raw = [];
    for (const q of pts2d) {
      const hit = this.ray(q.x, q.y).intersectPlane(plane, new THREE.Vector3());
      if (hit) raw.push(hit);
    }
    if (raw.length < 3) return { shape: [], n: null };
    const r0 = raw[0];
    const along = raw[raw.length - 1].clone().sub(r0);
    const len = along.length();
    if (len < 1e-6) return { shape: [], n: null };
    along.normalize();
    const side = new THREE.Vector3().crossVectors(n, along).normalize();
    const shape = raw.slice(1, -1).map((r) => {
      const d = r.clone().sub(r0);
      return { t: d.dot(along) / len, o: d.dot(side) / len };
    });
    return { shape, n };
  }
}

// Where the line S + t*A crosses the segment P-Q, if the two really meet in 3D.
function crossing(S, A, P, Q) {
  const u = Q.clone().sub(P);
  const len = u.length();
  if (len < 1e-6) return null;
  u.divideScalar(len);
  const w0 = S.clone().sub(P);
  const b = A.dot(u);
  const denom = 1 - b * b;
  if (denom < 1e-6) return null; // parallel
  const d = A.dot(w0);
  const e = u.dot(w0);
  const t = (b * e - d) / denom;
  const s = (e - b * d) / denom;
  if (s <= 0.02 * len || s >= 0.98 * len) return null; // misses the segment or hits a corner
  const onGuide = S.clone().addScaledVector(A, t);
  const onLine = P.clone().addScaledVector(u, s);
  return onGuide.distanceTo(onLine) < 1e-3 ? onGuide : null;
}

function pathLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += pts[i].distanceTo(pts[i - 1]);
  return L;
}

function resample2d(pts, n) {
  n = THREE.MathUtils.clamp(n, 2, 48);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const total = cum[cum.length - 1];
  const out = [];
  let seg = 1;
  for (let i = 0; i <= n; i++) {
    const target = (total * i) / n;
    while (seg < pts.length - 1 && cum[seg] < target) seg++;
    const span = cum[seg] - cum[seg - 1] || 1;
    const k = THREE.MathUtils.clamp((target - cum[seg - 1]) / span, 0, 1);
    out.push(pts[seg - 1].clone().lerp(pts[seg], k));
  }
  return out;
}

// Light smoothing that keeps the two end points fixed.
function smooth(pts) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    out.push(pts[i - 1].clone().add(pts[i]).add(pts[i + 1]).divideScalar(3));
  }
  out.push(pts[pts.length - 1]);
  return out;
}
