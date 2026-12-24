import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STROKE_POINT_LIMIT } from '../../src/core/curves.js';
import { checkSettings } from '../../src/core/settings.js';
import { FILE_SIZE_LIMIT, checkScene, readScene, writeScene } from '../../src/format/sceneFormat.js';

const SHAPES_FOLDER = join(dirname(fileURLToPath(import.meta.url)), '../shapes');
const SHAPE_FILES = readdirSync(SHAPES_FOLDER).filter((name) => name.endsWith('.json'));

// A small valid file: one square face, one object and one cut line. Each
// error case below breaks one thing in a fresh copy of it.
function baseFile() {
  return {
    format: 'line-cube-scene',
    version: 4,
    model: {
      shapes: [
        {
          id: 's1',
          points: [[1, 0, 0, 0], [2, 1, 0, 0], [3, 1, 1, 0], [4, 0, 1, 0]],
          edges: [{ id: 5, a: 1, b: 2 }, { id: 6, a: 2, b: 3 }, { id: 7, a: 3, b: 4 }, { id: 8, a: 4, b: 1 }],
          faces: [{ id: 9, loops: [[5, 6, 7, 8]] }],
        },
      ],
      objects: [{ id: 'o2', shape: 's1' }],
    },
    view: { camera: { position: [3, 3, 3], target: [0, 0, 0] }, cuts: [{ a: [0, 0, 0], b: [1, 0, 0] }] },
  };
}

function readBroken(change) {
  const file = baseFile();
  change(file);
  return () => readScene(JSON.stringify(file));
}

