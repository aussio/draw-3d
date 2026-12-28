// Checks the layer rules in docs/architecture.md: a layer imports only from
// the rows under it, and the data layers never use the DOM or Three.js scene objects.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The layers from the bottom row up. A layer may import from any row under
// its own, and never from its own row or a row above. Files directly in src/
// (main.js and debug.js) sit above every row.
const LAYER_ROWS = [
  ['core'],
  ['doc'],
  ['format', 'mesh', 'storage'],
  ['modeling'],
  ['cut'],
  ['app'],
  ['query'],
  ['tools'],
  ['ui', 'view', 'input'],
];

// These layers are plain data and math, so they run in Node tests.
const NO_DOM_LAYERS = ['core', 'doc', 'format', 'mesh', 'modeling', 'cut'];

// The Three.js names that the no-DOM layers may import: math only.
const THREE_MATH_NAMES = [
  'Box2', 'Box3', 'Color', 'Cylindrical', 'Euler', 'Line3', 'MathUtils', 'Matrix3', 'Matrix4',
  'Plane', 'Quaternion', 'Ray', 'ShapeUtils', 'Sphere', 'Spherical', 'Triangle', 'Vector2', 'Vector3', 'Vector4',
];

// Globals that only the browser has, which the no-DOM layers must not touch.
const DOM_NAMES = [
  'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage', 'indexedDB',
  'requestAnimationFrame', 'cancelAnimationFrame', 'HTMLElement', 'HTMLCanvasElement', 'Element',
  'PointerEvent', 'KeyboardEvent', 'FileReader', 'Image', 'devicePixelRatio', 'getComputedStyle',
  'matchMedia', 'alert', 'confirm',
];

