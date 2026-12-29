// The command table: every button and key, as plain data. The menus build
// their buttons from it, the key handler finds rows by key, and the tooltips
// show each row's text. main.js attaches the actions by name.
//
// A row: { name, label, key, tooltip, group }, `otherKeys` and
// `whileTyping` where needed, `preview` for a button that shows a
// preview, and, for a row that changes a setting, { setting, value, backTo }:
//   key      'd', 'escape', 'mod+z' or 'shift+mod+z'. 'mod' is ⌘ on a Mac and
//            Ctrl elsewhere. null for a row with no key.
//   otherKeys  more keys that run the same row, such as Delete next to
//            Backspace.
//   group    where the button sits in the menus (see LAYOUT in ui/menus.js),
//            or null for a row with no button of its own.
//            The library panel builds the 'saveFrame' buttons, and the
//            object bar builds the 'objectBar' and 'looseLine' buttons.
//   whileTyping  true when the key still runs while the user types in a
//            text box, such as the library's name box. Other keys type.
//   browserEvent  true when the browser turns the key into an event of its
//            own, copy or paste, which input/clipboard.js handles. The key
//            handler then leaves the key alone.
//   preview  the name of the preview to show while the pointer is over the
//            button, such as 'cleanUp' (see ui/previewWatch.js).
//   setting  the setting the row changes. With `value`, the row sets that
//            value; pressing it again goes back to `backTo` if the row has
//            one. Without `value`, the row turns a true or false setting
//            over.
import { deepFreeze } from '../core/freeze.js';

