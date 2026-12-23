import { defineConfig } from 'vite';

// Use relative paths for built files so the app works when it is served
// from a sub-folder, such as https://aussio.github.io/draw-3d/.
export default defineConfig({
  base: './',
  // Vitest reads this. Only the repo's own test folder, so helper worktrees
  // under .claude/ never run as part of the main checkout's tests.
  test: {
    include: ['test/**/*.test.js'],
  },
});
