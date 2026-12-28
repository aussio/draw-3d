// The Draw tool: press, drag out a line, let go to add it. The live line is
// feedback; only letting go edits the document. How the line is drawn is in
// lineDrawing.js, the same as for Cut. This file holds what is Draw's own:
// where a line in empty space starts, and what the finished line becomes.
//
// workObject.js picks the object that a line goes into. That object opens,
// and the line's ends join only its points. The line still lines up with the
// points of every other object. A line that starts and ends on nothing, with
// no object open, makes a new object.
import { createScene } from '../doc/scene.js';
import { boxFromThreeLines, drawLine } from '../modeling/edits.js';
import { createLineDrawing } from './lineDrawing.js';
import { directionText, goesToPoint, joinsOnly } from './snapFeedback.js';
import { workObjectId } from './workObject.js';

// A new line in empty space starts on the ground: the plane y = 0.
const GROUND = Object.freeze({ origin: Object.freeze([0, 0, 0]), normal: Object.freeze([0, 1, 0]) });
// The ground is used only while the camera looks down on it (or up at it)
// by at least this many degrees. A camera that looks across the ground, as
// in the Front and side views, would put the start far behind the scene,
// so the start goes on the plane square to the view through the camera's
// target in place of the ground.
const GROUND_VIEW_MINIMUM_DEGREES = 15;
const GROUND_VIEW_MINIMUM_SINE = Math.sin((GROUND_VIEW_MINIMUM_DEGREES * Math.PI) / 180);

const DRAW_LABEL = 'Draw line';
const BOX_LABEL = 'Finished the box from three lines';
const STATUS_VERB = 'Line';

// context: { document, session, viewport, picking, snapping }, as every tool
// gets.
export function createDrawTool(context) {
  const { document, session, viewport } = context;
  const drawing = createLineDrawing(context, {
    startInEmptySpace,
    snapOptions: (start) => ({ preferObjectId: workObjectId(session, start) }),
    joins: (start, end) => joinsOnly(document.scene, workObjectId(session, start, end)),
    look: (end, { lineDirection }) => ({ style: lineStyle(end, lineDirection), lead: directionText(STATUS_VERB, end, lineDirection) }),
    finish: addLine,
  });

  // In empty space the start goes on the ground while the camera looks
  // down on it, and else, or when the pen points above the horizon, on
  // the plane square to the view.
  function startInEmptySpace(snapAt, viewPlane) {
    const onGround = Math.abs(viewport.lookDirection()[1]) >= GROUND_VIEW_MINIMUM_SINE ? snapAt(GROUND) : null;
    return onGround ?? snapAt(viewPlane);
  }

  function lineStyle(end, lineDirection) {
    if (goesToPoint(end, lineDirection)) return 'point';
    return end.axis ?? 'free';
  }

  // The "Make new object" button belongs to Draw, so it goes with the tool.
  function stop() {
    drawing.cancel();
    if (session.looseLine) session.setLooseLine(null);
  }

  // --- the edit ---------------------------------------------------------------

  // Adds the finished line as one undo step, and returns whether it went in.
  // With box from three lines on, the same step also finishes a box at either
  // end of the line. The object that the line went into opens. A line that
  // touched nothing in an object that was there before offers the "Make new
  // object" button. Neither is part of the undo step: the session holds both,
  // and undo leaves the session alone.
  function addLine(line, lineSettings) {
    const request = lineRequest(line, lineSettings);
    const makesBox = lineSettings.boxFromThreeLines && wouldMakeBox(request, lineSettings.patchDetail);
    const added = document.edit(makesBox ? BOX_LABEL : DRAW_LABEL, (scene) => {
      const firstNewId = request.objectId === null ? null : scene.shapeOfObject(request.objectId).nextId;
      const drawn = drawLine(scene, request);
      if (drawn && makesBox) finishBox(scene, drawn, lineSettings.patchDetail);
      return drawn && { drawn, loose: !makesBox && firstNewId !== null && isLoose(scene.shapeOfObject(drawn.objectId), drawn.edgeId, firstNewId) };
    });
    if (!added) return false;
    if (added.drawn.objectId !== session.openObjectId) session.setOpenObject(added.drawn.objectId);
    if (added.loose) session.setLooseLine(added.drawn);
    return true;
  }

  // The drawLine arguments, in the space of the object the line goes into.
  function lineRequest({ start, end, fit }, lineSettings) {
    const scene = document.scene;
    const objectId = workObjectId(session, start, end);
    const space = objectId === null ? null : scene.space(objectId);
    const toObject = (position) => (space ? space.toObject(position) : [...position]);
    const { curve, segments } = fit(toObject(start.position), toObject(end.position), space);
    return { objectId, start: lineEnd(start, objectId, toObject), end: lineEnd(end, objectId, toObject), curve, segments, detail: lineSettings.patchDetail };
  }

  // An end on a point of the object the line goes into joins it. An end
  // anywhere else, including on a point of another object, is a new
  // position.
  function lineEnd(snapped, objectId, toObject) {
    if (snapped.point && snapped.point.objectId === objectId) return { pointId: snapped.point.id };
    return { position: toObject(snapped.position) };
  }

  // Tries the line on a copy of the scene, so the undo step can carry the
  // right name before the real edit runs.
  function wouldMakeBox(request, detail) {
    const copy = createScene(document.scene.toData());
    const drawn = drawLine(copy, request);
    return Boolean(drawn) && finishBox(copy, drawn, detail);
  }

  function finishBox(scene, { objectId, edgeId }, detail) {
    const edge = scene.shapeOfObject(objectId).edge(edgeId);
    return boxFromThreeLines(scene, { objectId, pointId: edge.a, detail }) || boxFromThreeLines(scene, { objectId, pointId: edge.b, detail });
  }

  return { name: 'draw', start: drawing.cancel, stop, down: drawing.down, move: drawing.move, up: drawing.up, cancel: drawing.cancel, clear: drawing.cancel, feedback: () => drawing.feedback() };
}

// Whether a new line is apart from all that its shape held before: every
// point of the line's connected piece is new. `firstNewId` is the shape's
// next id from before the line. A face joins the lines of its outline and
// its holes, so a loop that became a hole in an older face is not loose. The
// shape must have another piece, or there is nothing to move the line away
// from.
export function isLoose(shape, edgeId, firstNewId) {
  const pieces = shape.connectedPieces();
  const own = pieces.find((piece) => piece.edgeIds.includes(edgeId));
  return pieces.length > 1 && own.pointIds.every((pointId) => pointId >= firstNewId);
}
