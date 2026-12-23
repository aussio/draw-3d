// Download and the file picker, on a small stand-in for the DOM.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFileIO, readFile } from '../../src/storage/fileIO.js';

const OBJECT_URL = 'blob:test/1';
// Longer than the wait before the download link is freed.
const AFTER_LINK_FREED = 2000;

// A DOM document whose elements record what happens to them.
function fakePage() {
  const elements = [];
  const body = { children: [], append: (element) => body.children.push(element) };
  return {
    elements,
    body,
    createElement(tagName) {
      const listeners = {};
      const element = {
        tagName,
        clicks: 0,
        files: [],
        click: () => (element.clicks += 1),
        remove: () => body.children.splice(body.children.indexOf(element), 1),
        addEventListener: (type, listener) => (listeners[type] = listener),
        fire: (type) => listeners[type](),
      };
      elements.push(element);
      return element;
    },
  };
}

function fakeObjectURLs() {
  return {
    made: [],
    freed: [],
    createObjectURL(blob) {
      this.made.push(blob);
      return OBJECT_URL;
    },
    revokeObjectURL(url) {
      this.freed.push(url);
    },
  };
}

afterEach(() => vi.useRealTimers());

describe('download', () => {
  it('clicks a link to the text under the file name, then frees the link', async () => {
    vi.useFakeTimers();
    const page = fakePage();
    const objectURLs = fakeObjectURLs();
    createFileIO({ page, objectURLs }).download('scene.json', '{}\n');
    const [link] = page.elements;
    expect(link).toMatchObject({ tagName: 'a', href: OBJECT_URL, download: 'scene.json', clicks: 1 });
    expect(await objectURLs.made[0].text()).toBe('{}\n');
    expect(objectURLs.freed).toEqual([]);
    vi.advanceTimersByTime(AFTER_LINK_FREED);
    expect(objectURLs.freed).toEqual([OBJECT_URL]);
  });
});

describe('pickFile', () => {
  it('resolves to the name and text of the picked file and removes the picker', async () => {
    const page = fakePage();
    const picking = createFileIO({ page, objectURLs: fakeObjectURLs() }).pickFile();
    const [picker] = page.elements;
    expect(picker).toMatchObject({ tagName: 'input', type: 'file', clicks: 1 });
    picker.files = [new File(['{"a": 1}'], 'box.json')];
    picker.fire('change');
    expect(await picking).toEqual({ name: 'box.json', text: '{"a": 1}' });
    expect(page.body.children).toEqual([]);
  });

  it('resolves to null when the user closes the picker', async () => {
    const page = fakePage();
    const picking = createFileIO({ page, objectURLs: fakeObjectURLs() }).pickFile();
    page.elements[0].fire('cancel');
    expect(await picking).toBeNull();
    expect(page.body.children).toEqual([]);
  });
});

describe('readFile', () => {
  it('gives the name and text of a dropped file', async () => {
    expect(await readFile(new File(['text'], 'drop.json'))).toEqual({ name: 'drop.json', text: 'text' });
  });
});
