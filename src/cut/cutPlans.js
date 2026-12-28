// Keeps the cut plans for the document's cut lines: for each piece of each
// object, the cut its cut lines make and the triangles of the part that
// goes. Finding a plan runs Manifold, which is slow, so a piece keeps its
// plan while its shape's version, its object's place, the cut lines near it
// and the number of pieces of a drawn line stay the same.
import { Box3, Vector3 } from 'three';
import { pieceWorldBox } from '../modeling/measure.js';
import { FAILED_MESSAGE } from './apply.js';
import { cutLinePoints, planCut } from './plan.js';

const NO_PLANS = Object.freeze({ plans: [], problem: null, loading: false });
const LOADING = Object.freeze({ plans: [], problem: null, loading: true });

// needs:
//   doc             the app/ document, for the scene, the cut lines and shape
//                   versions. It is `doc`, because the layer rules keep the
//                   browser name `document` out of cut/.
//   loadManifold    () => Promise of the loaded Manifold library
//   strokeSegments  () => how many pieces an open drawn line gets, which is
//                   the "Line pieces" setting
export function createCutPlans({ doc, loadManifold, strokeSegments }) {
  let manifold = null;
  // Per object: { placeKey, pieces: [{ piece, box, linesKey, answer }] }.
  const objectEntries = new Map();
  const ready = loadManifold().then((loaded) => {
    manifold = loaded;
  });

  // The plans for the cut lines as they are now: { plans, problem, loading }.
  // `problem` is the first reason a cut cannot happen, or null. Until
  // Manifold loads there are no plans and `loading` is true.
  function current() {
    if (!manifold) return LOADING;
    const segments = strokeSegments();
    const cutLines = doc.cuts().map((cutLine, index) => ({ ...cutLine, index }));
    if (!cutLines.length) {
      objectEntries.clear();
      return NO_PLANS;
    }
    const answers = doc.scene
      .objects()
      .filter((item) => item.shape !== null)
      .flatMap((item) => objectAnswers(item, cutLines, segments));
    forgetGoneObjects();
    return {
      plans: answers.filter((answer) => answer?.plan).map((answer) => answer.plan),
      problem: answers.find((answer) => answer?.problem)?.problem ?? null,
      loading: false,
    };
  }

  // The same as `current`, but waits for Manifold to load first.
  async function find() {
    await ready;
    return current();
  }

  function objectAnswers(item, cutLines, segments) {
    const entry = objectEntry(item);
    return entry.pieces.map((pieceEntry) => {
      const near = cutLines.filter((cutLine) => touchesBox(cutLine, pieceEntry.box, segments));
      const linesKey = JSON.stringify([near, segments]);
      if (pieceEntry.linesKey !== linesKey) {
        pieceEntry.linesKey = linesKey;
        pieceEntry.answer = near.length ? safePlan(item.id, pieceEntry.piece, near, segments) : null;
      }
      return pieceEntry.answer;
    });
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

  // A plan that fails inside Manifold shows as a problem, so one bad cut
  // never stops the app.
  function safePlan(objectId, piece, cutLines, segments) {
    try {
      return planCut({ manifold, scene: doc.scene, objectId, piece, cutLines, strokeSegments: segments });
    } catch (error) {
      console.warn('cut plan failed', error);
      return { problem: FAILED_MESSAGE };
    }
  }

  function forgetGoneObjects() {
    for (const objectId of objectEntries.keys()) if (!doc.scene.hasObject(objectId)) objectEntries.delete(objectId);
  }

  return { ready, current, find };
}

function touchesBox(cutLine, box, segments) {
  return new Box3().setFromPoints(cutLinePoints(cutLine, segments).map((point) => new Vector3(...point))).intersectsBox(box);
}
