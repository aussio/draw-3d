// The library panel's plain logic: the save frame square, tile names, the
// search, where a new tile lands, and the tile list's actions on a real
// document and session with a library in memory.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { createFileActions } from '../../src/app/fileActions.js';
import { createSession } from '../../src/app/session.js';
import { readScene } from '../../src/format/sceneFormat.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { besideOffset, createTileList, defaultTileName, saveFrameSquare, tilesMatching, worldBox } from '../../src/ui/libraryPanel.js';
import { shapeFileText, sceneFromFile } from '../doc/shapeChecks.js';
import { memoryFileIO, memoryLibrary, memoryStorage } from '../app/fakes.js';
import { errorText } from '../../src/core/statusText.js';

const THUMB = 'data:image/jpeg;base64,AAAA';
const SAVE_TIME = new Date(2026, 11, 23, 14, 5);
// The box test shape fills the cube from 0 to 1 m, so a copy of it lands
// 2 m to the right: past its right side by the 1 m gap, in whole meters.
const BOX_BESIDE_OFFSET = [2, 0, 0];
const FAR_AWAY = 10;

function setUp() {
  const document = createDocument();
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document });
  const library = memoryLibrary();
  const fileActions = createFileActions({ document, session, fileIO: memoryFileIO(), library, now: () => SAVE_TIME });
  const tileList = createTileList({ library, fileActions, document, session });
  return { document, session, library, fileActions, tileList };
}

const tileNamed = (name) => ({ name });

describe('saveFrameSquare', () => {
  it('is half the shorter side, centered and raised above the middle', () => {
    expect(saveFrameSquare({ width: 1000, height: 800 })).toEqual({ x: 300, y: 176, size: 400 });
  });

  it('never gets smaller than the smallest frame', () => {
    expect(saveFrameSquare({ width: 200, height: 100 }).size).toBe(160);
  });
});

describe('tile names and search', () => {
  it('the default name counts past the tiles and skips names in use, in any case', () => {
    expect(defaultTileName([])).toBe('Shape 1');
    expect(defaultTileName([tileNamed('Chair'), tileNamed('shape 3')])).toBe('Shape 4');
  });

  it('the search matches part of a name in any case', () => {
    const tiles = [tileNamed('Chair'), tileNamed('Table'), tileNamed('High chair')];
    expect(tilesMatching(tiles, ' CHAIR ').map((tile) => tile.name)).toEqual(['Chair', 'High chair']);
    expect(tilesMatching(tiles, '')).toHaveLength(3);
  });
});

describe('where a tile lands', () => {
  it('the world box holds every point of every object, and an empty scene has none', () => {
    expect(worldBox(sceneFromFile('box.json'))).toEqual({ min: [0, 0, 0], max: [1, 1, 1] });
    expect(worldBox(createDocument().scene)).toBeNull();
  });

  it('a tile that would overlap goes to the right by whole meters', () => {
    const box = worldBox(sceneFromFile('box.json'));
    expect(besideOffset(box, box)).toEqual(BOX_BESIDE_OFFSET);
  });

  it('a tile clear of the scene, or an empty scene, stays where it is', () => {
    const box = worldBox(sceneFromFile('box.json'));
    const far = { min: [FAR_AWAY, 0, 0], max: [FAR_AWAY + 1, 1, 1] };
    expect(besideOffset(box, far)).toEqual([0, 0, 0]);
    expect(besideOffset(null, box)).toEqual([0, 0, 0]);
  });
});

