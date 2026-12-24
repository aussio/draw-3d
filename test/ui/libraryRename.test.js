// Renaming a tile in the library column, on a small fake page: the rename
// button turns the name into a text box, Enter or leaving the box keeps the
// new name, Esc goes back, an empty name and a failure keep the old name,
// and keys typed in the box do not run the app's shortcuts.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { createFileActions } from '../../src/app/fileActions.js';
import { createSession } from '../../src/app/session.js';
import { errorText } from '../../src/core/statusText.js';
import { isTextField } from '../../src/input/pointer.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { findCommand } from '../../src/ui/commands.js';
import { createLibraryPanel, createTileList } from '../../src/ui/libraryPanel.js';
import { memoryFileIO, memoryLibrary, memoryStorage } from '../app/fakes.js';
import { fakePage } from './fakeDom.js';

const THUMB = 'data:image/jpeg;base64,AAAA';
const FILE = '{"format": "line-cube-scene", "version": 3}\n';
const SAVED_AT = '2026-12-20T10:00:00.000Z';
const VIEW_SIZE = Object.freeze({ width: 1000, height: 800 });

// A panel with one tile named Box. `keysAtWindow` lists the keys that got
// past the page to the window, where the app runs its shortcuts.
async function setUp() {
  const { page, view } = fakePage();
  const document = createDocument();
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document });
  const library = memoryLibrary();
  const box = await library.save({ name: 'Box', thumb: THUMB, savedAt: SAVED_AT, file: FILE });
  const fileActions = createFileActions({ document, session, fileIO: memoryFileIO(), library });
  const tileList = createTileList({ library, fileActions, document, session });
  const frameAfter = page.createElement('div');
  page.body.append(frameAfter);
  const messages = [];
  const keysAtWindow = [];
  view.addEventListener('keydown', (event) => keysAtWindow.push(event.key));
  const panel = createLibraryPanel({
    page,
    view,
    frameAfter,
    tileList,
    session,
    prefs: createPrefs({ openStorage: () => memoryStorage() }),
    viewSize: () => VIEW_SIZE,
    takePicture: () => THUMB,
    onCommand: () => {},
    showMessage: (message) => messages.push(message),
  });
  await panel.loaded;
  return { page, document, library, box, panel, messages, keysAtWindow };
}

// Lets the rename's save to the library finish.
const settle = () => new Promise((resolve) => setTimeout(resolve));

const shownNames = (page) => page.body.findAll('lib-name').map((name) => name.textContent);

function startRename(page) {
  page.body.find('lib-ren').click();
  return page.body.find('lib-rename');
}

describe('renaming a library tile', () => {
  it('the rename button turns the name into a focused box that holds the name', async () => {
    const { page, document } = await setUp();
    const box = startRename(page);
    expect(box.value).toBe('Box');
    expect(page.activeElement).toBe(box);
    expect(page.body.find('lib-tile').classList.contains('renaming')).toBe(true);
    // Neither the button nor a click in the box adds the tile.
    box.click();
    await settle();
    expect(document.scene.objects()).toHaveLength(0);
  });

  it('Enter keeps the trimmed name in the library and on screen', async () => {
    const { page, library, box: tile, messages } = await setUp();
    const box = startRename(page);
    box.value = '  Crate ';
    box.dispatch('keydown', { key: 'Enter' });
    await settle();
    expect(shownNames(page)).toEqual(['Crate']);
    expect(page.body.find('lib-rename')).toBeNull();
    expect(library.tiles.get(tile.id)).toEqual({ ...tile, name: 'Crate' });
    expect(messages).toEqual(['Renamed Box to Crate.']);
  });

  it('leaving the box keeps the new name too', async () => {
    const { page, library, box: tile } = await setUp();
    const box = startRename(page);
    box.value = 'Crate';
    box.blur();
    await settle();
    expect(shownNames(page)).toEqual(['Crate']);
    expect(library.tiles.get(tile.id).name).toBe('Crate');
  });

  it('Esc puts the old name back and saves nothing', async () => {
    const { page, library, box: tile, messages } = await setUp();
    const box = startRename(page);
    box.value = 'Crate';
    box.dispatch('keydown', { key: 'Escape' });
    // The box leaves the page, and that must not save it after all.
    box.blur();
    await settle();
    expect(shownNames(page)).toEqual(['Box']);
    expect(library.tiles.get(tile.id).name).toBe('Box');
    expect(messages).toEqual([]);
  });

  it('an empty name is refused, with an error, and the old name stays', async () => {
    const { page, library, box: tile, messages } = await setUp();
    const box = startRename(page);
    box.value = '   ';
    box.dispatch('keydown', { key: 'Enter' });
    await settle();
    expect(shownNames(page)).toEqual(['Box']);
    expect(library.tiles.get(tile.id).name).toBe('Box');
    expect(messages).toEqual([errorText('A shape needs a name, so Box keeps its name.')]);
  });

  it('a failed save shows the reason, and the old name stays', async () => {
    const { page, library, messages } = await setUp();
    library.rename = async () => {
      throw new Error('the disk is full');
    };
    const box = startRename(page);
    box.value = 'Crate';
    box.dispatch('keydown', { key: 'Enter' });
    await settle();
    expect(shownNames(page)).toEqual(['Box']);
    expect(messages).toEqual([errorText('Could not rename Box: the disk is full')]);
  });

  it('the search finds the tile by its new name at once', async () => {
    const { page } = await setUp();
    const box = startRename(page);
    box.value = 'Crate';
    box.dispatch('keydown', { key: 'Enter' });
    await settle();
    const search = page.body.find('lib-search');
    search.value = 'cra';
    search.dispatch('input');
    expect(shownNames(page)).toEqual(['Crate']);
    search.value = 'box';
    search.dispatch('input');
    expect(shownNames(page)).toEqual([]);
  });

  it('keys typed in the box do not run shortcuts, and Enter and Esc stay in the box', async () => {
    const { page, keysAtWindow } = await setUp();
    const box = startRename(page);
    // The app's key handler skips a shortcut in a text box unless its row
    // says whileTyping, so letters such as D (Draw) and Backspace type.
    expect(isTextField(box)).toBe(true);
    for (const key of ['d', 's', 'Backspace']) expect(findCommand({ key }).whileTyping).not.toBe(true);
    // Enter would save a tile in an open save frame, and Esc would select
    // nothing, so the box keeps them from the app.
    expect(findCommand({ key: 'Enter' }).whileTyping).toBe(true);
    expect(findCommand({ key: 'Escape' }).whileTyping).toBe(true);
    const enter = box.dispatch('keydown', { key: 'Enter' });
    await settle();
    const again = startRename(page);
    const escape = again.dispatch('keydown', { key: 'Escape' });
    expect([enter.stopped, escape.stopped]).toEqual([true, true]);
    expect(keysAtWindow).toEqual([]);
  });
});
