// The status line at the bottom: what the tool is doing, a short message
// after an action, and the counts of points, lines and faces.

// A message after an action stays this long, in milliseconds, as in the old app.
const FLASH_MILLISECONDS = 2500;

// needs:
//   textElement    where the live text and the messages go
//   countsElement  where the counts go
//   clock          the time in milliseconds, so tests can set it
export function createStatus({ textElement, countsElement, clock = () => performance.now() }) {
  // What the tool says while it works, such as the length of a line. It
  // comes before any message.
  let liveText = '';
  let message = '';
  let messageUntil = 0;

  function showMessage(text) {
    message = text;
    messageUntil = clock() + FLASH_MILLISECONDS;
    render();
  }

  function setLiveText(text) {
    liveText = text;
    render();
  }

  function setCounts(counts) {
    countsElement.textContent = countsText(counts);
  }

  // Called each frame, so a message goes away when its time is up.
  function render() {
    const text = liveText || (clock() < messageUntil ? message : '');
    if (textElement.textContent !== text) textElement.textContent = text;
  }

  return { showMessage, setLiveText, setCounts, render };
}

// How many points, lines and faces the objects show, and the cut lines. A
// shape that two objects place counts twice, because it shows twice.
export function sceneCounts(scene, cuts) {
  const counts = { points: 0, lines: 0, faces: 0, cutLines: cuts.length };
  for (const object of scene.objects()) {
    if (object.shape === null) continue;
    const shape = scene.shape(object.shape);
    counts.points += shape.points().length;
    counts.lines += shape.edges().length;
    counts.faces += shape.faces().length;
  }
  return counts;
}

export function countsText({ points, lines, faces, cutLines }) {
  const cutText = cutLines ? ` · ${cutLines} cut lines` : '';
  return `${points} points · ${lines} lines · ${faces} faces${cutText}`;
}
