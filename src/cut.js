import * as THREE from 'three';
import Module from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { Model, reexpress, flipShape } from './model.js';

// The Cut tool.
//
// One rule: a closed outline of cut lines on one face cuts straight through
// the shape. Cut lines on other sides then trim that cut:
//   - a line on another side is a knife: a flat plane through the line, going
//     straight into the shape. The part on the side of the first face stays.
//     (Outlines on two sides leave just their overlap, like a corner block.)
//   - a line on another side that runs in the cut's direction, starting at the
//     first face, sets how deep the cut goes.
//
// The solid math (cutting a shape with planes, subtracting one solid from
// another) is done by the Manifold library. The result is turned back into
// faces and lines: lines that stay where they were keep their wobble, and new
// lines take the wobble of the cut line they follow.

const TOL = 1e-3;
const NOT_CLOSED = 'Cut needs a closed shape: every side needs a face.';
const NOT_FLAT = 'Cut needs flat faces. One of the faces is bent.';

let M = null; // the Manifold library, once it has loaded
export const cutReady = Module({ locateFile: () => wasmUrl }).then((wasm) => {
  wasm.setup();
  M = wasm;
});

// Returns { plans, problem }. Each plan is one cut that is ready, with
// `positions` (triangles for the pink preview). `problem` explains why the cut
// lines cannot be used, or is null.
export function findCutPlans(model) {
  const plans = [];
  let problem = null;
  if (!M || !model.cuts.size) return { plans, problem };
  for (const comp of components(model)) {
    let res;
    try {
      res = planFor(model, comp);
    } catch (err) {
      console.error(err);
      res = null;
    }
    if (res?.problem) problem = problem ?? res.problem;
    else if (res) plans.push(res);
  }
  return { plans, problem };
}

// ---------------------------------------------------------------------------
// Finding the cut
// ---------------------------------------------------------------------------

// Groups of points joined by lines or by a face, each with its faces and
// lines. A face joins its outline to its holes: after a cut straight through,
// the lines of the hole and the tunnel are not joined to the outer lines by
// any line, but they are still one shape.
function components(model) {
  const adj = model.adjacency();
  for (const f of model.faces.values()) {
    const ids = [f.loop, ...f.holes].map((r) => r[0]);
    for (const a of ids) for (const b of ids) if (a !== b) adj.get(a)?.add(b);
  }
  const seen = new Set();
  const out = [];
  for (const start of model.vertices.keys()) {
    if (seen.has(start)) continue;
    const verts = new Set([start]);
    const todo = [start];
    seen.add(start);
    while (todo.length) {
      for (const n of adj.get(todo.pop())) {
        if (seen.has(n)) continue;
        seen.add(n);
        verts.add(n);
        todo.push(n);
      }
    }
    const faces = [...model.faces.values()].filter((f) => verts.has(f.loop[0]));
    const edges = [...model.edges.values()].filter((e) => verts.has(e.a));
    out.push({ verts, faces, edges });
  }
  return out;
}

// A flat 2D frame on a plane: origin O, directions u and v, normal n.
function frameFor(O, n) {
  const helper = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(helper, n).normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  return {
    O: O.clone(),
    n: n.clone(),
    u,
    v,
    to2: (p) => {
      const d = p.clone().sub(O);
      return [d.dot(u), d.dot(v)];
    },
    to3: ([x, y]) => O.clone().addScaledVector(u, x).addScaledVector(v, y),
    height: (p) => p.clone().sub(O).dot(n),
  };
}

