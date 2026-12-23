import * as THREE from 'three';

// The shape is a graph of points (vertices) joined by hand-drawn lines (edges),
// plus faces. Faces are not drawn by the user: when a new line closes a loop
// of 3 or 4 lines, that loop becomes a face. Faces are stored as loops of
// point ids, so tools like Cut can make faces with more sides (an L shape).
// A face can also have holes (a wall with a window): each hole is another
// loop of point ids inside the outline.
//
// An edge stores its wobble relative to the straight line between its two
// points, so moving a point keeps the hand-drawn look of every attached line.
//   shape: [{ t, o }]  t = 0..1 along the line, o = sideways offset / length
//   n:     the normal of the plane the line was drawn in (the wobble lives in it)
//
// Cut lines (`cuts`) are pending knife marks drawn with the Cut tool. They are
// not part of the shape until a block is cut out.

let nextId = 1;
const EPS = 1e-3;

export class Model {
  constructor() {
    this.vertices = new Map();
    this.edges = new Map();
    this.faces = new Map(); // id -> { id, loop: [vertex ids], holes: [[vertex ids]] }
    this.cuts = new Map(); // id -> { id, a: Vector3, b: Vector3, shape, n }
  }

  // ---- points ---------------------------------------------------------

  vertexAt(p, eps = 1e-4) {
    for (const v of this.vertices.values()) if (v.p.distanceTo(p) < eps) return v.id;
    return null;
  }

  addVertex(p) {
    const existing = this.vertexAt(p);
    if (existing !== null) return existing;
    const id = nextId++;
    this.vertices.set(id, { id, p: p.clone() });
    return id;
  }

  pos(id) {
    return this.vertices.get(id).p;
  }

  removeVertex(id) {
    for (const e of [...this.edges.values()]) if (e.a === id || e.b === id) this.edges.delete(e.id);
    for (const f of [...this.faces.values()]) if (rings(f).some((r) => r.includes(id))) this.faces.delete(f.id);
    this.vertices.delete(id);
  }

  // Join point `from` into point `into`: lines and faces that used `from` use
  // `into` instead. A line between the two disappears, a doubled line is kept
  // once, and a face that ends up with fewer than 3 corners (or the same
  // corners as another face) is removed. New loops can then become faces.
  mergeVertex(from, into) {
    if (from === into || !this.vertices.has(from) || !this.vertices.has(into)) return;
    for (const e of [...this.edges.values()]) {
      if (e.a !== from && e.b !== from) continue;
      const other = e.a === from ? e.b : e.a;
      if (other === into || this.findEdgeExcept(into, other, e.id)) {
        this.edges.delete(e.id);
        continue;
      }
      if (e.a === from) e.a = into;
      else e.b = into;
    }
    const seen = new Set();
    for (const f of [...this.faces.values()]) {
      const fixed = rings(f).map((r) => {
        const out = r.map((id) => (id === from ? into : id)).filter((id, i, all) => id !== all[(i + 1) % all.length]);
        return new Set(out).size === out.length ? out : [];
      });
      const key = [...fixed[0]].sort((x, y) => x - y).join(',');
      if (fixed.some((r) => r.length < 3) || seen.has(key)) {
        this.faces.delete(f.id);
        continue;
      }
      seen.add(key);
      f.loop = fixed[0];
      f.holes = fixed.slice(1);
    }
    this.vertices.delete(from);
    for (const e of [...this.edges.values()]) if (e.a === into || e.b === into) this.detectFaces(e.id);
  }

  // ---- lines ----------------------------------------------------------

  findEdgeExcept(a, b, skipId) {
    for (const e of this.edges.values()) {
      if (e.id !== skipId && ((e.a === a && e.b === b) || (e.a === b && e.b === a))) return e;
    }
    return null;
  }