// toThrow with text passes when the message holds that text anywhere. This
// pattern passes only for the whole message.
const exactly = (message) => new RegExp(`^${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

const shape = (file) => file.model.shapes[0];
const firstEdge = (file) => shape(file).edges[0];
const PATH = { type: 'path', n: [0, 0, 1], points: [[0.5, 0.1]] };
// A closed square path from point 1, for a line whose a and b are point 1.
const CLOSED_PATH = { type: 'path', n: [0, 0, 1], u: [1, 0, 0], points: [[0.5, 0], [0.5, 0.5], [0, 0.5]] };
const BUG_FOLDER = join(SHAPES_FOLDER, 'bugs');
const OLD_FILE = 'cut-did-not-work.json';

describe('readScene and writeScene on the test shapes', () => {
  it('finds the test shapes', () => {
    expect(SHAPE_FILES.length).toBeGreaterThan(0);
  });

  for (const name of SHAPE_FILES) {
    const text = readFileSync(join(SHAPES_FOLDER, name), 'utf8');

    it(`${name}: read then write gives the same bytes`, () => {
      expect(writeScene(readScene(text))).toBe(text);
    });

    it(`${name}: write then read gives the same data`, () => {
      const data = readScene(text);
      expect(readScene(writeScene(data))).toEqual(data);
      expect(checkScene(data)).toBeNull();
    });
  }
});

describe('plain scene data', () => {
  it('fills in every default on read', () => {
    const data = readScene(JSON.stringify(baseFile()));
    expect(data).toEqual({
      model: {
        nextId: 3,
        shapes: [
          {
            id: 's1',
            name: '',
            nextId: 10,
            points: [
              { id: 1, position: [0, 0, 0] },
              { id: 2, position: [1, 0, 0] },
              { id: 3, position: [1, 1, 0] },
              { id: 4, position: [0, 1, 0] },
            ],
            edges: [5, 6, 7, 8].map((id, index) => ({
              id, a: index + 1, b: (index + 1) % 4 + 1, segments: 1, smooth: false, curve: { type: 'line' }, extras: {},
            })),
            faces: [{ id: 9, loops: [[5, 6, 7, 8]], detail: 1, extras: {} }],
            extras: {},
          },
        ],
        objects: [
          { id: 'o2', name: '', shape: 's1', transform: { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, extras: {} },
        ],
        extras: {},
      },
      view: {
        camera: { position: [3, 3, 3], target: [0, 0, 0] },
        cuts: [{ a: [0, 0, 0], b: [1, 0, 0], curve: { type: 'line' } }],
        settings: {},
      },
    });
  });

  it('gives view null when the file has none, and shape null for a group', () => {
    const file = baseFile();
    delete file.view;
    file.model.objects.push({ id: 'o3', name: 'group' });
    const data = readScene(JSON.stringify(file));
    expect(data.view).toBeNull();
    expect(data.model.objects[1].shape).toBeNull();
  });

  it('keeps the file order in memory; the writer sorts', () => {
    const file = baseFile();
    shape(file).points.reverse();
    const data = readScene(JSON.stringify(file));
    expect(data.model.shapes[0].points.map((point) => point.id)).toEqual([4, 3, 2, 1]);
    expect(writeScene(data)).toBe(writeScene(readScene(JSON.stringify(baseFile()))));
  });

  it('accepts defaults written out, and the writer leaves them out', () => {
    const file = baseFile();
    Object.assign(firstEdge(file), { segments: 1, smooth: false, curve: { type: 'line' }, extras: {} });
    Object.assign(file.model.objects[0], { name: '', transform: { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
    Object.assign(shape(file), { nextId: 10, name: '' });
    Object.assign(file.view, { settings: {} });
    file.model.nextId = 3;
    expect(writeScene(readScene(JSON.stringify(file)))).toBe(writeScene(readScene(JSON.stringify(baseFile()))));
  });

  it('accepts path points that leave the line, turn back and cross', () => {
    const file = baseFile();
    firstEdge(file).curve = { ...PATH, points: [[-0.2, 0.3], [0.6, 0.3], [0.4, -0.2], [1.3, 0]] };
    expect(readScene(JSON.stringify(file)).model.shapes[0].edges[0].curve.points).toHaveLength(4);
  });

  it('accepts a closed path line, and a face whose outline is that one line', () => {
    const file = baseFile();
    shape(file).edges.push({ id: 10, a: 1, b: 1, curve: CLOSED_PATH });
    shape(file).faces.push({ id: 11, loops: [[10]] });
    const data = readScene(JSON.stringify(file));
    expect(data.model.shapes[0].edges[4].curve).toEqual(CLOSED_PATH);
    expect(readScene(writeScene(data))).toEqual(data);
  });

  it('accepts a seam: one edge twice in opposite directions', () => {
    const file = baseFile();
    shape(file).faces.push({ id: 10, loops: [[5, -5]] });
    expect(() => readScene(JSON.stringify(file))).not.toThrow();
  });
});

describe('writeScene', () => {
  it('prints the exact layout, leaves defaults out and keeps the key order', () => {
    // Keys go in backwards and with every default spelled out.
    const data = {
      view: {
        settings: { snapToGrid: false, gridSize: 1 },
        cuts: [{ curve: { type: 'line' }, b: [1, 0, 0], a: [0, 0, 0] }],
        camera: { target: [0, 0, 0], position: [3, 3, 3] },
      },
      model: {
        extras: { note: 'hi' },
        objects: [{ extras: {}, transform: { scale: [2, 2, 2], rotation: [0, 0, 0, 1], translation: [0, 0, 0] }, shape: 's1', name: 'crate', id: 'o2' }],
        shapes: [
          {
            extras: {},
            faces: [],
            edges: [{ extras: {}, curve: PATH, smooth: true, segments: 1, b: 2, a: 1, id: 3 }],
            points: [{ position: [1, 0, 0], id: 2 }, { position: [0, 0, 0], id: 1 }],
            nextId: 4,
            name: '',
            id: 's1',
          },
        ],
        nextId: 3,
      },
    };
    expect(writeScene(data)).toBe(
      [
        '{',
        '  "format": "line-cube-scene",',
        '  "version": 4,',
        '  "model": {',
        '    "shapes": [',
        '      {',
        '        "id": "s1",',
        '        "points": [',
        '          [1, 0, 0, 0],',
        '          [2, 1, 0, 0]',
        '        ],',
        '        "edges": [',
        '          {"id": 3, "a": 1, "b": 2, "smooth": true, "curve": {"type": "path", "n": [0, 0, 1], "points": [[0.5, 0.1]]}}',
        '        ]',
        '      }',
        '    ],',
        '    "objects": [',
        '      {"id": "o2", "name": "crate", "shape": "s1", "transform": {"scale": [2, 2, 2]}}',
        '    ],',
        '    "extras": {"note": "hi"}',
        '  },',
        '  "view": {',
        '    "camera": {"position": [3, 3, 3], "target": [0, 0, 0]},',
        '    "cuts": [',
        '      {"a": [0, 0, 0], "b": [1, 0, 0]}',
        '    ],',
        '    "settings": {"gridSize": 1, "snapToGrid": false}',
        '  }',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('gives the same bytes for data with or without the defaults', () => {
    const full = readScene(JSON.stringify(baseFile()));
    const bare = baseFile();
    delete bare.format;
    delete bare.version;
    bare.model.shapes[0].points = bare.model.shapes[0].points.map(([id, ...position]) => ({ id, position }));
    expect(writeScene(bare)).toBe(writeScene(full));
  });

  it('writes nextId only when it is not one more than the largest id', () => {
    const data = readScene(JSON.stringify(baseFile()));
    expect(writeScene(data)).not.toContain('nextId');
    data.model.nextId = 7;
    data.model.shapes[0].nextId = 20;
    const text = writeScene(data);
    expect(text).toContain('  "model": {\n    "nextId": 7,\n');
    expect(text).toContain('        "id": "s1",\n        "nextId": 20,\n');
    expect(readScene(text)).toEqual(data);
  });

  it('sorts lists of items with ids by the number in the id', () => {
    const data = {
      model: {
        shapes: [10, 9, 2].map((number) => ({ id: `s${number}`, points: [10, 9, 2].map((id) => ({ id, position: [id, 0, 0] })) })),
        objects: [{ id: 'o11' }, { id: 'o3' }],
      },
    };
    const read = readScene(writeScene(data));
    expect(read.model.shapes.map((item) => item.id)).toEqual(['s2', 's9', 's10']);
    expect(read.model.shapes[0].points.map((point) => point.id)).toEqual([2, 9, 10]);
    expect(read.model.objects.map((item) => item.id)).toEqual(['o3', 'o11']);
  });

  it('keeps cut lines in the order you drew them', () => {
    const cuts = [{ a: [5, 0, 0], b: [6, 0, 0] }, { a: [0, 0, 0], b: [1, 0, 0] }];
    const data = { model: {}, view: { camera: { position: [1, 1, 1], target: [0, 0, 0] }, cuts } };
    expect(readScene(writeScene(data)).view.cuts.map((cut) => cut.a)).toEqual([[5, 0, 0], [0, 0, 0]]);
  });

  it('writes -0 as 0', () => {
    const data = readScene(JSON.stringify(baseFile()));
    data.model.shapes[0].points[0].position = [-0, 0, -0];
    data.model.objects[0].transform.translation = [-0, 1, 0];
    const text = writeScene(data);
    expect(text).not.toContain('-0');
    expect(text).toContain('[1, 0, 0, 0]');
    expect(text).toContain('"translation": [0, 1, 0]');
  });

  it('writes numbers in their shortest form', () => {
    const data = readScene(JSON.stringify(baseFile()));
    data.model.shapes[0].points[0].position = [0.1 + 0.2, 1e-7, 2.5];
    expect(writeScene(data)).toContain('[1, 0.30000000000000004, 1e-7, 2.5]');
  });

  it('stops on NaN and Infinity, naming the place', () => {
    const data = readScene(JSON.stringify(baseFile()));
    data.model.shapes[0].points[1].position[0] = NaN;
    expect(() => writeScene(data)).toThrow(exactly('model.shapes[0].points[1][1]: must be a finite number, not NaN'));

    const camera = readScene(JSON.stringify(baseFile()));
    camera.view.camera.position[2] = Infinity;
    expect(() => writeScene(camera)).toThrow(exactly('view.camera.position[2]: must be a finite number, not Infinity'));

    const extras = readScene(JSON.stringify(baseFile()));
    extras.model.extras = { deep: [1, { value: -Infinity }] };
    expect(() => writeScene(extras)).toThrow(exactly('model.extras.deep[1].value: must be a finite number, not -Infinity'));
  });

  it('refuses data that the reader would refuse', () => {
    const data = readScene(JSON.stringify(baseFile()));
    data.model.shapes[0].faces[0].uv = { type: 'patch' };
    expect(() => writeScene(data)).toThrow(exactly('model.shapes[0].faces[0].uv: not supported yet'));
    delete data.model.shapes[0].faces[0].uv;
    data.model.shapes[0].edges[0].colour = 'red';
    expect(() => writeScene(data)).toThrow(exactly('model.shapes[0].edges[0].colour: unknown key; keys of your own go in extras'));
  });
});

describe('checkScene', () => {
  it('gives null for good data and the first problem for bad data', () => {
    const data = readScene(JSON.stringify(baseFile()));
    expect(checkScene(data)).toBeNull();
    data.model.shapes[0].edges[2].b = 57;
    expect(checkScene(data)).toBe('model.shapes[0].edges[2].b: point 57 does not exist');
  });

  it('wants points as { id, position }', () => {
    const data = readScene(JSON.stringify(baseFile()));
    data.model.shapes[0].points[0] = [1, 0, 0, 0];
    expect(checkScene(data)).toBe('model.shapes[0].points[0]: must be { id, position: [x, y, z] }');
  });
});

describe('extras', () => {
  it('keeps extras on every item as they are, and writes their keys sorted', () => {
    const extras = { zeta: [3, 'b', null, { y: true, x: 1.5 }], alpha: { nested: { deeper: 'é' } }, '': 0 };
    const file = baseFile();
    for (const item of [file.model, shape(file), firstEdge(file), shape(file).faces[0], file.model.objects[0]]) item.extras = extras;
    const data = readScene(JSON.stringify(file));
    for (const item of [data.model, data.model.shapes[0], data.model.shapes[0].edges[0], data.model.shapes[0].faces[0], data.model.objects[0]]) {
      expect(item.extras).toEqual(extras);
    }
    const text = writeScene(data);
    expect(text).toContain('"extras": {"": 0, "alpha": {"nested": {"deeper": "é"}}, "zeta": [3, "b", null, {"x": 1.5, "y": true}]}');
    expect(writeScene(readScene(text))).toBe(text);
  });

  it('allows any key inside extras', () => {
    const file = baseFile();
    file.model.extras = { materials: 'not ours', uv: 1 };
    expect(readScene(JSON.stringify(file)).model.extras).toEqual({ materials: 'not ours', uv: 1 });
  });
});

describe('view settings', () => {
  // The reader keeps settings as they are. The app tests them against the
  // settings table when it opens the file and drops the bad ones, so a bug
  // file still shows what the user had.
  it('keeps settings with bad values, and the settings check drops them', () => {
    const settings = { gridSize: 3, madeUpSetting: true, snapDistance: 'far', tool: 'cut' };
    const file = baseFile();
    file.view.settings = settings;
    const data = readScene(JSON.stringify(file));
    expect(data.view.settings).toEqual(settings);
    expect(checkSettings(data.view.settings)).toEqual({ tool: 'cut' });
    expect(writeScene(data)).toContain('"settings": {"gridSize": 3, "madeUpSetting": true, "snapDistance": "far", "tool": "cut"}');
  });

  it('still wants settings to be an object of finite values', () => {
    expect(readBroken((file) => (file.view.settings = [1]))).toThrow(exactly('view.settings: must be an object'));
  });
});

describe('readScene refuses', () => {
  it('text that is not JSON, or not an object', () => {
    expect(() => readScene('{"format": ')).toThrow(/^file: is not valid JSON \(/);
    expect(() => readScene('[]')).toThrow(exactly('file: must be an object'));
  });

  it('a file over 64 MB', () => {
    const text = JSON.stringify(baseFile());
    const padded = text.slice(0, -1) + ' '.repeat(FILE_SIZE_LIMIT - text.length + 1) + '}';
    expect(() => readScene(padded)).toThrow(exactly(`file: is ${FILE_SIZE_LIMIT + 1} bytes, over the 64 MB limit`));
  });

  it('a file of another format or version', () => {
    expect(readBroken((file) => delete file.format)).toThrow(exactly('format: is missing'));
    expect(readBroken((file) => (file.format = 'other'))).toThrow(exactly('format: must be "line-cube-scene", not "other"'));
    expect(readBroken((file) => (file.version = 2))).toThrow(exactly('version: must be 4, not 2'));
    expect(readBroken((file) => (file.version = 5))).toThrow(exactly('version: must be 4, not 5'));
    expect(readBroken((file) => (file.version = '4'))).toThrow(exactly('version: must be 4, not "4"'));
  });

  it('keys that the version does not know, outside extras', () => {
    const message = 'unknown key; keys of your own go in extras';
    expect(readBroken((file) => (file.animations = []))).toThrow(exactly(`animations: ${message}`));
    expect(readBroken((file) => (file.model.animations = []))).toThrow(exactly(`model.animations: ${message}`));
    expect(readBroken((file) => (shape(file).poses = []))).toThrow(exactly(`model.shapes[0].poses: ${message}`));
    expect(readBroken((file) => (firstEdge(file).segmnets = 2))).toThrow(exactly(`model.shapes[0].edges[0].segmnets: ${message}`));
    expect(readBroken((file) => (firstEdge(file).curve = { type: 'line', n: [0, 0, 1] }))).toThrow(exactly(`model.shapes[0].edges[0].curve.n: ${message}`));
    expect(readBroken((file) => (file.model.objects[0].skin = 1))).toThrow(exactly(`model.objects[0].skin: ${message}`));
    expect(readBroken((file) => (file.view.camera.fov = 50))).toThrow(exactly(`view.camera.fov: ${message}`));
    expect(readBroken((file) => (file.view.cuts[0].id = 1))).toThrow(exactly(`view.cuts[0].id: ${message}`));
  });

  it('materials, images, uv, backMaterial, material and parent, until their feature lands', () => {
    expect(readBroken((file) => (file.model.materials = []))).toThrow(exactly('model.materials: not supported yet'));
    expect(readBroken((file) => (file.model.images = []))).toThrow(exactly('model.images: not supported yet'));
    expect(readBroken((file) => (shape(file).faces[0].material = 'm3'))).toThrow(exactly('model.shapes[0].faces[0].material: not supported yet'));
    expect(readBroken((file) => (shape(file).faces[0].backMaterial = 'm3'))).toThrow(exactly('model.shapes[0].faces[0].backMaterial: not supported yet'));
    expect(readBroken((file) => (shape(file).faces[0].uv = { type: 'patch' }))).toThrow(exactly('model.shapes[0].faces[0].uv: not supported yet'));
    expect(readBroken((file) => (file.model.objects[0].parent = 'o3'))).toThrow(exactly('model.objects[0].parent: not supported yet'));
  });

  it('missing keys and values of the wrong kind', () => {
    expect(readBroken((file) => delete file.model)).toThrow(exactly('model: is missing'));
    expect(readBroken((file) => delete firstEdge(file).a)).toThrow(exactly('model.shapes[0].edges[0].a: is missing'));
    expect(readBroken((file) => delete shape(file).faces[0].loops)).toThrow(exactly('model.shapes[0].faces[0].loops: is missing'));
    expect(readBroken((file) => delete file.view.camera)).toThrow(exactly('view.camera: is missing'));
    expect(readBroken((file) => delete shape(file).id)).toThrow(exactly('model.shapes[0].id: is missing'));
    expect(readBroken((file) => (shape(file).edges = {}))).toThrow(exactly('model.shapes[0].edges: must be a list'));
    expect(readBroken((file) => (shape(file).edges[1] = 6))).toThrow(exactly('model.shapes[0].edges[1]: must be an object'));
    expect(readBroken((file) => (shape(file).points[2] = { id: 3 }))).toThrow(exactly('model.shapes[0].points[2]: must be [id, x, y, z]'));
    expect(readBroken((file) => (shape(file).points[2] = [3, 1, 1]))).toThrow(exactly('model.shapes[0].points[2]: must be [id, x, y, z]'));
    expect(readBroken((file) => (firstEdge(file).smooth = 'yes'))).toThrow(exactly('model.shapes[0].edges[0].smooth: must be true or false'));
    expect(readBroken((file) => (file.model.objects[0].name = 5))).toThrow(exactly('model.objects[0].name: must be text'));
    expect(readBroken((file) => (shape(file).extras = []))).toThrow(exactly('model.shapes[0].extras: must be an object'));
    expect(readBroken((file) => (file.model.objects[0].transform = { translation: [1, 2] }))).toThrow(exactly('model.objects[0].transform.translation: must be a list of 3 numbers'));
    expect(readBroken((file) => (file.view.camera.target = [0, 'up', 0]))).toThrow(exactly('view.camera.target[1]: must be a number'));
  });

  it('ids that are not whole numbers from 1 to 2147483647, and string ids with a wrong kind letter', () => {
    const local = 'must be a whole number from 1 to 2147483647';
    expect(readBroken((file) => (shape(file).points[0][0] = 0))).toThrow(exactly(`model.shapes[0].points[0][0]: ${local}`));
    expect(readBroken((file) => (firstEdge(file).id = 2147483648))).toThrow(exactly(`model.shapes[0].edges[0].id: ${local}`));
    expect(readBroken((file) => (firstEdge(file).id = 1.5))).toThrow(exactly(`model.shapes[0].edges[0].id: ${local}`));
    expect(readBroken((file) => (firstEdge(file).a = '1'))).toThrow(exactly(`model.shapes[0].edges[0].a: ${local}`));
    expect(readBroken((file) => (shape(file).faces[0].id = -9))).toThrow(exactly(`model.shapes[0].faces[0].id: ${local}`));
    const objectId = 'must be "o" and a whole number from 1 to 2147483647, such as "o1"';
    const shapeId = 'must be "s" and a whole number from 1 to 2147483647, such as "s1"';
    expect(readBroken((file) => (file.model.objects[0].id = 's2'))).toThrow(exactly(`model.objects[0].id: ${objectId}`));
    expect(readBroken((file) => (file.model.objects[0].id = 2))).toThrow(exactly(`model.objects[0].id: ${objectId}`));
    expect(readBroken((file) => (file.model.objects[0].id = 'o2147483648'))).toThrow(exactly(`model.objects[0].id: ${objectId}`));
    expect(readBroken((file) => (shape(file).id = 's01'))).toThrow(exactly(`model.shapes[0].id: ${shapeId}`));
    expect(readBroken((file) => (file.model.objects[0].shape = 'o2'))).toThrow(exactly(`model.objects[0].shape: ${shapeId}`));
  });

  it('duplicate ids, including across kinds that share a counter', () => {
    expect(readBroken((file) => (shape(file).points[3][0] = 1))).toThrow(exactly('model.shapes[0].points[3][0]: id 1 is already used at model.shapes[0].points[0][0]'));
    expect(readBroken((file) => (shape(file).edges[1].id = 2))).toThrow(exactly('model.shapes[0].edges[1].id: id 2 is already used at model.shapes[0].points[1][0]'));
    expect(readBroken((file) => (shape(file).faces[0].id = 5))).toThrow(exactly('model.shapes[0].faces[0].id: id 5 is already used at model.shapes[0].edges[0].id'));
    expect(readBroken((file) => (file.model.objects[0].id = 'o1'))).toThrow(exactly('model.objects[0].id: id o1 has the same number as s1 at model.shapes[0].id, and ids share one counter'));
    expect(readBroken((file) => file.model.objects.push({ id: 'o2' }))).toThrow(exactly('model.objects[1].id: id o2 is already used at model.objects[0].id'));
  });

  it('a nextId that is not above every id in use', () => {
    expect(readBroken((file) => (shape(file).nextId = 9))).toThrow(exactly('model.shapes[0].nextId: must be above the largest id in use, 9'));
    expect(readBroken((file) => (file.model.nextId = 2))).toThrow(exactly('model.nextId: must be above the largest id in use, 2'));
    expect(readBroken((file) => (file.model.nextId = 0))).toThrow(exactly('model.nextId: must be a whole number from 1 to 2147483648'));
  });

  it('links to missing ids', () => {
    expect(readBroken((file) => (shape(file).edges[1].b = 57))).toThrow(exactly('model.shapes[0].edges[1].b: point 57 does not exist'));
    expect(readBroken((file) => (firstEdge(file).a = 9))).toThrow(exactly('model.shapes[0].edges[0].a: point 9 does not exist'));
    expect(readBroken((file) => (file.model.objects[0].shape = 's9'))).toThrow(exactly('model.objects[0].shape: shape s9 does not exist'));
    expect(readBroken((file) => (shape(file).faces[0].loops = [[5, 6, 99, 8]]))).toThrow(exactly('model.shapes[0].faces[0].loops[0][2]: edge 99 does not exist'));
  });

  it('loops that do not connect, use an edge twice the same way, or are empty', () => {
    const loops = (value) => (file) => (shape(file).faces[0].loops = value);
    expect(readBroken(loops([[5, 7, 6, 8]]))).toThrow(exactly('model.shapes[0].faces[0].loops[0][1]: starts at point 3, but the entry before it ends at point 2'));
    expect(readBroken(loops([[-5, -6, -7, -8]]))).toThrow(exactly('model.shapes[0].faces[0].loops[0][0]: starts at point 2, but the entry before it ends at point 4'));
    expect(readBroken(loops([[5]]))).toThrow(exactly('model.shapes[0].faces[0].loops[0][0]: starts at point 1, but the entry before it ends at point 2'));
    expect(readBroken(loops([[5, 6, 7, 8, 5]]))).toThrow(exactly('model.shapes[0].faces[0].loops[0][4]: uses edge 5 in the same direction as entry 0'));
    expect(readBroken(loops([[5, 6, 7, 8], []]))).toThrow(exactly('model.shapes[0].faces[0].loops[1]: must not be an empty loop'));
    expect(readBroken(loops([]))).toThrow(exactly('model.shapes[0].faces[0].loops: must be a list with at least one loop'));
    expect(readBroken(loops([[5, 6, 0, 8]]))).toThrow(exactly('model.shapes[0].faces[0].loops[0][2]: must be an edge id, or a negative edge id for the edge run from b to a'));
  });

  it('a closed edge whose curve type does not allow it', () => {
    expect(readBroken((file) => (firstEdge(file).b = 1))).toThrow(exactly('model.shapes[0].edges[0].b: ends where the line starts, and a line curve cannot be closed'));
    expect(readBroken((file) => (file.view.cuts[0].b = [0, 0, 0]))).toThrow(exactly('view.cuts[0].b: ends where the line starts, and a line curve cannot be closed'));
  });

  it('a closed path without u, or with too few points', () => {
    const closed = (curve) => (file) => Object.assign(firstEdge(file), { b: 1, curve });
    expect(readBroken(closed(PATH))).toThrow(exactly('model.shapes[0].edges[0].curve.u: is missing, and a closed line needs it'));
    expect(readBroken(closed({ ...CLOSED_PATH, u: [0, 0, 1] }))).toThrow(exactly('model.shapes[0].edges[0].curve.u: must not be parallel to n'));
    expect(readBroken(closed({ ...CLOSED_PATH, points: [[0.5, 0]] }))).toThrow(exactly('model.shapes[0].edges[0].curve.points: must be a list with at least 2 points'));
    expect(readBroken((file) => (firstEdge(file).curve = CLOSED_PATH))).toThrow(exactly('model.shapes[0].edges[0].curve.u: only a closed line has u'));
  });

  it('path points that are not pairs of numbers', () => {
    const points = (value) => (file) => (firstEdge(file).curve = { ...PATH, points: value });
    expect(readBroken(points([[0.5, 0.1], [0.4]]))).toThrow(exactly('model.shapes[0].edges[0].curve.points[1]: must be two numbers'));
    expect(readBroken(points([]))).toThrow(exactly('model.shapes[0].edges[0].curve.points: must be a list with at least 1 point'));
  });

  it('a path normal of zero length, or parallel to its line', () => {
    expect(readBroken((file) => (firstEdge(file).curve = { ...PATH, n: [0, 0, 0] }))).toThrow(exactly('model.shapes[0].edges[0].curve.n: must not have zero length'));
    expect(readBroken((file) => (firstEdge(file).curve = { ...PATH, n: [1, 0, 0] }))).toThrow(exactly('model.shapes[0].edges[0].curve.n: must not be parallel to its line'));
    expect(readBroken((file) => (file.view.cuts[0].curve = { ...PATH, n: [-1, 0, 0] }))).toThrow(exactly('view.cuts[0].curve.n: must not be parallel to its line'));
  });

  it('a curve type that the version does not know', () => {
    expect(readBroken((file) => (firstEdge(file).curve = { type: 'arc' }))).toThrow(exactly('model.shapes[0].edges[0].curve.type: unknown curve type "arc"'));
    expect(readBroken((file) => (firstEdge(file).curve = {}))).toThrow(exactly('model.shapes[0].edges[0].curve.type: is missing'));
    expect(readBroken((file) => (firstEdge(file).curve = { type: 'path', n: [0, 0, 1] }))).toThrow(exactly('model.shapes[0].edges[0].curve.points: is missing'));
    expect(readBroken((file) => (firstEdge(file).curve = { ...PATH, type: 'stroke' }))).toThrow(exactly('model.shapes[0].edges[0].curve.type: unknown curve type "stroke"'));
  });

  it('a transform rotation that is not a unit quaternion, or has w below 0', () => {
    const rotation = (value) => (file) => (file.model.objects[0].transform = { rotation: value });
    expect(readBroken(rotation([0, 0, 0, 2]))).toThrow(exactly('model.objects[0].transform.rotation: must be a unit quaternion [x, y, z, w]'));
    expect(readBroken(rotation([0, 0, 0, -1]))).toThrow(exactly('model.objects[0].transform.rotation: w must not be below 0'));
    expect(readBroken(rotation([0, 0, 1]))).toThrow(exactly('model.objects[0].transform.rotation: must be a list of 4 numbers'));
    const turned = baseFile();
    turned.model.objects[0].transform = { rotation: [0, 0.7071, 0, 0.7071] };
    expect(() => readScene(JSON.stringify(turned))).not.toThrow();
  });

  it('a scale with values that are not equal, or not above 0', () => {
    const scale = (value) => (file) => (file.model.objects[0].transform = { scale: value });
    expect(readBroken(scale([1, 2, 1]))).toThrow(exactly('model.objects[0].transform.scale: the three values must be equal'));
    expect(readBroken(scale([0, 0, 0]))).toThrow(exactly('model.objects[0].transform.scale: must be above 0'));
    expect(readBroken(scale([-1, -1, -1]))).toThrow(exactly('model.objects[0].transform.scale: must be above 0'));
  });

  it('NaN and Infinity, including 1e400 in the text', () => {
    const text = JSON.stringify(baseFile());
    const withPoint = text.replace('[2,1,0,0]', '[2,1e400,0,0]');
    expect(() => readScene(withPoint)).toThrow(exactly('model.shapes[0].points[1][1]: must be a finite number, not Infinity'));
    const withCamera = text.replace('"position":[3,3,3]', '"position":[3,-1e400,3]');
    expect(() => readScene(withCamera)).toThrow(exactly('view.camera.position[1]: must be a finite number, not -Infinity'));
    const withExtras = text.replace('"objects":', '"extras":{"big":[1e400]},"objects":');
    expect(() => readScene(withExtras)).toThrow(exactly('model.extras.big[0]: must be a finite number, not Infinity'));
    const withPath = text.replace('{"id":5,"a":1,"b":2}', '{"id":5,"a":1,"b":2,"curve":{"type":"path","n":[0,0,1],"points":[[0.5,1e400]]}}');
    expect(() => readScene(withPath)).toThrow(exactly('model.shapes[0].edges[0].curve.points[0][1]: must be a finite number, not Infinity'));
  });

  it('values over the limits', () => {
    expect(readBroken((file) => (shape(file).points[2][2] = 10001))).toThrow(exactly('model.shapes[0].points[2][2]: 10001 is over 10000 meters from the origin'));
    expect(readBroken((file) => (file.view.cuts[0].a = [-20000, 0, 0]))).toThrow(exactly('view.cuts[0].a[0]: -20000 is over 10000 meters from the origin'));
    expect(readBroken((file) => (firstEdge(file).segments = 257))).toThrow(exactly('model.shapes[0].edges[0].segments: must be a whole number from 1 to 256'));
    expect(readBroken((file) => (firstEdge(file).segments = 0))).toThrow(exactly('model.shapes[0].edges[0].segments: must be a whole number from 1 to 256'));
    expect(readBroken((file) => (shape(file).faces[0].detail = 257))).toThrow(exactly('model.shapes[0].faces[0].detail: must be a whole number from 1 to 256'));
    const tooMany = Array.from({ length: STROKE_POINT_LIMIT + 1 }, (unused, index) => [(index + 1) / (STROKE_POINT_LIMIT + 2), 0]);
    expect(readBroken((file) => (firstEdge(file).curve = { ...PATH, points: tooMany }))).toThrow(exactly('model.shapes[0].edges[0].curve.points: must hold at most 1024 points'));
  });

  it('accepts values right at the limits', () => {
    const file = baseFile();
    shape(file).points[2][2] = 10000;
    firstEdge(file).segments = 256;
    shape(file).faces[0].detail = 256;
    expect(() => readScene(JSON.stringify(file))).not.toThrow();
  });
});

describe('version 3 files', () => {
  // Builds the old text of the small file: version 3, with a stroke on an
  // edge and on a cut line.
  function oldText() {
    const file = baseFile();
    file.version = 3;
    firstEdge(file).curve = { ...PATH, type: 'stroke' };
    file.view.cuts[0].curve = { ...PATH, type: 'stroke' };
    return JSON.stringify(file);
  }

  it('open as version 4, with each stroke as a path of the same numbers', () => {
    const data = readScene(oldText());
    expect(data.model.shapes[0].edges[0].curve).toEqual(PATH);
    expect(data.view.cuts[0].curve).toEqual(PATH);
    const text = writeScene(data);
    expect(text).toContain('  "version": 4,');
    expect(text).not.toContain('stroke');
  });

  it('save as version 4, and that file opens to the same data', () => {
    const data = readScene(oldText());
    expect(readScene(writeScene(data))).toEqual(data);
  });

  it('still refuse what version 3 refused', () => {
    const file = JSON.parse(oldText());
    firstEdge(file).b = 1;
    expect(() => readScene(JSON.stringify(file))).toThrow(/^model\.shapes\[0\]\.edges\[0\]\./);
  });

  it('include a saved bug file, which opens and saves as version 4', () => {
    const text = readFileSync(join(BUG_FOLDER, OLD_FILE), 'utf8');
    expect(JSON.parse(text).version).toBe(3);
    expect(text).toContain('"stroke"');
    const data = readScene(text);
    const types = data.model.shapes.flatMap((item) => item.edges.map((edge) => edge.curve.type));
    expect(types).toContain('path');
    expect(types).not.toContain('stroke');
    const saved = writeScene(data);
    expect(saved).toContain('  "version": 4,');
    expect(readScene(saved)).toEqual(data);
  });
});
