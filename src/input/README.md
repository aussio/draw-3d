# input/

Turns browser pointer and key events into tool calls with plain events, and handles the computer's clipboard. It is the only place that reads pointer events on the view.

Imports from: nothing in `src/`. The layer rules allow every layer under it, such as `tools/` and `query/`. The active tool, the session and the orbit switch come in as needs from `src/main.js`.

| File | Job |
|---|---|
| `pointer.js` | Pointer events on the view become `down`, `move`, `up` and `cancel` calls on the active tool. Space turns the view, and Shift changes replay the last move. `isTextField(target)` tells whether a key went to a text box. |
| `clipboard.js` | The browser's copy and paste events, which the user's own ⌘C and ⌘V send. They may use the clipboard with no permission question. Text boxes and selected page text keep the browser's own copy and paste. `write(text)` is for the Copy button. |

## What it does

- The left button of a pen or mouse draws. Touch fingers and the right button turn and zoom the view through the stage's controls, so the tool never sees them.
- Each event is made by `toolEvent({ screen, samples, pressed, keys, settings, time })`. `time` is the browser event's time stamp, in milliseconds. `samples` holds the coalesced pen spots since the last event, so a stroke keeps the whole path.
- Moves and replays wait until `frame()`, which `src/main.js` calls before each frame draws. The tool then gets one `move` with all the pen spots since the last one. A mouse can send many moves in one frame, and a search of the scene for each one can stop the frames. A press or a lift first gives the tool the move that waits.
- A move without the button pressed ends the drag with `up`, because a button let go outside the window sends no pointerup.
- While Space is held, the left button turns the view and the hover marker goes away.
- `replay()` calls the tool's `move` again in the next frame, with the last event and the current settings. `src/main.js` calls it after a key, setting, camera or document change, so a drag follows the change.
- Keys typed in a text box or a list box go to that box. Space and Shift then do not turn the view or change a drag.
- `escape()` cancels a drag, or calls the tool's `clear` when no drag is going. `cancel()` ends any drag before a tool switch, Open, undo or redo.

## How to add

- **A key that changes how a drag behaves, such as Shift.** Track it in `onKeyDown` and `onKeyUp`, copy it into `lastEvent.keys`, and call `replay()`. A key that runs a command goes in `ui/commands.js` instead.
- **A new kind of pointer input.** Handle it in `draws` and the `on...` functions, and keep the tool calls the same.