function planFor(model, comp) {
  const box = new THREE.Box3();
  for (const id of comp.verts) box.expandByPoint(model.pos(id));
  const reach = box.getSize(new THREE.Vector3()).length();
  // Cut lines can run past the shape (an overshoot), so they are not filtered
  // by the shape's box here. Each one is clipped to the faces it lies on below.
  const cuts = [...model.cuts.values()];
  if (!cuts.length || !comp.faces.length) return null;

  // Each face as a flat outline in its own 2D frame.
  const faces = [];
  for (const f of comp.faces) {
    const frame = frameFor(model.pos(f.loop[0]), model.loopNormal(f.loop));
    const all = [f.loop, ...f.holes].flat();
    if (all.some((id) => Math.abs(frame.height(model.pos(id))) > TOL * 5)) return { problem: NOT_FLAT };
    const rings = [f.loop, ...f.holes].map((r) => r.map((id) => frame.to2(model.pos(id))));
    faces.push({ face: f, frame, rings, segs: [] });
  }

  // The shape must be closed: every side of every face is shared by two faces.
  const sides = new Map();
  for (const f of comp.faces) {
    for (const r of [f.loop, ...f.holes]) {
      for (let i = 0; i < r.length; i++) {
        const key = sideKey(r[i], r[(i + 1) % r.length]);
        sides.set(key, (sides.get(key) ?? 0) + 1);
      }
    }
  }
  if ([...sides.values()].some((n) => n !== 2)) return { problem: NOT_CLOSED };

  // Which cut lines lie on which face. Only the part of a line that is on
  // the face counts, so a line that runs past the edge of the face still works.
  let used = 0;
  for (const cut of cuts) {
    for (const fi of faces) {
      if (Math.abs(fi.frame.height(cut.a)) > TOL || Math.abs(fi.frame.height(cut.b)) > TOL) continue;
      const a2 = fi.frame.to2(cut.a);
      const b2 = fi.frame.to2(cut.b);
      for (const [t0, t1] of insideParts(a2, b2, fi.rings)) {
        const at = (t) => cut.a.clone().lerp(cut.b, t);
        const A = at(t0);
        const B = at(t1);
        fi.segs.push({ cut, A, B, a: fi.frame.to2(A), b: fi.frame.to2(B) });
        used++;
      }
    }
  }
  if (!used) return null;

  // Faces whose cut lines close off an area.
  const withArea = [];
  for (const fi of faces) {
    if (!fi.segs.length) continue;
    const areas = closedAreas(fi.rings, fi.segs);
    if (areas.length) withArea.push({ fi, areas, first: Math.min(...fi.segs.map((s) => s.cut.id)) });
  }
  if (!withArea.length) return null;

  // The face with the oldest cut line sets the direction of the cut. Areas on
  // faces that point the same way (the front and back of a wall) are combined.
  withArea.sort((a, b) => a.first - b.first);
  const base = withArea[0].fi.frame;
  const N = base.n;
  const bases = withArea.filter((w) => Math.abs(w.fi.frame.n.dot(N)) > 0.999);
  const outline = [];
  for (const w of bases) {
    for (const area of w.areas) {
      const ring = area.map((q) => base.to2(w.fi.frame.to3(q)));
      outline.push(signedArea(ring) < 0 ? ring.reverse() : ring);
    }
  }
  const inOutline = (p2) => inRings(p2, outline) || outline.some((r) => nearRing(p2, r));
  const center2 = outline.flat().reduce((a, q) => [a[0] + q[0], a[1] + q[1]], [0, 0]).map((x) => x / outline.flat().length);
  const center = base.to3(center2);

  // Knife planes from cut lines on the other sides: [normal, offset], keeping
  // everything with normal . x >= offset.
  const knives = [];
  for (const fi of faces) {
    if (Math.abs(fi.frame.n.dot(N)) > 0.999) continue;
    for (const s of fi.segs) {
      const { A, B } = s;
      const mid = A.clone().add(B).multiplyScalar(0.5);
      if (!inOutline(base.to2(mid))) continue; // not across the cut
      const dir = B.clone().sub(A).normalize();
      const onBase = (p) => bases.some((w) => Math.abs(w.fi.frame.height(p)) < TOL);
      if (Math.abs(dir.dot(N)) > 0.999 && (onBase(A) || onBase(B))) {
        // How deep: a plane across the cut at the far end of the line.
        const near = onBase(A) ? A : B;
        const far = near === A ? B : A;
        const n = near.clone().sub(far).normalize();
        knives.push([n, n.dot(far)]);
      } else {
        const n = new THREE.Vector3().crossVectors(dir, fi.frame.n);
        if (n.lengthSq() < 1e-9) continue;
        n.normalize();
        const side = n.dot(center) - n.dot(A);
        if (Math.abs(side) < TOL) continue;
        if (side < 0) n.negate();
        knives.push([n, n.dot(A)]);
      }
    }
  }

  // Build the solids and do the cut.
  const trash = [];
  const keep = (m) => {
    trash.push(m);
    return m;
  };
  try {
    const shapeMesh = solidMesh(model, comp, faces);
    if (!shapeMesh) return { problem: NOT_CLOSED };
    const shape = keep(new M.Manifold(new M.Mesh(shapeMesh)));
    if (shape.status() !== 'NoError' && shape.status() !== 0) return { problem: NOT_CLOSED };
    const shapeVolume = Math.abs(shape.volume());
    if (shapeVolume < 1e-9) return { problem: NOT_CLOSED };
    const shapeId = shape.originalID();

    // Straight through: the outline pushed out along the face's normal, far
    // enough to pass through the whole shape on both sides.
    const L = reach * 2 + 1;
    const section = keep(new M.CrossSection(outline));
    let cutter = keep(M.Manifold.extrude(section, 2 * L));
    const { u, v, O } = base;
    const start = O.clone().addScaledVector(N, -L);
    cutter = keep(cutter.transform([u.x, u.y, u.z, 0, v.x, v.y, v.z, 0, N.x, N.y, N.z, 0, start.x, start.y, start.z, 1]));
    let removed = keep(shape.intersect(cutter));
    if (removed.isEmpty()) return null;
    for (const [n, d] of knives) {
      const trimmed = keep(cutter.trimByPlane([n.x, n.y, n.z], d));
      const r = keep(shape.intersect(trimmed));
      if (r.isEmpty() || Math.abs(r.volume()) < 1e-9) continue; // this knife misses
      cutter = trimmed;
      removed = r;
    }
    const removedVolume = Math.abs(removed.volume());
    if (removedVolume < 1e-9 || removedVolume > shapeVolume * (1 - 1e-6)) return null;
    const result = keep(shape.subtract(cutter));
    const meshData = (mesh) => ({
      verts: Float32Array.from(mesh.vertProperties),
      numProp: mesh.numProp,
      tris: Uint32Array.from(mesh.triVerts),
      faceID: Uint32Array.from(mesh.faceID ?? []),
      runIndex: Uint32Array.from(mesh.runIndex ?? []),
      runOriginalID: Uint32Array.from(mesh.runOriginalID ?? []),
      shapeId,
    });
    const preview = removed.getMesh();
    return {
      comp,
      N: N.clone(), // the direction the cut goes through the shape
      cuts: [...new Set(faces.flatMap((fi) => fi.segs.map((s) => s.cut.id)))],
      positions: expand(preview), // the straight (no wobble) piece, as triangles
      result: meshData(result.getMesh()), // what stays
      removed: meshData(preview), // what goes (used for the wobbly preview)
      faceIndex: comp.faces.map((f) => f.id),
    };
  } finally {
    for (const m of trash) m.delete();
  }
}

