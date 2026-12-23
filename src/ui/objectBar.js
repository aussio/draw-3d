// The object bar: "Drawing in: <object name>" with Done and New object while
// an object is open, and the small "Make new object" button next to a new
// line that touches nothing else in the open object. Both buttons come from
// the command table and send their command name on.
import { curves } from '../core/curves.js';
import { objectName } from '../doc/scene.js';
import { COMMANDS } from './commands.js';

const BAR_TEXT_START = 'Drawing in:';
// The "Make new object" button sits this far right of and above the middle
// of the line on screen, in pixels, so it does not cover the line.
const LOOSE_BUTTON_OFFSET_X = 14;
const LOOSE_BUTTON_OFFSET_Y = -14;
// The middle of a line, as a share of its length.
const LINE_MIDDLE = 0.5;

// "Drawing in: Table", or null when no object is open.
export function objectBarText(scene, openObjectId) {
  if (openObjectId === null || !scene.hasObject(openObjectId)) return null;
  return `${BAR_TEXT_START} ${objectName(scene.object(openObjectId))}`;
}

// The world position of the middle of the loose line, or null when there is
// none or it is gone.
export function looseLineSpot(scene, line) {
  if (!line || !scene.hasObject(line.objectId)) return null;
  const shape = scene.shapeOfObject(line.objectId);
  if (!shape.hasEdge(line.edgeId)) return null;
  const edge = shape.edge(line.edgeId);
  const middle = curves[edge.curve.type].pointAt(edge.curve, shape.pointPosition(edge.a), shape.pointPosition(edge.b), LINE_MIDDLE);
  return scene.space(line.objectId).toWorld(middle);
}

// needs:
//   page       the DOM document, to make elements
//   parent     the element the bar and the button go in
//   document   from app/document.js, for the object names and the line
//   session    from app/session.js, for the open object, the loose line and
//              the save frame
//   viewport   from query/viewport.js, to place the button on screen
//   onCommand  called with a command name when a button is pressed
export function createObjectBar({ page, parent, document, session, viewport, onCommand }) {
  function make(tag, className, text) {
    const made = page.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  }

  function commandButton(row) {
    const button = make('button', '', row.label);
    button.title = row.tooltip;
    button.dataset.command = row.name;
    button.addEventListener('click', () => {
      onCommand(row.name);
      button.blur();
    });
    return button;
  }

  const bar = make('div');
  bar.id = 'objectBar';
  bar.hidden = true;
  const text = make('span', 'ob-text');
  bar.append(text, ...COMMANDS.filter((row) => row.group === 'objectBar').map(commandButton));
  const [looseRow] = COMMANDS.filter((row) => row.group === 'looseLine');
  const looseButton = commandButton(looseRow);
  looseButton.id = 'looseLineButton';
  looseButton.hidden = true;
  parent.append(bar, looseButton);

  // After each session or document change: the bar shows the open object,
  // and hides while nothing is open or the save frame is up.
  function sync() {
    const shown = session.saveFrame ? null : objectBarText(document.scene, session.openObjectId);
    bar.hidden = shown === null;
    if (shown !== null) text.textContent = shown;
    frame();
  }

  // Each frame: the "Make new object" button follows its line on screen,
  // as the camera moves.
  function frame() {
    const spot = session.saveFrame ? null : looseLineSpot(document.scene, session.looseLine);
    const onScreen = spot && viewport.toScreen(spot);
    looseButton.hidden = !onScreen;
    if (!onScreen) return;
    looseButton.style.left = `${onScreen[0] + LOOSE_BUTTON_OFFSET_X}px`;
    looseButton.style.top = `${onScreen[1] + LOOSE_BUTTON_OFFSET_Y}px`;
  }

  return { sync, frame, bar, looseButton };
}
