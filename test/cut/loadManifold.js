import Module from 'manifold-3d';

// Manifold, loaded the way plain Node loads it, with no file locator.
export async function loadManifold() {
  const wasm = await Module();
  wasm.setup();
  return wasm;
}