// The shape as a closed triangle mesh for Manifold, with every triangle
// facing outward. Each triangle remembers its face (faceID = index in faces).
function solidMesh(model, comp, faces) {
  const index = new Map();
  const verts = [];
  for (const id of comp.verts) {
    index.set(id, verts.length / 3);
    const p = model.pos(id);
    verts.push(p.x, p.y, p.z);
  }

  // Turn faces so that neighbors run along their shared sides in opposite
  // directions. In each face the outline runs counterclockwise (seen from its
  // normal) and the holes clockwise.
  const ringsOf = (fi) => {
    const out = [fi.face.loop, ...fi.face.holes].map((r) => [...r]);
    out.forEach((r, i) => {
      const area = signedArea(r.map((id) => fi.frame.to2(model.pos(id))));
      if ((i === 0) !== area > 0) r.reverse();
    });
    return out;
  };
  const rings = faces.map(ringsOf);
  const flip = new Array(faces.length).fill(null);
  const owners = new Map(); // "a>b" directed side -> face index
  rings.forEach((rs, f) => {
    for (const r of rs) for (let i = 0; i < r.length; i++) owners.set(`${r[i]}>${r[(i + 1) % r.length]}`, f);
  });
  const neighborsOf = (f) => {
    const out = [];
    for (const r of rings[f]) {
      for (let i = 0; i < r.length; i++) {
        const a = r[i];
        const b = r[(i + 1) % r.length];
        const same = owners.get(`${a}>${b}`);
        const opposite = owners.get(`${b}>${a}`);
        // Another face that runs a -> b too must be turned the other way.
        for (const [g, mustDiffer] of [
          [same, true],
          [opposite, false],
        ]) {
          if (g !== undefined && g !== f) out.push([g, mustDiffer]);
        }
      }
    }
    return out;
  };
  for (let s = 0; s < faces.length; s++) {
    if (flip[s] !== null) continue;
    flip[s] = false;
    const todo = [s];
    while (todo.length) {
      const f = todo.pop();
      for (const [g, differ] of neighborsOf(f)) {
        const want = differ ? !flip[f] : flip[f];
        if (flip[g] === null) {
          flip[g] = want;
          todo.push(g);
        } else if (flip[g] !== want) return null; // cannot be turned consistently
      }
    }
  }

  const tris = [];
  const faceID = [];
  faces.forEach((fi, f) => {
    const rs = rings[f];
    const flat = rs.map((r) => r.map((id) => new THREE.Vector2(...fi.frame.to2(model.pos(id)))));
    const ids = rs.flat();
    for (const t of THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1))) {
      let [a, b, c] = t.map((i) => index.get(ids[i]));
      // Counterclockwise in the face frame, unless the face is turned.
      const pa = flat.flat()[t[0]];
      const pb = flat.flat()[t[1]];
      const pc = flat.flat()[t[2]];
      const ccw = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x) > 0;
      if (ccw === flip[f]) [b, c] = [c, b];
      tris.push(a, b, c);
      faceID.push(f);
    }
  });

  // If the whole thing is inside out, turn every triangle.
  let vol = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]].map((k) => new THREE.Vector3(verts[3 * k], verts[3 * k + 1], verts[3 * k + 2]));
    vol += a.dot(new THREE.Vector3().crossVectors(b, c));
  }
  if (vol < 0) for (let i = 0; i < tris.length; i += 3) [tris[i + 1], tris[i + 2]] = [tris[i + 2], tris[i + 1]];

  return {
    numProp: 3,
    vertProperties: new Float32Array(verts),
    triVerts: new Uint32Array(tris),
    faceID: new Uint32Array(faceID),
  };
}

