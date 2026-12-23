# ui/

The panel, the status line and the tooltips. The panel is built from two tables: the command table in this folder and the settings table in `core/settings.js`. Clicks and keys go back to `src/main.js` by command name, and `main.js` decides what each command does.

Imports from: `core/`. Files in `ui/` may import each other. The session and the command handlers come in as needs.

| File | Job |
|---|---|
| `commands.js` | `COMMANDS`, every button and key as a plain data row: `{ name, label, key, group, tooltip, setting?, value?, backTo? }`. Also `findCommand(keyEvent)`, `settingValueAfter(row, current)` and `keyHint(row)`. |
| `panel.js` | Builds the panel's sections from `LAYOUT`, sends each click or change on by name, and shows the current settings again on `sync()`. |
| `status.js` | The status line: the tool's live text, a short message after an action, and the counts from `sceneCounts(scene, cuts)`. |
| `tooltips.js` | One shared tooltip for every panel control with a `data-tip` text. |

## How to add

- **A command.** Add a row to `COMMANDS`. A row with `setting` and `value` sets that value. A row with `setting` and no value flips a true or false setting. Any other row needs an entry in `ACTIONS` in `src/main.js`. Put it in the panel through its `group` or a `{ command }` item in `LAYOUT`. `test/ui/commands.test.js` checks that names and keys are unique.
- **A setting control.** Add the setting to `core/settings.js`, then a row to `SETTING_CONTROLS` in `panel.js` with its label, tooltip, step and format, and a `{ setting }` item in `LAYOUT`. The panel test fails until every setting has a place.
- **A panel section.** Add one entry to `LAYOUT` with a title and its items.