const SOURCE_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const LAYER_OF_FOLDER = new Map(LAYER_ROWS.flatMap((row, rowIndex) => row.map((layer) => [layer, rowIndex])));
const IMPORT_PATTERNS = [
  /\bimport\s+([^'"`;]*?)\s+from\s+['"]([^'"]+)['"]/g,
  /\bexport\s+([^'"`;]*?)\s+from\s+['"]([^'"]+)['"]/g,
  /\bimport\s+()['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*()['"]([^'"]+)['"]\s*\)/g,
];

// Every problem in a list of { path, text } files. Paths are relative to src/.
function findLayerProblems(files) {
  return files.flatMap((file) => {
    if (!file.path.includes('/')) return [];
    const layer = file.path.split('/')[0];
    if (!LAYER_OF_FOLDER.has(layer)) return [`${file.path}: folder ${layer}/ is not in the layer table`];
    const code = withoutComments(file.text);
    return [...importProblems(file.path, layer, code), ...domProblems(file.path, layer, code)];
  });
}

function importProblems(path, layer, code) {
  return importsIn(code).flatMap(({ names, from }) => {
    if (from.startsWith('.')) return relativeImportProblems(path, layer, from);
    return NO_DOM_LAYERS.includes(layer) ? packageImportProblems(path, names, from) : [];
  });
}

function relativeImportProblems(path, layer, from) {
  const target = join(dirname(path), from).split(sep).join('/');
  if (target.startsWith('..')) return [`${path}: imports ${from}, which is outside src/`];
  const targetLayer = target.includes('/') ? target.split('/')[0] : null;
  if (targetLayer === layer) return [];
  if (targetLayer === null || !LAYER_OF_FOLDER.has(targetLayer)) {
    return [`${path}: imports ${from}, which is above every layer`];
  }
  if (LAYER_OF_FOLDER.get(targetLayer) >= LAYER_OF_FOLDER.get(layer)) {
    return [`${path}: ${layer}/ imports ${targetLayer}/, which is not under it`];
  }
  return [];
}

function packageImportProblems(path, names, from) {
  if (from !== 'three' && !from.startsWith('three/')) return [];
  if (from !== 'three') return [`${path}: imports ${from}, which is not Three.js math`];
  if (!names.startsWith('{')) return [`${path}: imports all of three; import the math classes by name`];
  const imported = names
    .replace(/[{}]/g, '')
    .split(',')
    .map((name) => name.trim().split(/\s+as\s+/)[0])
    .filter(Boolean);
  return imported
    .filter((name) => !THREE_MATH_NAMES.includes(name))
    .map((name) => `${path}: imports ${name} from three, which is not a math class`);
}

function domProblems(path, layer, code) {
  if (!NO_DOM_LAYERS.includes(layer)) return [];
  const withoutStrings = code.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
  return DOM_NAMES.filter((name) => new RegExp(`(?<![\\w.$])${name}(?![\\w$])`).test(withoutStrings)).map(
    (name) => `${path}: uses ${name}, which only exists in the browser`,
  );
}

function importsIn(code) {
  return IMPORT_PATTERNS.flatMap((pattern) => [...code.matchAll(pattern)].map((match) => ({ names: match[1].trim(), from: match[2] })));
}

function withoutComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function sourceFiles(folder) {
  return readdirSync(folder).flatMap((name) => {
    const fullPath = join(folder, name);
    if (statSync(fullPath).isDirectory()) return sourceFiles(fullPath);
    return name.endsWith('.js') ? [fullPath] : [];
  });
}

describe('layers', () => {
  it('every file in a layer folder follows the layer rules', () => {
    const files = sourceFiles(SOURCE_FOLDER).map((fullPath) => ({
      path: relative(SOURCE_FOLDER, fullPath).split(sep).join('/'),
      text: readFileSync(fullPath, 'utf8'),
    }));
    expect(findLayerProblems(files)).toEqual([]);
  });

  it('allows imports from lower rows and from its own folder', () => {
    const files = [
      { path: 'modeling/edits.js', text: "import { curves } from '../core/curves.js';\nimport { x } from './faceFinding.js';" },
      { path: 'tools/drawTool.js', text: "import { snap } from '../query/snapping.js';\nimport { Mesh } from 'three';" },
    ];
    expect(findLayerProblems(files)).toEqual([]);
  });

  it('refuses an import from a row above', () => {
    const problems = findLayerProblems([{ path: 'core/curves.js', text: "import { x } from '../doc/shape.js';" }]);
    expect(problems).toEqual(['core/curves.js: core/ imports doc/, which is not under it']);
  });

  it('refuses an import from the same row', () => {
    const problems = findLayerProblems([{ path: 'mesh/meshing.js', text: "export { x } from '../format/sceneFormat.js';" }]);
    expect(problems).toEqual(['mesh/meshing.js: mesh/ imports format/, which is not under it']);
  });

  it('refuses an import of a file directly in src/', () => {
    const problems = findLayerProblems([{ path: 'doc/shape.js', text: "import { createDebug } from '../debug.js';" }]);
    expect(problems).toEqual(['doc/shape.js: imports ../debug.js, which is above every layer']);
  });

  it('refuses a folder that is not in the layer table', () => {
    expect(findLayerProblems([{ path: 'helpers/misc.js', text: '' }])).toEqual(['helpers/misc.js: folder helpers/ is not in the layer table']);
  });

  it('refuses Three.js scene objects and addons in the data layers', () => {
    const problems = findLayerProblems([
      { path: 'mesh/meshing.js', text: "import { Vector3, BufferGeometry } from 'three';" },
      { path: 'cut/plan.js', text: "import * as THREE from 'three';" },
      { path: 'format/sceneFormat.js', text: "import { Line2 } from 'three/addons/lines/Line2.js';" },
    ]);
    expect(problems).toEqual([
      'mesh/meshing.js: imports BufferGeometry from three, which is not a math class',
      'cut/plan.js: imports all of three; import the math classes by name',
      'format/sceneFormat.js: imports three/addons/lines/Line2.js, which is not Three.js math',
    ]);
  });

  it('refuses browser globals in the data layers, but not in comments, strings or other layers', () => {
    const problems = findLayerProblems([
      { path: 'core/settings.js', text: "const saved = localStorage.getItem('x');" },
      { path: 'doc/scene.js', text: "// the document window\nconst label = 'window';\nconst page = frame.document;" },
      { path: 'view/stage.js', text: 'const canvas = document.createElement("canvas");' },
    ]);
    expect(problems).toEqual(['core/settings.js: uses localStorage, which only exists in the browser']);
  });
});
