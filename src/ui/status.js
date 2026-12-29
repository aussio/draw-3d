// The status line at the bottom: what the tool is doing, a short message
// after an action, a steady text such as what Show openings found, a warning
// about the last edit, and the counts of points, lines and faces. A text is a
// plain string, or an error text from core/statusText.js. An error text shows
// in dark orange, and the bar flashes orange once when it first shows.
import { readStatusText } from '../core/statusText.js';

// A message after an action stays this long, in milliseconds, as in the old app.
const FLASH_MILLISECONDS = 2500;
// The bar stays orange this long when an error shows, in milliseconds. Then
// it fades back over the fade time in style.css.
const PULSE_MILLISECONDS = 200;
// The class names that style.css colors: the error text, and the orange bar.
const ERROR_CLASS = 'error';
const PULSE_CLASS = 'flash';

const NO_TEXT = Object.freeze({ text: '', error: false });

// needs:
//   barElement     the whole status bar, which flashes for an error
//   textElement    where the live text and the messages go
//   countsElement  where the counts go
//   clock          the time in milliseconds, so tests can set it
export function createStatus({ barElement, textElement, countsElement, clock = () => performance.now() }) {
  // What the tool says while it works, such as the length of a line. It
  // comes before any message.
  let liveText = NO_TEXT;
  let message = NO_TEXT;
  let messageUntil = 0;
  // A text that stays while nothing else shows, such as what Show openings
  // found. It never flashes.
  let steadyText = NO_TEXT;
  // A text about the last edit that comes before the tool's own text, such as
  // what the edit broke. Only an error comes before it.
  let warning = NO_TEXT;
  // The text the last render showed, so an error flashes only when it is new.
  let shown = NO_TEXT;
  let pulseUntil = 0;

  function showMessage(value) {
    message = readStatusText(value);
    messageUntil = clock() + FLASH_MILLISECONDS;
    // The same error again is a new refusal, so it flashes again. While the
    // live text shows, the message is hidden and does not flash.
    if (!liveText.text) shown = NO_TEXT;
    render();
  }

  function setLiveText(value) {
    liveText = readStatusText(value);
    render();
  }

  function setSteadyText(value) {
    steadyText = readStatusText(value);
    render();
  }

  function setWarning(value) {
    warning = readStatusText(value);
    render();
  }

  function setCounts(counts) {
    countsElement.textContent = countsText(counts);
  }

  // Called each frame, so a message goes away and the flash ends when their
  // time is up.
  function render() {
    const now = clock();
    const next = textToShow(now);
    if (next.error && !sameText(next, shown)) pulseUntil = now + PULSE_MILLISECONDS;
    shown = next;
    if (textElement.textContent !== next.text) textElement.textContent = next.text;
    textElement.classList.toggle(ERROR_CLASS, next.error);
    barElement.classList.toggle(PULSE_CLASS, now < pulseUntil);
  }

  function textToShow(now) {
    const usual = liveText.text ? liveText : now < messageUntil ? message : steadyText;
    return warning.text && !usual.error ? warning : usual;
  }

  return { showMessage, setLiveText, setSteadyText, setWarning, setCounts, render };
}

function sameText(first, second) {
  return first.text === second.text && first.error === second.error;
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

// What Show openings found, from modeling/openings.js `findOpenings(scene)`, such
// as "2 openings (12 lines), no extra faces".
export function openingsText({ openings, openingLines, extraFaceLines }) {
  if (!openings && !extraFaceLines) return 'No openings and no extra faces. Every line with a face has 2 faces.';
  const openingPart = openings ? `${plural(openings, 'opening')} (${plural(openingLines, 'line')})` : 'No openings';
  const extraPart = extraFaceLines ? `extra faces on ${plural(extraFaceLines, 'line')}` : 'no extra faces';
  return `${openingPart}, ${extraPart}.`;
}

// What the last edit broke, from app/breakWarning.js.
export function breakText({ objects }) {
  const problems = [
    objects.some(({ openingLines }) => openingLines.length) && 'left an opening in a closed shape',
    objects.some(({ crossings }) => crossings.length) && 'made walls go through each other',
  ];
  return `This ${problems.filter(Boolean).join(' and ')}. Undo takes it back.`;
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function countsText({ points, lines, faces, cutLines }) {
  const cutText = cutLines ? ` · ${cutLines} cut lines` : '';
  return `${points} points · ${lines} lines · ${faces} faces${cutText}`;
}
