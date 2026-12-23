async () => {
  const { model, rebuild, findCutPlans, applyCut, camera, controls } = window.lineCube;
  const { cutReady } = await import('/src/cut.js');
  await cutReady;
  const V3 = camera.position.constructor;
  const v = (x, y, z) => new V3(x, y, z);
  const axes = [v(1, 0, 0), v(0, 1, 0), v(0, 0, 1)];
  const wob = (u, amp) => {
    const n = [...axes].sort((A, B) => Math.abs(A.dot(u)) - Math.abs(B.dot(u)))[0];
    const shape = [];
    const phase = 1.3, freq = 1.7;
    for (let k = 1; k < 16; k++) { const t = k / 16; shape.push({ t, o: amp * Math.sin(t * Math.PI) * Math.sin(t * Math.PI * freq + phase) }); }
    return { shape, n };
  };
  model.clear();
  const ids = [];
  for (let i = 0; i < 8; i++) ids.push(model.addVertex(v((i & 1) * 2 - 1, ((i >> 1) & 1) * 2, ((i >> 2) & 1) * 2 - 1)));
  for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) {
    const j = i | bit; if (j === i) continue;
    const u = model.pos(ids[j]).clone().sub(model.pos(ids[i])).normalize();
    const { shape, n } = wob(u, 0.04);
    model.addEdge(ids[i], ids[j], shape, n);
  }
  model.detectAllFaces();
  const cutWob = (a, b, n) => ({ shape: [{ t: 0.3, o: 0.03 }, { t: 0.5, o: 0.05 }, { t: 0.7, o: 0.02 }], n });
  const addCut = (a, b, n) => { const w = cutWob(a, b, n); model.addCut(a, b, w.shape, w.n); };
  const out = {};
  // 1. Notch out of the lower front right: x 0..1, y 0..1, from the front (z = 1) to z = 0.
  addCut(v(0, 0, 1), v(0, 1, 1), axes[2]);
  addCut(v(0, 1, 1), v(1, 1, 1), axes[2]);
  addCut(v(1, 0.5, 1), v(1, 0.5, 0), axes[0]);
  let found = findCutPlans(model);
  out.notch = { plans: found.plans.length, problem: found.problem };
  applyCut(model, found.plans[0]);
  out.afterNotch = `${model.vertices.size} points, ${model.edges.size} lines, ${model.faces.size} faces`;
  // 2. A square on the back wall of the notch (z = 0).
  addCut(v(0.25, 0.25, 0), v(0.25, 0.75, 0), axes[2]);
  addCut(v(0.25, 0.75, 0), v(0.75, 0.75, 0), axes[2]);
  addCut(v(0.75, 0.75, 0), v(0.75, 0.25, 0), axes[2]);
  addCut(v(0.75, 0.25, 0), v(0.25, 0.25, 0), axes[2]);
  found = findCutPlans(model);
  out.square = { plans: found.plans.length, problem: found.problem };
  if (found.plans.length) {
    const pos = found.plans[0].positions;
    let vol = 0;
    const box = { min: [9, 9, 9], max: [-9, -9, -9] };
    for (let i = 0; i < pos.length; i += 9) {
      const a = v(pos[i], pos[i + 1], pos[i + 2]), b = v(pos[i + 3], pos[i + 4], pos[i + 5]), c = v(pos[i + 6], pos[i + 7], pos[i + 8]);
      vol += a.dot(b.clone().cross(c)) / 6;
    }
    for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { box.min[k] = Math.min(box.min[k], pos[i + k]); box.max[k] = Math.max(box.max[k], pos[i + k]); }
    out.straightVolume = +Math.abs(vol).toFixed(4); // expect 0.5 * 0.5 * 1 = 0.25
    out.straightBox = box;
  }
  document.querySelector('[data-value="cut"]').click();
  rebuild();
  camera.position.set(0.6, 0.7, 5.5);
  controls.target.set(0.4, 0.9, 0);
  controls.update();
  return out;
}
