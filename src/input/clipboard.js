// The computer's clipboard. The browser sends a copy or paste event for the
// user's own keys, and such an event may use the clipboard without a
// permission prompt. Text boxes and selected page text keep the browser's own
// copy and paste.
import { isTextField } from './pointer.js';

const TEXT_TYPE = 'text/plain';

// needs:
//   page     the DOM document, for the events
//   view     the window, for the selected page text and the clipboard
//   onCopy   returns the text to put on the clipboard, or null to leave the
//            clipboard as it is
//   onPaste  called with the clipboard's text, which is empty when the
//            clipboard holds something else, such as a picture
export function createClipboard({ page, view, onCopy, onPaste }) {
  function hasSelectedText() {
    const selected = view.getSelection();
    return selected !== null && !selected.isCollapsed;
  }

  page.addEventListener('copy', (event) => {
    if (isTextField(event.target) || hasSelectedText()) return;
    const text = onCopy();
    if (text === null) return;
    event.clipboardData.setData(TEXT_TYPE, text);
    event.preventDefault();
  });

  page.addEventListener('paste', (event) => {
    if (isTextField(event.target)) return;
    event.preventDefault();
    onPaste(event.clipboardData.getData(TEXT_TYPE));
  });

  return {
    // For a button press. Browsers allow writing right after a press with no
    // prompt. It rejects when the clipboard is blocked.
    write: async (text) => view.navigator.clipboard.writeText(text),
  };
}