describe('the tile list', () => {
  it('an empty scene has nothing to save and puts up no frame', () => {
    const { session, tileList } = setUp();
    expect(tileList.startSaveFrame()).toEqual(errorText('There is nothing to save yet. Draw a shape first.'));
    expect(session.saveFrame).toBeNull();
  });

  it('saving puts the frame up around every object and leaves the document whole', () => {
    const { document, session, fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    fileActions.insertText(shapeFileText('box.json'), 'box.json', BOX_BESIDE_OFFSET);
    const before = document.toData();
    expect(tileList.startSaveFrame()).toBeNull();
    expect(session.saveFrame.objectIds).toEqual(document.scene.objects().map((object) => object.id));
    expect(document.toData()).toEqual(before);
  });

  it('with a selection, the frame goes around only the object that holds it', () => {
    const { document, session, fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    fileActions.insertText(shapeFileText('box.json'), 'box.json', BOX_BESIDE_OFFSET);
    const second = document.scene.objects()[1];
    const [piece] = document.scene.shapeOfObject(second.id).connectedPieces();
    session.setSelection([{ objectId: second.id, kind: 'point', id: piece.pointIds[0] }]);
    expect(tileList.startSaveFrame()).toBeNull();
    expect(session.saveFrame.objectIds).toEqual([second.id]);
  });

  it('a tile with a blank name gets the default name, and the list reloads', async () => {
    const { session, fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    tileList.startSaveFrame();
    const result = await tileList.saveTile({ name: '  ', thumb: THUMB });
    expect(result).toEqual({ message: 'Saved Shape 1 to the library.', saved: true });
    expect(session.saveFrame).toBeNull();
    expect(tileList.tiles.map((tile) => tile.name)).toEqual(['Shape 1']);
    expect(readScene(tileList.tiles[0].file).model.objects).toHaveLength(1);
  });

  it('a failed save keeps the frame up and says why', async () => {
    const { session, library, fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    library.save = async () => {
      throw new Error('the disk is full');
    };
    tileList.startSaveFrame();
    const result = await tileList.saveTile({ name: 'Box', thumb: THUMB });
    expect(result).toEqual({ message: errorText('Could not save Box to the library: the disk is full'), saved: false });
    expect(session.saveFrame).not.toBeNull();
  });

  it('adding a tile is one undo step and lands beside the scene', async () => {
    const { document, fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    tileList.startSaveFrame();
    await tileList.saveTile({ name: 'Box', thumb: THUMB });
    const before = document.toData();

    expect(await tileList.addTile(tileList.tiles[0].id)).toBe('Added Box.');
    const objects = document.scene.objects();
    expect(objects).toHaveLength(2);
    expect(objects[1].transform.translation).toEqual(BOX_BESIDE_OFFSET);
    document.undo();
    expect(document.toData()).toEqual(before);
  });

  it('adding a tile closes an open save frame first', async () => {
    const { session, fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    tileList.startSaveFrame();
    await tileList.saveTile({ name: 'Box', thumb: THUMB });
    tileList.startSaveFrame();
    await tileList.addTile(tileList.tiles[0].id);
    expect(session.saveFrame).toBeNull();
  });

  it('renaming a tile trims the name and changes only the name, in the library and the list', async () => {
    const { library, fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    tileList.startSaveFrame();
    await tileList.saveTile({ name: 'Box', thumb: THUMB });
    const [before] = tileList.tiles;
    expect(await tileList.renameTile(before.id, '  Crate  ')).toBe('Renamed Box to Crate.');
    expect(tileList.tiles).toEqual([{ ...before, name: 'Crate' }]);
    expect(library.tiles.get(before.id)).toEqual({ ...before, name: 'Crate' });
    expect(tilesMatching(tileList.tiles, 'cra')).toHaveLength(1);
  });

  it('an empty name is refused, and the tile keeps its old name', async () => {
    const { library, fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    tileList.startSaveFrame();
    await tileList.saveTile({ name: 'Box', thumb: THUMB });
    const [tile] = tileList.tiles;
    expect(await tileList.renameTile(tile.id, '   ')).toEqual(errorText('A shape needs a name, so Box keeps its name.'));
    expect(tileList.tiles[0].name).toBe('Box');
    expect(library.tiles.get(tile.id).name).toBe('Box');
  });

  it('the same name changes nothing, and a name another tile has is allowed', async () => {
    const { fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    tileList.startSaveFrame();
    await tileList.saveTile({ name: 'Box', thumb: THUMB });
    tileList.startSaveFrame();
    await tileList.saveTile({ name: 'Crate', thumb: THUMB });
    const crate = tileList.tiles.find((tile) => tile.name === 'Crate');
    expect(await tileList.renameTile(crate.id, 'Crate ')).toBeNull();
    expect(await tileList.renameTile(crate.id, 'Box')).toBe('Renamed Crate to Box.');
    expect(tileList.tiles.map((tile) => tile.name)).toEqual(['Box', 'Box']);
  });

  it('a failed rename keeps the old name and says why', async () => {
    const { library, fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    tileList.startSaveFrame();
    await tileList.saveTile({ name: 'Box', thumb: THUMB });
    library.rename = async () => {
      throw new Error('the disk is full');
    };
    expect(await tileList.renameTile(tileList.tiles[0].id, 'Crate')).toEqual(errorText('Could not rename Box: the disk is full'));
    expect(tileList.tiles[0].name).toBe('Box');
  });

  it('deleting a tile takes it out of the library and the list', async () => {
    const { library, fileActions, tileList } = setUp();
    fileActions.openText(shapeFileText('box.json'), 'box.json');
    tileList.startSaveFrame();
    await tileList.saveTile({ name: 'Box', thumb: THUMB });
    const [tile] = tileList.tiles;
    expect(await tileList.deleteTile(tile.id)).toBe('Deleted Box from the library.');
    expect(tileList.tiles).toEqual([]);
    expect(library.tiles.size).toBe(0);
  });
});
