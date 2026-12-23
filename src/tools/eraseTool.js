// The Erase tool: tap or scrub over points and lines to erase them. A point
// under the pen goes with its lines; otherwise every line under the pen goes.
// The scene changes live, and the whole scrub is one undo step.
import { erase } from '../doc/edits.js';

const ERASE_LABEL = 'Erase';

const EMPTY_FEEDBACK = Object.freeze({ lines: [], plane: null, markers: [], highlight: [], status: '', cursor: 'default' });

// context: { document, session, viewport, picking, snapping }. Only the
// document and picking are used; the context is the same for every tool.
export function createEraseTool({ document, picking }) {
  // The point under the pen while no scrub runs, as { tag, position }.
  let hover = null;
  // Whether the pen is down and the document has the scrub open.
  let scrubbing = false;

  function down(event) {
    if (scrubbing) return;
    scrubbing = true;
    hover = null;
    document.begin(ERASE_LABEL);
    eraseAlong(event.samples);
  }

  function move(event) {
    if (scrubbing) eraseAlong(event.samples);
    else hover = picking.pointNear(event.screen);
  }

  // Each pen spot since the last event, so a fast scrub still catches the
  // lines it passes over.
  function eraseAlong(screens) {
    for (const screen of screens) eraseAt(screen);
  }

  // The point under the pen, or else every line under it. Each erase runs
  // on the current state, so a scrub adds up.
  function eraseAt(screen) {
    const point = picking.pointNear(screen);
    if (point) {
      eraseTag(point.tag);
      return;
    }
    // One spot can sit on several lines, such as where two lines cross. An
    // erase that did nothing, because the scrub failed, ends the search.
    const erased = new Set();
    for (let line = picking.edgeNear(screen); line && !erased.has(tagKey(line.tag)); line = picking.edgeNear(screen)) {
      erased.add(tagKey(line.tag));
      eraseTag(line.tag);
    }
  }

  function eraseTag({ objectId, kind, id }) {
    const ids = kind === 'point' ? { pointIds: [id] } : { edgeIds: [id] };
    document.update((scene) => erase(scene, { objectId, ...ids }));
  }

  function up() {
    if (!scrubbing) return;
    scrubbing = false;
    document.commit();
  }

  // Puts back what the scrub erased; the document records no step.
  function cancel() {
    if (scrubbing) document.cancel();
    scrubbing = false;
    hover = null;
  }

  function feedback() {
    if (scrubbing || !hover) return EMPTY_FEEDBACK;
    return { ...EMPTY_FEEDBACK, markers: [{ position: hover.position, kind: 'snapped' }] };
  }

  return { name: 'erase', start: cancel, stop: cancel, down, move, up, cancel, clear: cancel, feedback };
}

// Ids never come back after an erase, so a tag names one item for good.
function tagKey({ objectId, kind, id }) {
  return `${objectId}/${kind}/${id}`;
}