export const COMMANDS = deepFreeze([
  // --- tools ---
  {
    name: 'drawTool',
    label: 'Draw',
    key: 'd',
    group: 'tool',
    setting: 'tool',
    value: 'draw',
    tooltip: 'Drag to draw a line. Start on the grid, on a face or on a point. End on a point to join the two lines. A hand-drawn line stays on the face you start on, or else on the flat plane square to your view.',
  },
  {
    name: 'selectTool',
    label: 'Select',
    key: 's',
    group: 'tool',
    setting: 'tool',
    value: 'select',
    tooltip:
      'Tap a point, line or face to select the whole shape. Double-tap an object to open it, so new lines go into it. In the open object, a tap selects only the point, line or face under the pen. Hold Shift and tap to add to the selection or take out of it. Tap empty space to select nothing and close the open object. Esc selects nothing.',
  },
  {
    name: 'moveTool',
    label: 'Move',
    key: 'v',
    group: 'tool',
    setting: 'tool',
    value: 'move',
    tooltip:
      'Drag a point to move it. Lines and faces that use the point bend with it. Drop it on another point to join the two points. In the open object, drag a selected point, line or face to move all of the selection together.',
  },
  {
    name: 'extrudeTool',
    label: 'Extrude',
    key: 't',
    group: 'tool',
    setting: 'tool',
    value: 'extrude',
    tooltip:
      'Drag a face that is flat or bends only a little to pull it out into a new section. A circle becomes a cylinder. The end face stays selected, so you can drag it again to add a section. Drag its size label to make it larger or smaller, and its tilt label to lean it. Tap a face to select it.',
  },
  {
    name: 'cutTool',
    label: 'Cut',
    key: 'c',
    group: 'tool',
    setting: 'tool',
    value: 'cut',
    tooltip:
      'Draw cut lines on the faces of a shape. When they close off an area of a face, a pink preview shows the part that goes. It goes straight through a closed shape, and it is only a part of the face on an open one. Lines on another side narrow the cut down. Tap the pink part to cut.',
  },
  {
    name: 'eraseTool',
    label: 'Erase',
    key: 'e',
    group: 'tool',
    setting: 'tool',
    value: 'erase',
    tooltip: 'Tap or scrub over lines and points to erase them.',
  },

  // --- line kind ---
  {
    name: 'lineKindLine',
    label: 'Line',
    key: null,
    group: 'lineKind',
    setting: 'lineKind',
    value: 'line',
    tooltip: 'Draw lines as your hand draws them.',
  },
  {
    name: 'lineKindCircle',
    label: 'Circle',
    key: 'r',
    group: 'lineKind',
    setting: 'lineKind',
    value: 'circle',
    backTo: 'line',
    tooltip: 'Draw a true circle. Press on the middle, drag out to the edge and let go. Tap again to go back to Line.',
  },
  {
    name: 'lineKindArc',
    label: 'Arc',
    key: 'u',
    group: 'lineKind',
    setting: 'lineKind',
    value: 'arc',
    backTo: 'line',
    tooltip: 'Draw a true arc. Drag from one end to the other and let go. Then move to bend it, and click to finish. It snaps to a half circle. Tap again to go back to Line.',
  },

  // --- line direction ---
  {
    name: 'autoDirection',
    label: 'Auto',
    key: 'a',
    group: 'lineDirection',
    setting: 'lineDirection',
    value: 'auto',
    tooltip: 'The app picks X, Y or Z from the way you move the pen.',
  },
  {
    name: 'xDirection',
    label: 'X',
    key: 'x',
    group: 'lineDirection',
    setting: 'lineDirection',
    value: 'x',
    backTo: 'auto',
    tooltip: 'Lock lines to the X direction (red). Tap again to go back to Auto.',
  },
  {
    name: 'yDirection',
    label: 'Y',
    key: 'y',
    group: 'lineDirection',
    setting: 'lineDirection',
    value: 'y',
    backTo: 'auto',
    tooltip: 'Lock lines to the Y direction (green, up and down). Tap again to go back to Auto.',
  },
  {
    name: 'zDirection',
    label: 'Z',
    key: 'z',
    group: 'lineDirection',
    setting: 'lineDirection',
    value: 'z',
    backTo: 'auto',
    tooltip: 'Lock lines to the Z direction (blue). Tap again to go back to Auto.',
  },
  {
    name: 'freeDirection',
    label: 'Free',
    key: 'f',
    group: 'lineDirection',
    setting: 'lineDirection',
    value: 'free',
    backTo: 'auto',
    tooltip: 'Lines go in any direction, instead of along X, Y or Z. A hand-drawn line stays on the face you start on, or else on the flat plane square to your view. With Hand wobble at 0, lines stay on the X, Y or Z plane that faces you most.',
  },
  {
    name: 'showDrawingPlane',
    label: 'Show drawing plane',
    key: 'n',
    group: 'show',
    setting: 'showDrawingPlane',
    tooltip: 'While you draw, show a light grid on the flat plane the line is in, and a colored stripe along its direction.',
  },

  // --- snapping ---
  {
    name: 'snapToGrid',
    label: 'Snap to grid',
    key: 'g',
    group: null,
    setting: 'snapToGrid',
    tooltip:
      'The end of a line snaps to grid points when the pen gets within the Snap distance. Pick the space between the points, or Off. Hold Shift while you draw to turn snapping off for that line.',
  },
  {
    name: 'snapToPoints',
    label: 'Snap to points',
    key: 'p',
    group: 'snapping',
    setting: 'snapToPoints',
    tooltip: 'The end of a line snaps onto other points, or level with them, when the pen gets within the Snap distance.',
  },

  // --- shape ---
  {
    name: 'showFaces',
    label: 'Show faces',
    key: 'l',
    group: 'show',
    setting: 'showFaces',
    tooltip: 'Fill in the faces that lines close off. Turn it off to see only the lines.',
  },
  {
    name: 'showLines',
    label: 'Show lines',
    key: 'i',
    group: 'show',
    setting: 'showLines',
    tooltip: 'Show the lines of each shape. Turn it off to hide them. Selected lines still show, and every tool still works on hidden lines.',
  },
  {
    name: 'showPoints',
    label: 'Show points',
    key: 'h',
    group: 'show',
    setting: 'showPoints',
    tooltip: 'Show a ball on each point. Turn it off to hide them. Selected points still show, and every tool still works on hidden points.',
  },
  {
    name: 'boxFromThreeLines',
    label: 'Box from 3 lines',
    key: 'b',
    group: 'drawing',
    setting: 'boxFromThreeLines',
    tooltip: 'Draw three lines out of one corner and the rest of the box finishes itself. The new lines copy the wobble of the three you drew.',
  },

  // --- objects ---
  {
    name: 'join',
    label: 'Join',
    key: 'j',
    group: 'objects',
    tooltip: 'Join the objects that hold the selection into one object. Points that sit on top of each other become one point.',
  },
  {
    name: 'separate',
    label: 'Separate',
    key: null,
    group: 'objects',
    tooltip: 'Split the open object, or the selected object, into one object for each piece that does not touch the rest.',
  },
  {
    name: 'deleteSelection',
    label: 'Delete',
    key: 'backspace',
    otherKeys: ['delete'],
    group: 'objects',
    tooltip:
      'Delete what is selected in the open object. A selected face goes on its own, and its lines stay, so you can remove a thin wall that filled in by itself. Selected lines and points go the same way Erase removes them. Undo brings them back. Shortcut: Delete or Backspace.',
  },
  {
    name: 'copy',
    label: 'Copy',
    key: 'mod+c',
    group: 'objects',
    browserEvent: true,
    tooltip: 'Copy the selected objects, or the open object. It always takes whole objects, also when only a part is selected. Shortcut: ⌘C.',
  },
  {
    name: 'paste',
    label: 'Paste',
    key: 'mod+v',
    group: 'objects',
    browserEvent: true,
    tooltip:
      'Add what you copied as new objects, in the first free place to the right. They are selected, so you can move them. The button pastes the last copy from this window. The key also pastes a copy from another Line Cube window. Shortcut: ⌘V.',
  },
  {
    name: 'done',
    label: 'Done',
    key: null,
    group: 'objectBar',
    tooltip: 'Close the open object. The next line you draw starts a new object, unless it starts or ends on a point of an object.',
  },
  {
    name: 'makeNewObject',
    label: 'Make new object',
    key: null,
    group: 'looseLine',
    tooltip: 'This line touches nothing else in the object. Move it into an object of its own. Undo puts it back.',
  },

  // --- clean up ---
  {
    name: 'cleanUp',
    label: 'Clean up',
    key: 'k',
    group: 'cleanUp',
    preview: 'cleanUp',
    tooltip:
      'Tidy the open object. Points closer than the Clean up distance become one point, extra points in the middle of a straight line go, and faces with no area go. A wall left inside a closed solid goes too, when the solid stays closed without it. The lines you drew across a face stay. While the pointer is here, what would change shows in blue-green.',
  },
  {
    name: 'cleanUpAfterCut',
    label: 'Clean up after cut',
    key: null,
    group: 'settings',
    setting: 'cleanUpAfterCut',
    tooltip:
      'Each cut tidies the piece it cut. A new wall that lies flat against a face next to it joins that face, and the extra points and tiny faces that the cut leaves behind go. Undo takes back the cut and the tidy up together.',
  },
  {
    name: 'showOpenings',
    label: 'Show openings',
    key: 'o',
    group: 'show',
    setting: 'showOpenings',
    tooltip:
      'Show where a shape is not a closed solid. In a closed solid, every line has 2 faces. Lines with only 1 face are the edges of a hole and show in purple. Lines with 3 or more faces have a wall inside or faces on top of each other, and show in green. Both show through walls, on every object. The status line counts them.',
  },

  // --- view ---
  { name: 'view3d', label: '3D', key: '1', group: 'view', tooltip: 'Look at the shape from an angle.' },
  { name: 'viewFront', label: 'Front', key: '2', group: 'view', tooltip: 'Look straight at the front.' },
  { name: 'viewTop', label: 'Top', key: '3', group: 'view', tooltip: 'Look straight down from the top.' },
  { name: 'viewSide', label: 'Side', key: '4', group: 'view', tooltip: 'Look straight at the side.' },

  // --- history ---
  { name: 'undo', label: 'Undo', key: 'mod+z', group: 'history', tooltip: 'Take back the last change. Shortcut: ⌘Z.' },
  { name: 'redo', label: 'Redo', key: 'shift+mod+z', group: 'history', tooltip: 'Put back the change you took back. Shortcut: ⇧⌘Z.' },

  // --- files ---
  {
    name: 'saveFile',
    label: 'Save file',
    key: 'shift+mod+s',
    group: 'file',
    whileTyping: true,
    tooltip:
      'Save everything to a file in your Downloads folder: the shape, the cut lines, the settings and the camera view. Send the file to someone so they see exactly what you see. Shortcut: ⇧⌘S.',
  },
  {
    name: 'openFile',
    label: 'Open file',
    key: 'mod+o',
    group: 'file',
    whileTyping: true,
    tooltip:
      'Open a saved file. It replaces what is on screen, and Undo brings your work back. To add a file to what is on screen instead, drop it anywhere on the window. Shortcut: ⌘O.',
  },

  {
    name: 'saveToLibrary',
    label: 'Save to library',
    key: 'mod+s',
    group: 'file',
    whileTyping: true,
    tooltip:
      'Save the shape to the library column. A square frame shows the picture the library will use. Turn and zoom the view to set it up, type a name, and press Enter. Shortcut: ⌘S.',
  },
  { name: 'clear', label: 'Clear', key: null, group: 'file', tooltip: 'Remove everything. Undo brings it back.' },

  // --- the save frame ---
  {
    name: 'saveTile',
    label: 'Save',
    key: 'enter',
    group: 'saveFrame',
    whileTyping: true,
    tooltip: 'Save the shape with the picture inside the square. Shortcut: Enter.',
  },
  { name: 'closeSaveFrame', label: 'Cancel', key: null, group: 'saveFrame', tooltip: 'Close the frame without saving. Shortcut: Esc.' },

  // --- keys only ---
  {
    name: 'escape',
    label: 'Stop',
    key: 'escape',
    group: null,
    whileTyping: true,
    tooltip: 'Stop the line or the drag you are making, select nothing, or close the save frame.',
  },
]);

