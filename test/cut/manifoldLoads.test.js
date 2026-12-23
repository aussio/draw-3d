// Manifold is a WebAssembly library. This checks that it loads and works
// under Vitest in Node, which every other cut/ test needs.
import { expect, it } from 'vitest';
import { loadManifold } from './cutHelpers.js';

const BIG_SIZE = 1;
const SMALL_SIZE = 0.5;
const VOLUME_DIGITS = 9;

it('loads Manifold and cuts a small cube out of a big one', async () => {
  const manifold = await loadManifold();
  const big = manifold.Manifold.cube([BIG_SIZE, BIG_SIZE, BIG_SIZE]);
  const small = manifold.Manifold.cube([SMALL_SIZE, SMALL_SIZE, SMALL_SIZE]);
  const result = big.subtract(small);
  expect(result.volume()).toBeCloseTo(BIG_SIZE ** 3 - SMALL_SIZE ** 3, VOLUME_DIGITS);
  for (const solid of [big, small, result]) solid.delete();
});