function expand(mesh) {
  const out = new Float32Array(mesh.triVerts.length * 3);
  for (let i = 0; i < mesh.triVerts.length; i++) {
    const k = mesh.triVerts[i] * mesh.numProp;
    out[3 * i] = mesh.vertProperties[k];
    out[3 * i + 1] = mesh.vertProperties[k + 1];
    out[3 * i + 2] = mesh.vertProperties[k + 2];
  }
  return out;
}

// The areas of a flat face that its cut lines close off: every area except
// the biggest one. Works with the face outline and the cut lines as a flat
// drawing: split every line where it crosses another, then walk around each
// enclosed area. Returns a list of outlines ([[x, y], ...]).
function closedAreas(rings, segs) {
  const lines = [];
  for (const r of rings) for (let i = 0; i < r.length; i++) lines.push([r[i], r[(i + 1) % r.length]]);
  for (const s of segs) lines.push([s.a, s.b]);

  // Points (merged when close) and the pieces between them.
  const pts = [];
  const pointId = (q) => {
    for (let i = 0; i < pts.length; i++) if (Math.hypot(pts[i][0] - q[0], pts[i][1] - q[1]) < TOL) return i;
    pts.push(q);
    return pts.length - 1;
  };
  const pieces = new Set();
  for (let i = 0; i < lines.length; i++) {
    const [a, b] = lines[i];
    const ts = [0, 1];
    for (let j = 0; j < lines.length; j++) {
      if (i === j) continue;
      for (const t of crossings(a, b, lines[j][0], lines[j][1])) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    let prev = pointId(a);
    for (const t of ts) {
      const id = pointId([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      if (id !== prev) pieces.add(prev < id ? `${prev},${id}` : `${id},${prev}`);
      prev = id;
    }
  }

  // For each point, the pieces leaving it, sorted by angle.
  const out = new Map();
  for (const key of pieces) {
    const [a, b] = key.split(',').map(Number);
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      if (!out.has(x)) out.set(x, []);
      out.get(x).push(y);
    }
  }
  const angle = (from, to) => Math.atan2(pts[to][1] - pts[from][1], pts[to][0] - pts[from][0]);
  for (const [x, list] of out) list.sort((p, q) => angle(x, p) - angle(x, q));

  // Walk each area with its inside on the left.
  const used = new Set();
  const areas = [];
  for (const [x, list] of out) {
    for (const y of list) {
      if (used.has(`${x}>${y}`)) continue;
      const loop = [];
      let a = x;
      let b = y;
      while (!used.has(`${a}>${b}`)) {
        used.add(`${a}>${b}`);
        loop.push(pts[a]);
        const around = out.get(b);
        const k = around.indexOf(a);
        const next = around[(k - 1 + around.length) % around.length];
        a = b;
        b = next;
      }
      const area = signedArea(loop);
      if (area <= 1e-9) continue; // the outside of a group of lines
      if (!inRings(pointInside(loop), rings)) continue; // a hole, not the face
      areas.push({ loop, area });
    }
  }
  if (areas.length < 2) return [];
  let biggest = 0;
  areas.forEach((a, i) => {
    if (a.area > areas[biggest].area) biggest = i;
  });
  return areas.filter((_, i) => i !== biggest).map((a) => a.loop);
}

// Where segment a-b meets segment c-d, as fractions along a-b (0..1).
function crossings(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]];
  const s = [d[0] - c[0], d[1] - c[1]];
  const denom = r[0] * s[1] - r[1] * s[0];
  const out = [];
  const lenR = Math.hypot(...r);
  if (lenR < 1e-12) return out;
  const along = (q) => ((q[0] - a[0]) * r[0] + (q[1] - a[1]) * r[1]) / (lenR * lenR);
  const off = (q) => Math.abs((q[0] - a[0]) * r[1] - (q[1] - a[1]) * r[0]) / lenR;
  if (Math.abs(denom) > 1e-12) {
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / denom;
    const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / denom;
    const lenS = Math.hypot(...s);
    if (t > -TOL / lenR && t < 1 + TOL / lenR && u > -TOL / lenS && u < 1 + TOL / lenS) out.push(Math.min(1, Math.max(0, t)));
  }
  // Ends of c-d that touch a-b (also covers lines that overlap).
  for (const q of [c, d]) {
    const t = along(q);
    if (t > 0 && t < 1 && off(q) < TOL) out.push(t);
  }
  return out;
}

