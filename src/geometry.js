import * as THREE from 'three';

// Resample a polyline to n+1 points spaced evenly along its length.
export function resample(pts, n) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const total = cum[cum.length - 1];
  const out = [];
  let seg = 1;
  for (let i = 0; i <= n; i++) {
    const target = (total * i) / n;
    while (seg < pts.length - 1 && cum[seg] < target) seg++;
    const span = cum[seg] - cum[seg - 1] || 1;
    const k = Math.min(1, Math.max(0, (target - cum[seg - 1]) / span));
    out.push(pts[seg - 1].clone().lerp(pts[seg], k));
  }
  return out;
}

// A 4-sided face whose sides can be wobbly and that does not need to be flat.
// It uses a "Coons patch": a smooth surface stretched between four curves.
function quadGeometry(model, loop, wobble, N) {
  const [v0, v1, v2, v3] = loop;
  const bottom = resample(model.orientedPoints(v0, v1, wobble), N); // u direction
  const top = resample(model.orientedPoints(v3, v2, wobble), N);
  const left = resample(model.orientedPoints(v0, v3, wobble), N); // v direction
  const right = resample(model.orientedPoints(v1, v2, wobble), N);
  const P00 = model.pos(v0), P10 = model.pos(v1), P01 = model.pos(v3), P11 = model.pos(v2);

  const positions = [];
  const p = new THREE.Vector3();
  for (let j = 0; j <= N; j++) {
    const v = j / N;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      p.set(0, 0, 0)
        .addScaledVector(bottom[i], 1 - v)
        .addScaledVector(top[i], v)
        .addScaledVector(left[j], 1 - u)
        .addScaledVector(right[j], u)
        .addScaledVector(P00, -(1 - u) * (1 - v))
        .addScaledVector(P10, -u * (1 - v))
        .addScaledVector(P01, -(1 - u) * v)
        .addScaledVector(P11, -u * v);
      positions.push(p.x, p.y, p.z);
    }
  }
  const index = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
      index.push(a, b, d, a, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  return g;
}

// A 3-sided face: a fan of triangles from the middle to the outline.
function triGeometry(model, loop, wobble) {
  const [a, b, c] = loop;
  const ring = [
    ...model.orientedPoints(a, b, wobble).slice(0, -1),
    ...model.orientedPoints(b, c, wobble).slice(0, -1),
    ...model.orientedPoints(c, a, wobble).slice(0, -1),
  ];
  const center = ring.reduce((acc, q) => acc.add(q), new THREE.Vector3()).divideScalar(ring.length);
  const positions = [center.x, center.y, center.z];
  for (const q of ring) positions.push(q.x, q.y, q.z);
  const index = [];
  for (let i = 0; i < ring.length; i++) index.push(0, 1 + i, 1 + ((i + 1) % ring.length));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  return g;
}

// A face with 5 or more corners (for example the L left after a cut), or a
// face with holes. The outline is laid flat on its best-fit plane and filled
// with triangles.
function polygonGeometry(model, loop, wobble, holes = []) {
  const ringOf = (ids) => {
    const ring = [];
    for (let i = 0; i < ids.length; i++) {
      ring.push(...model.orientedPoints(ids[i], ids[(i + 1) % ids.length], wobble).slice(0, -1));
    }
    return ring;
  };
  const outer = ringOf(loop);
  const inner = holes.map(ringOf);
  // Newell's method: the average direction the outline faces.
  const normal = new THREE.Vector3();
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    normal.x += (a.y - b.y) * (a.z + b.z);
    normal.y += (a.z - b.z) * (a.x + b.x);
    normal.z += (a.x - b.x) * (a.y + b.y);
  }
  normal.normalize();
  const u = new THREE.Vector3().crossVectors(Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0), normal).normalize();
  const v = new THREE.Vector3().crossVectors(normal, u);
  const flat = (ring) => ring.map((q) => new THREE.Vector2(q.dot(u), q.dot(v)));
  const tris = THREE.ShapeUtils.triangulateShape(flat(outer), inner.map(flat));
  const positions = [outer, ...inner].flat().flatMap((q) => [q.x, q.y, q.z]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(tris.flat());
  return g;
}

export function faceGeometry(model, loop, wobble, N = 16, holes = []) {
  const g = holes.length
    ? polygonGeometry(model, loop, wobble, holes)
    : loop.length === 4
      ? quadGeometry(model, loop, wobble, N)
      : loop.length === 3
        ? triGeometry(model, loop, wobble)
        : polygonGeometry(model, loop, wobble);
  g.computeVertexNormals();
  return g;
}
