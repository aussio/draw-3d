// The worker that finds cut plans. It loads Manifold, the solid math library
// that finding needs, from the address the build gives it.
import Module from 'manifold-3d';
import manifoldWasmUrl from 'manifold-3d/manifold.wasm?url';
import { serveJobs } from './app/workerJobs.js';
import { findingJobs } from './cut/cutJobs.js';

async function loadManifold() {
  const wasm = await Module({ locateFile: () => manifoldWasmUrl });
  wasm.setup();
  return wasm;
}

serveJobs(globalThis, findingJobs(loadManifold));