// The parts of segment a-b that are inside the face (rings = outline and
// holes), as [t0, t1] fractions along a-b. Parts shorter than TOL are dropped.
function insideParts(a, b, rings) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < TOL) return [];
  const ts = [0, 1];
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) for (const t of crossings(a, b, r[i], r[(i + 1) % r.length])) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  const parts = [];
  for (let i = 0; i + 1 < ts.length; i++) {
    const [t0, t1] = [ts[i], ts[i + 1]];
    if ((t1 - t0) * len < TOL) continue;
    const tm = (t0 + t1) / 2;
    if (!inRings([a[0] + (b[0] - a[0]) * tm, a[1] + (b[1] - a[1]) * tm], rings)) continue;
    const last = parts[parts.length - 1];
    if (last && Math.abs(last[1] - t0) * len < TOL) last[1] = t1;
    else parts.push([t0, t1]);
  }
  return parts;
}

// A spot just inside an area (to the left of its longest side).
function pointInside(loop) {
  let best = 0;
  let bestLen = -1;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > bestLen) {
      bestLen = len;
      best = i;
    }
  }
  const a = loop[best];
  const b = loop[(best + 1) % loop.length];
  const step = Math.min(TOL * 2, bestLen * 0.01) / bestLen;
  return [(a[0] + b[0]) / 2 - (b[1] - a[1]) * step, (a[1] + b[1]) / 2 + (b[0] - a[0]) * step];
}

