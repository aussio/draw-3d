// window.lineCube: a handle on the running app for tests in the browser and
// for bug hunts from the console. It only hands out parts that main.js made,
// and adds a few short ways to do what a user does.
import { toolEvent } from './input/pointer.js';
import { sceneCounts } from './ui/status.js';

// needs:
//   view         the window, which gets `lineCube`
//   doc          the document from app/document.js
//   session      from app/session.js
//   fileActions  from app/fileActions.js
//   objectActions from app/objectActions.js
//   libraryPanel from ui/libraryPanel.js, for the library tiles
//   viewport, picking, snapping  from query/
//   cutPlans     from cut/cutPlans.js; `cutPlans.find()` waits for the plans
//   backgroundEdits from app/backgroundEdits.js; `settled()` waits for a cut
//   currentTool  returns the active tool
//   run          runs a command from ui/commands.js by name
//   openText     opens scene file text as Open file does, camera included
//   ready        a promise that settles once ?scene= has loaded
export function createDebug({ view, doc, session, fileActions, objectActions, libraryPanel, viewport, picking, snapping, cutPlans, backgroundEdits, currentTool, run, openText, ready }) {
  // Draws with the active tool along screen points [[x, y], ...], as a pen
  // drag would: down at the first, a move to each, and up at the last.
  // `keys` is { shift, alt, meta, control }. It returns the tool's feedback
  // from just before the pen lifts.
  function drag(points, keys = {}) {
    const tool = currentTool();
    const event = (screen, pressed) => toolEvent({ screen, pressed, keys, settings: session.settings });
    tool.down(event(points[0], true));
    for (const screen of points.slice(1)) tool.move(event(screen, true));
    const lastFeedback = tool.feedback();
    tool.up(event(points[points.length - 1], false));
    return lastFeedback;
  }

  const lineCube = Object.freeze({
    doc,
    session,
    fileActions,
    objectActions,
    libraryPanel,
    viewport,
    picking,
    snapping,
    cutPlans,
    backgroundEdits,
    ready,
    tool: currentTool,
    counts: () => sceneCounts(doc.scene, doc.cuts()),
    sceneText: () => fileActions.sceneText(),
    openText,
    run,
    drag,
    toScreen: (worldPoint) => viewport.toScreen(worldPoint),
  });
  view.lineCube = lineCube;
  return lineCube;
}
