// The slow parts of Cut as jobs on plain data, for a worker to run. They call
// the same functions that find and apply a cut anywhere else.
import { createScene } from '../doc/scene.js';
import { cutEdit } from './apply.js';
import { planCuts } from './plan.js';

export const FIND_CUTS = 'findCuts';
export const APPLY_CUT = 'applyCut';

// Finds the cuts of one piece, as `planCuts` does. Manifold starts to load
// now. If it does not load, the next job tries again.
export function findingJobs(loadManifold) {
  let loading = null;
  function manifoldOnce() {
    loading ??= loadManifold().catch((error) => {
      loading = null;
      throw error;
    });
    return loading;
  }
  // The job that needs it reports the error.
  manifoldOnce().catch(() => {});
  return {
    [FIND_CUTS]: async ({ model, ...rest }) => planCuts({ manifold: await manifoldOnce(), scene: createScene(model), ...rest }),
  };
}

// Applies a cut plan to document data `{ model, cuts }`, and gives the
// changed data.
export const applyingJobs = Object.freeze({
  [APPLY_CUT]: ({ data, plan, cleanUp }) => {
    const scene = createScene(data.model);
    const { cuts } = data;
    cutEdit(plan, { cleanUp })(scene, cuts);
    return { model: scene.toData(), cuts };
  },
});