const COMMAND_BY_NAME = new Map(COMMANDS.map((command) => [command.name, command]));
const COMMAND_BY_KEY = new Map(COMMANDS.flatMap((command) => keysOf(command).map((key) => [key, command])));

export function command(name) {
  const found = COMMAND_BY_NAME.get(name);
  if (!found) throw new Error(`command ${name} does not exist`);
  return found;
}

// The row for a key press, or null. `keyEvent` needs { key, shiftKey,
// metaKey, ctrlKey, altKey }, as a browser KeyboardEvent has. A key with no
// ⌘ or Ctrl ignores Shift, so Shift (which turns snapping off) can stay
// down. Alt never matches, so the system keeps its own Alt keys.
export function findCommand(keyEvent) {
  if (keyEvent.altKey) return null;
  const key = keyEvent.key.toLowerCase();
  const withModifier = keyEvent.metaKey || keyEvent.ctrlKey;
  if (!withModifier) return COMMAND_BY_KEY.get(key) ?? null;
  return COMMAND_BY_KEY.get(`${keyEvent.shiftKey ? 'shift+' : ''}mod+${key}`) ?? null;
}

// Every key of a row: its key, then its other keys.
export function keysOf(row) {
  return [...(row.key ? [row.key] : []), ...(row.otherKeys ?? [])];
}

// The new value a setting row gives, from the setting's current value.
export function settingValueAfter(row, current) {
  if (row.value === undefined) return !current;
  if (current === row.value && row.backTo !== undefined) return row.backTo;
  return row.value;
}

// The key a button shows next to its label, such as "D", or null. Keys
// with ⌘ sit in the tooltip instead, and a button whose label is its key,
// such as X, needs no second one.
export function keyHint(row) {
  if (!row.key || row.key.includes('+') || row.key.length > 1) return null;
  const hint = row.key.toUpperCase();
  return hint === row.label ? null : hint;
}