  findEdge(a, b) {
    for (const e of this.edges.values()) {
      if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) return e;
    }
    return null;
  }

  // Drawing over an existing line replaces it (handy for redrawing a wobble).
  addEdge(a, b, shape = [], n = null) {
    if (a === b) return null;
    const existing = this.findEdge(a, b);
    if (existing) this.edges.delete(existing.id);
    const id = nextId++;
    this.edges.set(id, { id, a, b, shape, n: n ? n.clone() : null });
    return id;
  }

  removeEdge(id) {
    const e = this.edges.get(id);
    if (!e) return;
    this.edges.delete(id);
    const using = [...this.faces.values()].filter((f) => rings(f).some((r) => loopHasEdge(r, e.a, e.b)));
    for (const f of using) this.faces.delete(f.id);
    // Erasing a line across a flat face joins its two halves back together.
    if (using.length === 2 && using.every((f) => !f.holes.length)) {
      const merged = mergeLoops(using[0].loop, using[1].loop, e.a, e.b);
      if (merged && this.loopNormal(using[0].loop).dot(this.loopNormal(using[1].loop)) ** 2 > 0.95) this.addFace(merged);
    }
    for (const v of [e.a, e.b]) if (this.neighbors(v).length === 0) this.vertices.delete(v);
  }

  // The direction a face points (Newell's method, works for bent outlines).
  loopNormal(loop) {
    const n = new THREE.Vector3();
    for (let i = 0; i < loop.length; i++) {
      const a = this.pos(loop[i]);
      const b = this.pos(loop[(i + 1) % loop.length]);
      n.x += (a.y - b.y) * (a.z + b.z);
      n.y += (a.z - b.z) * (a.x + b.x);
      n.z += (a.x - b.x) * (a.y + b.y);
    }
    return n.normalize();
  }

  neighbors(id) {
    const out = [];
    for (const e of this.edges.values()) {
      if (e.a === id) out.push(e.b);
      else if (e.b === id) out.push(e.a);
    }
    return out;
  }

  // The wobble of edge e, described as if it were drawn starting at `fromId`.
  shapeFrom(e, fromId) {
    if (e.a === fromId) return e.shape;
    return flipShape(e.shape);
  }

  // World-space points along an edge. `wobble` scales the hand-drawn offset
  // (0 = perfectly straight, 1 = as drawn).
  edgePoints(e, wobble = 1) {
    const A = this.pos(e.a);
    const B = this.pos(e.b);
    const pts = [A.clone()];
    if (e.shape.length && e.n && wobble !== 0) {
      const u = B.clone().sub(A);
      const len = u.length();
      const w = new THREE.Vector3().crossVectors(e.n, u);
      if (w.lengthSq() > 1e-12) {
        w.normalize();
        for (const s of e.shape) {
          pts.push(A.clone().lerp(B, s.t).addScaledVector(w, s.o * len * wobble));
        }
      }
    }
    pts.push(B.clone());
    return pts;
  }

  // Points of the edge between two vertices, ordered from `from` to `to`.
  orientedPoints(from, to, wobble) {
    const e = this.findEdge(from, to);
    const pts = this.edgePoints(e, wobble);
    if (e.a !== from) pts.reverse();
    return pts;
  }

  // The point on the drawn (wobbly) line at fraction t along its straight chord.
  pointAt(e, t) {
    const A = this.pos(e.a);
    const B = this.pos(e.b);
    const p = A.clone().lerp(B, t);
    if (!e.shape.length || !e.n) return p;
    const u = B.clone().sub(A);
    const w = new THREE.Vector3().crossVectors(e.n, u);
    if (w.lengthSq() < 1e-12) return p;
    w.normalize();
    const samples = [{ t: 0, o: 0 }, ...e.shape, { t: 1, o: 0 }];
    let o = 0;
    for (let i = 1; i < samples.length; i++) {
      const s0 = samples[i - 1];
      const s1 = samples[i];
      if ((t - s0.t) * (t - s1.t) <= 0 && s1.t !== s0.t) {
        o = THREE.MathUtils.lerp(s0.o, s1.o, (t - s0.t) / (s1.t - s0.t));
        break;
      }
    }
    return p.addScaledVector(w, o * u.length());
  }

  // Split a line in two at fraction t, keeping its wobble on both halves.
  // Faces that use the line get the new point added to their outline.
  splitEdge(id, t) {
    const e = this.edges.get(id);
    const A = this.pos(e.a).clone();
    const B = this.pos(e.b).clone();
    const P = this.pointAt(e, t);
    const v = this.addVertex(P);
    const along = (s) => this.pointAt(e, s.t);
    const first = e.shape.filter((s) => s.t < t).map(along);
    const second = e.shape.filter((s) => s.t > t).map(along);
    this.edges.delete(id);
    this.addEdge(e.a, v, e.n ? reexpress(first, A, P, e.n) : [], e.n);
    this.addEdge(v, e.b, e.n ? reexpress(second, P, B, e.n) : [], e.n);
    for (const f of this.faces.values()) {
      for (const ring of rings(f)) {
        const L = ring.length;
        for (let i = 0; i < L; i++) {
          const x = ring[i];
          const y = ring[(i + 1) % L];
          if ((x === e.a && y === e.b) || (x === e.b && y === e.a)) {
            ring.splice(i + 1, 0, v);
            break;
          }
        }
      }
    }
    return v;
  }

  // ---- faces ----------------------------------------------------------

  addFace(loop, holes = []) {
    const id = nextId++;
    this.faces.set(id, { id, loop: [...loop], holes: holes.map((h) => [...h]) });
    return id;
  }

  hasFaceWith(loop) {
    const key = loopKey(loop);
    for (const f of this.faces.values()) if (loopKey(f.loop) === key) return true;
    return false;
  }

  // Call after adding a line. If the line cuts across an existing face (joins
  // two of its corners), split that face in two. Otherwise, fill any new loop
  // of 3 or 4 lines that runs through it.
  detectFaces(edgeId) {
    const e = this.edges.get(edgeId);
    if (!e) return;
    const { a, b } = e;
    for (const f of [...this.faces.values()]) {
      if (f.holes.length) continue; // faces with holes are not split
      const L = f.loop.length;
      const ia = f.loop.indexOf(a);
      const ib = f.loop.indexOf(b);
      if (ia < 0 || ib < 0) continue;
      if ((ia + 1) % L === ib || (ib + 1) % L === ia) continue; // already a side
      const lo = Math.min(ia, ib);
      const hi = Math.max(ia, ib);
      this.faces.delete(f.id);
      this.addFace(f.loop.slice(lo, hi + 1));
      this.addFace([...f.loop.slice(hi), ...f.loop.slice(0, lo + 1)]);
      return;
    }
    const adj = this.adjacency();
    const tryAdd = (loop) => {
      if (!this.hasFaceWith(loop)) this.addFace(loop);
    };
    for (const c of adj.get(b)) {
      if (c === a) continue;
      if (adj.get(a).has(c)) tryAdd([a, b, c]);
      for (const d of adj.get(c)) {
        if (d === b || d === a) continue;
        if (!adj.get(d).has(a)) continue;
        if (adj.get(a).has(c) || adj.get(b).has(d)) continue; // has a diagonal
        tryAdd([a, b, c, d]);
      }
    }
  }

  detectAllFaces() {
    for (const id of this.edges.keys()) this.detectFaces(id);
  }

  adjacency() {
    const adj = new Map();
    for (const id of this.vertices.keys()) adj.set(id, new Set());
    for (const e of this.edges.values()) {
      adj.get(e.a).add(e.b);
      adj.get(e.b).add(e.a);
    }
    return adj;
  }

  // ---- "box from 3 lines" ----------------------------------------------

  // If `vId` is the corner of three fresh lines that point in three different
  // directions, finish the box: the 9 missing lines are copies of the three
  // drawn lines (wobble included), moved into place.
  tryCompleteBox(vId) {
    const nb = this.neighbors(vId);
    if (nb.length !== 3) return false;
    if (nb.some((n) => this.neighbors(n).length !== 1)) return false;

    const O = this.pos(vId);
    const d = nb.map((n) => this.pos(n).clone().sub(O).normalize());
    const volume = d[0].dot(new THREE.Vector3().crossVectors(d[1], d[2]));
    if (Math.abs(volume) < 0.2) return false; // too flat to be a box

    const [a, b, c] = nb;
    const [A, B, C] = nb.map((n) => this.pos(n).clone());
    const style = {};
    for (const n of nb) {
      const e = this.findEdge(vId, n);
      style[n] = { shape: this.shapeFrom(e, vId), n: e.n };
    }
    const sum = (...ps) => ps.reduce((acc, p) => acc.add(p), new THREE.Vector3());
    const minusO = O.clone().negate();
    const ab = this.addVertex(sum(A, B, minusO));
    const ac = this.addVertex(sum(A, C, minusO));
    const bc = this.addVertex(sum(B, C, minusO));
    const abc = this.addVertex(sum(A, B, C, minusO, minusO));

    // Each new line is parallel to one of the drawn lines and copies its style.
    const added = [];
    const copy = (from, to, like) =>
      added.push(this.addEdge(from, to, style[like].shape.map((s) => ({ ...s })), style[like].n));
    copy(a, ab, b);
    copy(b, ab, a);
    copy(a, ac, c);
    copy(c, ac, a);
    copy(b, bc, c);
    copy(c, bc, b);
    copy(ab, abc, c);
    copy(ac, abc, b);
    copy(bc, abc, a);
    for (const id of added) this.detectFaces(id);
    return true;
  }

  // ---- cut lines ------------------------------------------------------------
  // The cutting itself lives in cut.js.

  addCut(a, b, shape, n) {
    const id = nextId++;
    this.cuts.set(id, { id, a: a.clone(), b: b.clone(), shape, n: n ? n.clone() : null });
    return id;
  }

  // ---- undo support -----------------------------------------------------

  snapshot() {
    return JSON.stringify({
      vertices: [...this.vertices.values()].map((v) => [v.id, v.p.x, v.p.y, v.p.z]),
      edges: [...this.edges.values()].map((e) => ({
        id: e.id,
        a: e.a,
        b: e.b,
        shape: e.shape,
        n: e.n ? e.n.toArray() : null,
      })),
      faces: [...this.faces.values()],
      cuts: [...this.cuts.values()].map((c) => ({
        id: c.id,
        a: c.a.toArray(),
        b: c.b.toArray(),
        shape: c.shape,
        n: c.n ? c.n.toArray() : null,
      })),
    });
  }

  restore(json) {
    const data = JSON.parse(json);
    this.clear();
    for (const [id, x, y, z] of data.vertices) this.vertices.set(id, { id, p: new THREE.Vector3(x, y, z) });
    for (const e of data.edges) {
      this.edges.set(e.id, { ...e, n: e.n ? new THREE.Vector3().fromArray(e.n) : null });
    }
    for (const f of data.faces ?? []) {
      this.faces.set(f.id, { id: f.id, loop: [...f.loop], holes: (f.holes ?? []).map((h) => [...h]) });
    }
    for (const c of data.cuts ?? []) {
      this.cuts.set(c.id, {
        ...c,
        a: new THREE.Vector3().fromArray(c.a),
        b: new THREE.Vector3().fromArray(c.b),
        n: c.n ? new THREE.Vector3().fromArray(c.n) : null,
      });
    }
    // New ids must not clash with the ones just loaded.
    for (const map of [this.vertices, this.edges, this.faces, this.cuts]) {
      for (const id of map.keys()) if (id >= nextId) nextId = id + 1;
    }
  }

  clear() {
    this.vertices.clear();
    this.edges.clear();
    this.faces.clear();
    this.cuts.clear();
  }
}

