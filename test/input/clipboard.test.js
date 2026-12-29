// Copy and paste events: what goes to the app, and what stays with the browser.
import { describe, expect, it, vi } from 'vitest';
import { createClipboard } from '../../src/input/clipboard.js';

const COPIED = 'scene text';
const BODY = { tagName: 'BODY' };
const TEXT_BOX = { tagName: 'INPUT', type: 'text' };
const SLIDER = { tagName: 'INPUT', type: 'range' };

function setUp({ copied = COPIED, pageTextSelected = false } = {}) {
  const handlers = {};
  const onCopy = vi.fn(() => copied);
  const onPaste = vi.fn();
  createClipboard({
    page: { addEventListener: (type, handler) => (handlers[type] = handler) },
    view: { getSelection: () => ({ isCollapsed: !pageTextSelected }) },
    onCopy,
    onPaste,
  });
  const send = (type, target) => {
    const event = { target, preventDefault: vi.fn(), clipboardData: { setData: vi.fn(), getData: () => COPIED } };
    handlers[type](event);
    return event;
  };
  return { send, onCopy, onPaste };
}

describe('clipboard events', () => {
  it('copy puts the text of the app on the clipboard', () => {
    const event = setUp().send('copy', BODY);
    expect(event.clipboardData.setData).toHaveBeenCalledWith('text/plain', COPIED);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('copy with nothing to copy leaves the clipboard as it is', () => {
    const event = setUp({ copied: null }).send('copy', BODY);
    expect(event.clipboardData.setData).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('paste gives the clipboard text to the app, also from a slider', () => {
    const { send, onPaste } = setUp();
    expect(send('paste', SLIDER).preventDefault).toHaveBeenCalled();
    expect(onPaste).toHaveBeenCalledWith(COPIED);
  });

  it('a text box keeps its own copy and paste', () => {
    const { send, onCopy, onPaste } = setUp();
    for (const type of ['copy', 'paste']) expect(send(type, TEXT_BOX).preventDefault).not.toHaveBeenCalled();
    expect(onCopy).not.toHaveBeenCalled();
    expect(onPaste).not.toHaveBeenCalled();
  });

  it('selected page text copies as text', () => {
    const { send, onCopy } = setUp({ pageTextSelected: true });
    expect(send('copy', BODY).preventDefault).not.toHaveBeenCalled();
    expect(onCopy).not.toHaveBeenCalled();
  });
});
