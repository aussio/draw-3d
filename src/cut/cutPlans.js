// Keeps the cut plans for the document's cut lines: for each piece of each
// object, the cuts its cut lines make and the triangles of the parts that
// go. Finding plans is slow, so it runs as a job in a worker, one piece at a
// time. A piece keeps its plans while its shape's version, its object's
// place, the cut lines near it and the number of pieces of a drawn line stay
// the same.
import { Box3, Vector3 } from 'three';
import { pieceWorldBox } from '../modeling/measure.js';
import { FAILED_MESSAGE } from './apply.js';
import { FIND_CUTS } from './cutJobs.js';
import { cutLinePoints } from './plan.js';

// A search whose piece or cut lines changed gets this much longer to end, in
// milliseconds. Most end sooner, and stopping one costs a new worker.
const OUTDATED_TIME_LIMIT = 500;

// What a piece with no cut line near it has.
const NO_ANSWER = Object.freeze({ plans: [], problem: null });
// What a piece has after a search that ran past the time limit or broke. The
// piece keeps it, so the same search does not start again.
const STOPPED_ANSWERS = Object.freeze({
  timeLimit: Object.freeze({ plans: [], problem: 'Cut looked too long for the part to take out, so it stopped. Try other cut lines.' }),
  failed: Object.freeze({ plans: [], problem: FAILED_MESSAGE }),
});

// needs:
//   doc             the app/ document, for the scene, the cut lines and shape
//                   versions. It is `doc`, because the layer rules keep the
//                   browser name `document` out of cut/.
//   jobs            { run(name, input) } from app/workerJobs.js, which runs
//                   the jobs of `findingJobs` in cutJobs.js
//   strokeSegments  () => how many pieces an open drawn line gets, which is
//                   the "Line pieces" setting
export function createCutPlans({ doc, jobs, strokeSegments }) {
  // Per object: { placeKey, pieces: [{ piece, box, linesKey, answer }] }. The
  // answer is null until its search ends.
  const objectEntries = new Map();
  // The search that runs: { pieceEntry, linesKey, cancel, outdated }, or null.
  let search = null;
  const listeners = new Set();

  // The plans for the cut lines as they are now: { plans, problem, loading }.
  // `problem` is the first reason a cut cannot happen, or null. While a piece
  // has no answer yet, `loading` is true and the piece gives no plans. This
  // call also starts the search for it.
  function current() {
    const segments = strokeSegments();
    const cutLines = doc.cuts().map((cutLine, index) => ({ ...cutLine, index }));
    if (!cutLines.length) objectEntries.clear();
    const pieces = cutLines.length ? piecesNow(cutLines, segments) : [];
    const waiting = pieces.filter(({ pieceEntry }) => !pieceEntry.answer);
    updateSearch(waiting, segments);
    const answers = pieces.map(({ pieceEntry }) => pieceEntry.answer ?? NO_ANSWER);
    return {
      plans: answers.flatMap((answer) => answer.plans),
      problem: answers.find((answer) => answer.problem)?.problem ?? null,
      loading: waiting.length > 0,
    };
  }

  // The same as `current`, but waits until every piece has its answer.
  async function find() {
    let found = current();
    while (found.loading) {
      await new Promise((resolve) => {
        const stopListening = onAnswer(() => {
          stopListening();
          resolve();
        });
      });
      found = current();
    }
    return found;
  }

  // Calls `listener` with no arguments each time a search ends. Returns a
  // function that stops the calls.
  function onAnswer(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  // --- the search -------------------------------------------------------------

  // Starts the search for the first waiting piece when none runs. A search
  // that no piece waits for any more must end soon.
  function updateSearch(waiting, segments) {
    if (!search) {
      if (waiting.length) startSearch(waiting[0], segments);
      return;
    }
    const wanted = waiting.some(({ pieceEntry }) => pieceEntry === search.pieceEntry && pieceEntry.linesKey === search.linesKey);
    if (wanted || search.outdated) return;
    search.outdated = true;
    setTimeout(search.cancel, OUTDATED_TIME_LIMIT);
  }

  async function startSearch({ item, pieceEntry, near }, segments) {
    const { piece, linesKey } = pieceEntry;
    const job = jobs.run(FIND_CUTS, { model: doc.scene.extract([item.id]), objectId: item.id, piece, cutLines: near, strokeSegments: segments });
    search = { pieceEntry, linesKey, cancel: job.cancel, outdated: false };
    const outcome = await job.result;
    search = null;
    // A piece that changed has a new entry or a new key, so an old answer
    // never shows. A cancelled search leaves the piece waiting.
    if (pieceEntry.linesKey === linesKey) pieceEntry.answer = outcome.stopped ? (STOPPED_ANSWERS[outcome.stopped] ?? null) : outcome.value;
    if (outcome.error) console.warn('finding cuts failed', outcome.error);
    current();
    for (const listener of [...listeners]) listener();
  }

  // --- the pieces -------------------------------------------------------------

  // Every piece as it is now, with the cut lines near it.
  function piecesNow(cutLines, segments) {
    const items = doc.scene.objects().filter((item) => item.shape !== null);
    forgetGoneObjects();
    return items.flatMap((item) =>
      objectEntry(item).pieces.map((pieceEntry) => {
        const near = cutLines.filter((cutLine) => touchesBox(cutLine, pieceEntry.box, segments));
        const linesKey = JSON.stringify([near, segments]);
        if (pieceEntry.linesKey !== linesKey) {
          pieceEntry.linesKey = linesKey;
          pieceEntry.answer = near.length ? null : NO_ANSWER;
        }
        return { item, pieceEntry, near };
      }),
    );
  }

  // The object's pieces, found again when its shape or its place changes.
  function objectEntry(item) {
    const placeKey = JSON.stringify([item.shape, doc.shapeVersion(item.shape), item.transform]);
    const known = objectEntries.get(item.id);
    if (known?.placeKey === placeKey) return known;
    const shape = doc.scene.shape(item.shape);
    const space = doc.scene.space(item.id);
    const pieces = shape.connectedPieces().map((piece) => ({ piece, box: pieceWorldBox(shape, piece, space), linesKey: null, answer: null }));
    const entry = { placeKey, pieces };
    objectEntries.set(item.id, entry);
    return entry;
  }

  function forgetGoneObjects() {
    for (const objectId of objectEntries.keys()) if (!doc.scene.hasObject(objectId)) objectEntries.delete(objectId);
  }

  return { current, find, onAnswer };
}

function touchesBox(cutLine, box, segments) {
  return new Box3().setFromPoints(cutLinePoints(cutLine, segments).map((point) => new Vector3(...point))).intersectsBox(box);
}
