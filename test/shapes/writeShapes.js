// Writes every test shape from buildShapes.js into test/shapes/ as a version
// 3 file. Run it with `node test/shapes/writeShapes.js` after a change to the
// builders or to the writer.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeScene } from '../../src/format/sceneFormat.js';
import { buildTestShapes } from './buildShapes.js';

const SHAPES_FOLDER = dirname(fileURLToPath(import.meta.url));

for (const [fileName, data] of Object.entries(buildTestShapes())) {
  writeFileSync(join(SHAPES_FOLDER, fileName), writeScene(data));
  console.log(`wrote test/shapes/${fileName}`);
}