// ---------------------------------------------------------------------------
// Doing the cut
// ---------------------------------------------------------------------------

// Replace the shape's faces with the faces of the cut result. Lines that stay
// where they were keep their wobble. New lines copy the wobble of the cut line
// they follow, or of a parallel line of the shape.
//
// `which` picks the solid: 'result' (what stays, the real cut) or 'removed'
// (what goes, used to draw the preview on a copy of the model). Returns the
// ids of the new faces.
export function applyCut(model, plan, which = 'result') {
  const { comp } = plan;
  const result = plan[which];
  const { verts, numProp, tris, faceID, runIndex, runOriginalID, shapeId } = result;

  // Points, merged when they sit in the same spot.
  const P = [];
  const canon = [];
  const keyMap = new Map();
  for (let i = 0; i < verts.length / numProp; i++) {
    const p = new THREE.Vector3(verts[i * numProp], verts[i * numProp + 1], verts[i * numProp + 2]);
    const key = [p.x, p.y, p.z].map((x) => Math.round(x / 1e-4)).join(',');
    if (!keyMap.has(key)) {
      keyMap.set(key, P.length);
      P.push(p);
    }
    canon.push(keyMap.get(key));
  }
  const numTri = tris.length / 3;
  const T = [];
  for (let t = 0; t < numTri; t++) {
    const [a, b, c] = [tris[3 * t], tris[3 * t + 1], tris[3 * t + 2]].map((i) => canon[i]);
    if (a === b || b === c || a === c) continue;
    const n = new THREE.Vector3().crossVectors(P[b].clone().sub(P[a]), P[c].clone().sub(P[a]));
    if (n.lengthSq() < 1e-14) continue;
    T.push({ v: [a, b, c], n: n.normalize(), t });
  }

  // Which triangles came from the old shape (and from which face).
  const fromShape = new Uint8Array(numTri);
  for (let r = 0; r < runOriginalID.length; r++) {
    if (runOriginalID[r] !== shapeId) continue;
    for (let t = runIndex[r] / 3; t < runIndex[r + 1] / 3; t++) fromShape[t] = 1;
  }
  const labelOf = (tri) => {
    if (fromShape[tri.t] && faceID.length) return `s${faceID[tri.t]}`;
    // New walls: one per flat plane.
    const d = tri.n.dot(P[tri.v[0]]);
    return `c${[tri.n.x, tri.n.y, tri.n.z, d].map((x) => Math.round(x / 1e-3)).join(',')}`;
  };

  // 1. Group triangles into flat faces: same label, sharing sides.
  const uf = T.map((_, i) => i);
  const find = (x) => {
    while (uf[x] !== x) x = uf[x] = uf[uf[x]];
    return x;
  };
  const labels = T.map(labelOf);
  const bySide = new Map();
  T.forEach((tri, i) => {
    for (let k = 0; k < 3; k++) {
      const a = tri.v[k];
      const b = tri.v[(k + 1) % 3];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (!bySide.has(key)) bySide.set(key, []);
      bySide.get(key).push(i);
    }
  });
  for (const list of bySide.values()) {
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        if (labels[list[x]] === labels[list[y]] && Math.abs(T[list[x]].n.dot(T[list[y]].n)) > 0.999) uf[find(list[x])] = find(list[y]);
      }
    }
  }
  const groups = new Map();
  T.forEach((_, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(i);
  });

  // 2. Outline each face: the triangle sides that are not shared inside it.
  const newFaces = [];
  for (const list of groups.values()) {
    const directed = new Set();
    for (const i of list) for (let k = 0; k < 3; k++) directed.add(`${T[i].v[k]}>${T[i].v[(k + 1) % 3]}`);
    const next = new Map();
    for (const key of directed) {
      const [a, b] = key.split('>').map(Number);
      if (directed.has(`${b}>${a}`)) continue;
      if (!next.has(a)) next.set(a, []);
      next.get(a).push(b);
    }
    const normal = list.reduce((acc, i) => acc.add(T[i].n), new THREE.Vector3()).normalize();
    const frame = frameFor(P[T[list[0]].v[0]], normal);
    const loops = [];
    for (const [start] of next) {
      while (next.get(start)?.length) {
        const loop = [start];
        let a = start;
        let b = next.get(a).pop();
        while (b !== start && b !== undefined) {
          loop.push(b);
          a = b;
          b = next.get(a)?.pop();
        }
        if (loop.length >= 3) loops.push(loop);
      }
    }
    const area = (loop) => signedArea(loop.map((i) => frame.to2(P[i])));
    const outers = loops.filter((l) => area(l) > 0);
    const holes = loops.filter((l) => area(l) < 0);
    for (const outer of outers) {
      const ring = outer.map((i) => frame.to2(P[i]));
      const mine = outers.length === 1 ? holes : holes.filter((h) => inRings(frame.to2(P[h[0]]), [ring]));
      newFaces.push([outer, ...mine]);
    }
  }

  // 3. Keep a point in an outline only where some outline turns, or where an
  //    old point is. Then faces that meet share the same points.
  const keepPoint = new Set();
  for (const rings of newFaces) {
    for (const r of rings) {
      r.forEach((i, k) => {
        const prev = P[r[(k - 1 + r.length) % r.length]];
        const next = P[r[(k + 1) % r.length]];
        const d1 = P[i].clone().sub(prev).normalize();
        const d2 = next.clone().sub(P[i]).normalize();
        if (d1.dot(d2) < 1 - 1e-6) keepPoint.add(i);
      });
    }
  }
  for (const id of comp.verts) {
    const p = model.pos(id);
    const key = [p.x, p.y, p.z].map((x) => Math.round(x / 1e-4)).join(',');
    if (keyMap.has(key)) keepPoint.add(keyMap.get(key));
  }
  const faceIds = newFaces
    .map((rings) => rings.map((r) => r.filter((i) => keepPoint.has(i)).map((i) => model.addVertex(P[i]))))
    .filter((rings) => rings[0].length >= 3);

  // 4. Work out the lines (and their wobble) before removing the old ones.
  const oldSides = new Set();
  for (const f of comp.faces) {
    for (const r of [f.loop, ...f.holes]) {
      for (let i = 0; i < r.length; i++) oldSides.add(model.findEdge(r[i], r[(i + 1) % r.length])?.id);
    }
  }
  const newLines = new Map();
  for (const rings of faceIds) {
    for (const r of rings) {
      for (let i = 0; i < r.length; i++) {
        const a = r[i];
        const b = r[(i + 1) % r.length];
        const key = sideKey(a, b);
        if (newLines.has(key)) continue;
        newLines.set(key, { a, b, style: model.findEdge(a, b) ? null : lineStyle(model, comp, plan, model.pos(a), model.pos(b)) });
      }
    }
  }

  // 5. Swap old for new.
  for (const f of comp.faces) model.faces.delete(f.id);
  for (const id of oldSides) {
    const e = model.edges.get(id);
    if (e && !newLines.has(sideKey(e.a, e.b))) model.edges.delete(id);
  }
  for (const id of plan.cuts) model.cuts.delete(id);
  for (const { a, b, style } of newLines.values()) if (style) model.addEdge(a, b, style.shape, style.n);
  const added = faceIds.map(([outer, ...holes]) => model.addFace(outer, holes));
  for (const id of [...model.vertices.keys()]) if (!model.neighbors(id).length) model.vertices.delete(id);
  return added;
}

