// Files on the user's computer: download a text file, and pick one to read.
// It only moves text; the file actions decide what the text means.

// The browser needs the download link for a moment after the click, so the
// link is freed this many milliseconds later. The old app used the same wait.
const LINK_FREE_DELAY = 1000;

const SCENE_FILE_TYPE = 'application/json';
const SCENE_FILE_PICKS = '.json,application/json';

// needs:
//   page        the DOM document, for the link and the file picker.
//   objectURLs  the URL class, for createObjectURL and revokeObjectURL.
export function createFileIO({ page = globalThis.document, objectURLs = globalThis.URL } = {}) {
  // Saves the text to the Downloads folder under the file name.
  function download(fileName, text) {
    const link = page.createElement('a');
    link.href = objectURLs.createObjectURL(new Blob([text], { type: SCENE_FILE_TYPE }));
    link.download = fileName;
    link.click();
    setTimeout(() => objectURLs.revokeObjectURL(link.href), LINK_FREE_DELAY);
  }

  // Lets the user pick a scene file. Resolves to { name, text }, or to null
  // when the user closes the picker without a file.
  function pickFile() {
    const picker = page.createElement('input');
    picker.type = 'file';
    picker.accept = SCENE_FILE_PICKS;
    picker.hidden = true;
    page.body.append(picker);
    return new Promise((resolve, reject) => {
      const finish = (result) => {
        picker.remove();
        resolve(result);
      };
      picker.addEventListener('change', () => {
        const file = picker.files[0];
        if (!file) return finish(null);
        readFile(file).then(finish, (error) => {
          picker.remove();
          reject(error);
        });
      });
      picker.addEventListener('cancel', () => finish(null));
      picker.click();
    });
  }

  return { download, pickFile, readFile };
}

// The name and text of a File, such as one dropped on the window.
export async function readFile(file) {
  return { name: file.name, text: await file.text() };
}