// ---- helpers ---------------------------------------------------------------

export function flipShape(shape) {
  return shape.map((s) => ({ t: 1 - s.t, o: -s.o })).reverse();
}

// Describe world points as wobble ({ t, o }) relative to the line A -> B.
export function reexpress(points, A, B, n) {
  const u = B.clone().sub(A);
  const len = u.length();
  const w = new THREE.Vector3().crossVectors(n, u);
  if (len < 1e-9 || w.lengthSq() < 1e-12) return [];
  w.normalize();
  return points.map((Q) => {
    const d = Q.clone().sub(A);
    return { t: d.dot(u) / (len * len), o: d.dot(w) / len };
  });
}

// The outline of a face and the outlines of its holes.
function rings(f) {
  return [f.loop, ...f.holes];
}

function loopHasEdge(loop, a, b) {
  const L = loop.length;
  for (let i = 0; i < L; i++) {
    const x = loop[i];
    const y = loop[(i + 1) % L];
    if ((x === a && y === b) || (x === b && y === a)) return true;
  }
  return false;
}

// Join two face outlines that share the side a-b into one outline without it.
function mergeLoops(l1, l2, a, b) {
  // Walk each outline from one end of the shared side to the other, the long way round.
  const walk = (loop, from, to) => {
    const L = loop.length;
    const i = loop.indexOf(from);
    const step = loop[(i + 1) % L] === to ? -1 : 1;
    const out = [];
    for (let k = 0, j = i; k < L; k++, j = (j + step + L) % L) out.push(loop[j]);
    return out; // starts at `from`, ends at `to`
  };
  const p1 = walk(l1, a, b); // a ... b
  const p2 = walk(l2, b, a); // b ... a
  const merged = [...p1, ...p2.slice(1, -1)];
  return new Set(merged).size === merged.length ? merged : null;
}

function loopKey(loop) {
  return [...loop].sort((x, y) => x - y).join(',');
}