// The wobble for a new line from P to Q.
function lineStyle(model, comp, plan, P, Q) {
  // The wobble of the part of line A-B that runs from P to Q (both on A-B).
  const pieceOf = (A, B, shape, n, at, P, Q) => {
    const tP = alongSegment(A, B, P);
    const tQ = alongSegment(A, B, Q);
    if (tP === null || tQ === null) return null;
    if (!n || !shape.length) return { shape: [], n: null };
    const lo = Math.min(tP, tQ);
    const hi = Math.max(tP, tQ);
    const pts = shape.filter((s) => s.t > lo + 1e-6 && s.t < hi - 1e-6).map((s) => at(s.t));
    if (tP > tQ) pts.reverse();
    return { shape: reexpress(pts, P, Q, n), n };
  };
  const piece = (A, B, shape, n, at) => pieceOf(A, B, shape, n, at, P, Q);
  // Part of an old line of the shape.
  for (const e of comp.edges) {
    if (!model.edges.has(e.id)) continue;
    const res = piece(model.pos(e.a), model.pos(e.b), e.shape, e.n, (t) => model.pointAt(e, t));
    if (res) return res;
  }
  // Part of a cut line.
  for (const id of plan.cuts) {
    const c = model.cuts.get(id);
    if (!c) continue;
    const fake = { pos: (i) => (i === 0 ? c.a : c.b) };
    const e = { a: 0, b: 1, shape: c.shape, n: c.n };
    const res = piece(c.a, c.b, c.shape, c.n, (t) => Model.prototype.pointAt.call(fake, e, t));
    if (res) return res;
  }
  // A copy of part of a cut line, moved along the cut's direction. On a cut
  // straight through, this gives the outline on the far side the same wobble
  // as the cut line drawn on the near side.
  for (const id of plan.cuts) {
    const c = model.cuts.get(id);
    if (!c || !c.n || !c.shape.length) continue;
    const u = c.b.clone().sub(c.a);
    const L2 = u.lengthSq();
    if (L2 < 1e-12) continue;
    const onLine = (X) => c.a.clone().addScaledVector(u, X.clone().sub(c.a).dot(u) / L2);
    const P2 = onLine(P);
    const Q2 = onLine(Q);
    const shift = P.clone().sub(P2);
    if (Q.clone().sub(Q2).distanceTo(shift) > TOL) continue; // not parallel
    if (shift.length() > TOL && shift.clone().normalize().cross(plan.N).length() > 1e-3) continue; // not moved along the cut
    const fake = { pos: (i) => (i === 0 ? c.a : c.b) };
    const e = { a: 0, b: 1, shape: c.shape, n: c.n };
    const res = pieceOf(c.a, c.b, c.shape, c.n, (t) => Model.prototype.pointAt.call(fake, e, t), P2, Q2);
    if (res) return res;
  }
  // A copy of the wobble of a parallel line of the shape with about the same
  // length.
  const dir = Q.clone().sub(P);
  const len = dir.length();
  dir.normalize();
  let best = null;
  let bestD = Infinity;
  for (const e of comp.edges) {
    if (!e.n || !e.shape.length || !model.edges.has(e.id)) continue;
    const u = model.pos(e.b).clone().sub(model.pos(e.a));
    const l = u.length();
    if (l < 1e-9 || Math.abs(u.dot(dir)) / l < 0.999) continue;
    const d = Math.abs(l - len);
    if (d < bestD) {
      bestD = d;
      best = { shape: e.shape, n: e.n, same: u.dot(dir) > 0 };
    }
  }
  if (!best) return { shape: [], n: null };
  // If the copied line runs the other way, turn its wobble around to match.
  return { shape: best.same ? best.shape.map((s) => ({ ...s })) : flipShape(best.shape), n: best.n };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function signedArea(loop) {
  let s = 0;
  for (let i = 0; i < loop.length; i++) {
    const [x0, y0] = loop[i];
    const [x1, y1] = loop[(i + 1) % loop.length];
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

// Even-odd test: is the point inside the outline, and not in one of its holes?
function inRings([x, y], rings) {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i];
      const [xj, yj] = r[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

// Is the point on (or very close to) the outline?
function nearRing(q, ring) {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2));
    if (Math.hypot(a[0] + dx * t - q[0], a[1] + dy * t - q[1]) < TOL) return true;
  }
  return false;
}

// Where P sits on the segment A-B (0..1), or null if it is not on it.
function alongSegment(A, B, P) {
  const u = B.clone().sub(A);
  const L2 = u.lengthSq();
  if (L2 < 1e-12) return null;
  const t = P.clone().sub(A).dot(u) / L2;
  if (t < -1e-6 || t > 1 + 1e-6) return null;
  return A.clone().addScaledVector(u, t).distanceTo(P) < TOL ? t : null;
}

function sideKey(a, b) {
  return a < b ? `${a},${b}` : `${b},${a}`;
}
