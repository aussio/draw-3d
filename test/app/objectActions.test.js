// The object actions: Done, Join, Separate, Clean up, Delete
// and Make new object. Each edit is one undo step, and the selection follows its
// items to their new ids.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../src/app/document.js';
import { createObjectActions } from '../../src/app/objectActions.js';
import { createSession } from '../../src/app/session.js';
import { drawLine, insertSceneData } from '../../src/modeling/edits.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { sceneCounts } from '../../src/ui/status.js';
import { readShapeFile } from '../doc/shapeChecks.js';
import { memoryStorage } from './fakes.js';
import { errorText } from '../../src/core/statusText.js';

const BOX_OBJECT = 'o2';
// The second box sits this far along X, so no point of it meets the first.
const SECOND_BOX_OFFSET = [3, 0, 0];
const BOX_POINT = 6;
const BOX_COUNTS = { points: 8, lines: 12, faces: 6 };
// A line in the box's object, well away from the box, so it touches nothing.
const LOOSE_START = [0, 3, 0];
const LOOSE_END = [1, 3, 0];
// The user's empty cube from a bug report. Its one object has no name. Clean
// up at 1 mm removes 7 points, 10 lines and 3 faces from it (see
// test/modeling/cleanUp.test.js).
const EMPTY_CUBE_FILE = 'bugs/empty-cube.json';
const EMPTY_CUBE_OBJECT = 'o2';
const EMPTY_CUBE_COUNTS = { points: 60, lines: 94, faces: 32 };
const EMPTY_CUBE_CLEAN = { points: 53, lines: 84, faces: 29 };
// The user's thin walls scene from a bug report. Its one object is named
// "empty cube". Clean up removes the 4 walls inside its solid (see
// test/modeling/cleanUp.test.js).
const THIN_WALLS_FILE = 'bugs/thin-walls.json';
const THIN_WALLS_OBJECT = 'o2';
const THIN_WALLS = [446, 450, 451, 452];
// Every line of a closed solid has exactly 2 faces.
const SOLID_FACES = 2;
// Box ids from test/shapes/buildShapes.js: line 9 runs between the front
// face 13 and the bottom face 26.
const BOX_LINE = 9;
const BOX_FRONT = 13;
const BOX_BOTTOM = 26;
// The user's two untidy corners, in an object named "empty cube". At the
// 1 mm default nothing is close enough to join. At 26 mm each corner
// becomes one point (see test/modeling/cleanUpPreview.test.js).
const CORNERS_FILE = 'bugs/cleanup-corners.json';
const CORNERS_OBJECT = 'o2';
const CORNERS_COUNTS = { points: 59, lines: 98, faces: 40 };
// The same file also has the 4 thin walls, which Clean up removes at any
// distance (see THIN_WALLS above). These counts are after they go.
const CORNERS_NO_WALLS = { points: 59, lines: 98, faces: 36 };
// At 26 mm, line 371 stays beside line 339 (see test/modeling/cleanUpPreview.test.js),
// so 2 lines go and not 3.
const CORNERS_CLEAN = { points: 56, lines: 96, faces: 36 };
const CORNER_JOIN_TEXT = 'Cleaned up empty cube: removed 3 points and 2 lines.';
const CORNER_WALLS_TEXT = 'Cleaned up empty cube: removed 4 faces.';
const CORNER_DISTANCE = 0.026;
const CORNER_POINTS = [248, 309, 322, 336, 370];

// The box, or the shape in `file`, and with `twoBoxes` a second box beside it.
function setUp({ twoBoxes = false, file = 'box.json' } = {}) {
  const document = createDocument({ model: readShapeFile(file).model });
  const session = createSession({ prefs: createPrefs({ openStorage: () => memoryStorage() }), document });
  const actions = createObjectActions({ document, session });
  let secondBox = null;
  if (twoBoxes) {
    const { objectIds } = document.edit('Add box', (scene) => insertSceneData(scene, { model: readShapeFile('box.json').model, offset: SECOND_BOX_OFFSET }));
    secondBox = objectIds[0];
  }
  return { document, session, actions, secondBox };
}

function counts(document) {
  const { points, lines, faces } = sceneCounts(document.scene, document.cuts());
  return { points, lines, faces };
}

function pointTag(objectId, id = BOX_POINT) {
  return { objectId, kind: 'point', id };
}

// Draws a line in the box that touches nothing else in it, as the Draw tool
// would, and returns it.
function drawLooseLine({ document, session }) {
  session.setOpenObject(BOX_OBJECT);
  const drawn = document.edit('Draw line', (scene) => drawLine(scene, { objectId: BOX_OBJECT, start: { position: LOOSE_START }, end: { position: LOOSE_END } }));
  session.setLooseLine(drawn);
  return drawn;
}

describe('Done', () => {
  it('closes the open object', () => {
    const { session, actions } = setUp();
    session.setOpenObject(BOX_OBJECT);
    expect(actions.done()).toBe('Done with Box. The next line starts a new object, unless it starts or ends on a point of an object.');
    expect(session.openObjectId).toBeNull();
  });

  it('says so when nothing is open', () => {
    expect(setUp().actions.done()).toEqual(errorText('No object is open.'));
  });
});

describe('Join', () => {
  it('joins the objects that hold the selection in one undo step, and undo splits them again', () => {
    const { document, session, actions, secondBox } = setUp({ twoBoxes: true });
    session.setSelection([pointTag(BOX_OBJECT), pointTag(secondBox)]);
    const twoObjects = document.toData();
    expect(actions.join()).toBe('Joined 2 objects into Box.');
    expect(document.scene.objects().map((object) => object.id)).toEqual([BOX_OBJECT]);
    expect(counts(document)).toEqual({ points: BOX_COUNTS.points * 2, lines: BOX_COUNTS.lines * 2, faces: BOX_COUNTS.faces * 2 });
    expect(document.status.message).toBe('Join objects');
    document.undo();
    expect(document.toData()).toEqual(twoObjects);
  });

  it('moves the selection to the new ids', () => {
    const { document, session, actions, secondBox } = setUp({ twoBoxes: true });
    session.setSelection([pointTag(BOX_OBJECT), pointTag(secondBox)]);
    actions.join();
    const shape = document.scene.shapeOfObject(BOX_OBJECT);
    expect(session.selection).toHaveLength(2);
    expect(session.selection.every((tag) => tag.objectId === BOX_OBJECT && shape.hasPoint(tag.id))).toBe(true);
    const [kept, moved] = session.selection.map((tag) => shape.pointPosition(tag.id));
    expect(kept).toEqual([1, 0, 1]);
    expect(moved).toEqual([1 + SECOND_BOX_OFFSET[0], 0, 1]);
  });

  it('keeps the open object as the one that stays', () => {
    const { document, session, actions, secondBox } = setUp({ twoBoxes: true });
    session.setOpenObject(secondBox);
    session.setSelection([pointTag(BOX_OBJECT), pointTag(secondBox)]);
    actions.join();
    expect(document.scene.objects().map((object) => object.id)).toEqual([secondBox]);
    expect(session.openObjectId).toBe(secondBox);
  });

  it('needs parts of two objects, and makes no undo step otherwise', () => {
    const { document, session, actions } = setUp();
    session.setSelection([pointTag(BOX_OBJECT)]);
    expect(actions.join()).toEqual(errorText('Select parts of two or more objects to join them.'));
    expect(document.canUndo).toBe(false);
  });
});

describe('Separate', () => {
  it('splits the open object into its loose pieces in one undo step, and undo puts them back', () => {
    const { document, session, actions, secondBox } = setUp({ twoBoxes: true });
    session.setSelection([pointTag(BOX_OBJECT), pointTag(secondBox)]);
    actions.join();
    session.setOpenObject(BOX_OBJECT);
    const joined = document.toData();
    expect(actions.separate()).toBe('Separated Box into 2 objects.');
    expect(document.scene.objects()).toHaveLength(2);
    expect(document.status.message).toBe('Separate');
    expect(session.openObjectId).toBe(BOX_OBJECT);
    document.undo();
    expect(document.toData()).toEqual(joined);
  });

  it('moves the selection with the pieces', () => {
    const { document, session, actions, secondBox } = setUp({ twoBoxes: true });
    session.setSelection([pointTag(BOX_OBJECT), pointTag(secondBox)]);
    actions.join();
    const before = session.selection.map((tag) => document.scene.shapeOfObject(tag.objectId).pointPosition(tag.id));
    actions.separate();
    const [first, second] = document.scene.objects().map((object) => object.id);
    expect(session.selection.map((tag) => tag.objectId)).toEqual([first, second]);
    expect(session.selection.map((tag) => document.scene.shapeOfObject(tag.objectId).pointPosition(tag.id))).toEqual(before);
  });

  it('works on the one selected object when nothing is open', () => {
    const { document, session, actions } = setUp();
    drawLooseLine({ document, session });
    session.setOpenObject(null);
    session.setSelection([pointTag(BOX_OBJECT)]);
    expect(actions.separate()).toBe('Separated Box into 2 objects.');
  });

  it('says so for an object of one piece, and makes no undo step', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(BOX_OBJECT);
    expect(actions.separate()).toEqual(errorText('Box is one piece, so there is nothing to separate.'));
    expect(document.canUndo).toBe(false);
  });

  it('needs an open or a selected object', () => {
    expect(setUp().actions.separate()).toEqual(errorText('Open an object, or select one, to separate its loose pieces.'));
  });
});

describe('Make new object', () => {
  it('moves the loose line into its own object in one undo step, and undo takes it back', () => {
    const { document, session, actions } = setUp();
    const drawn = drawLooseLine({ document, session });
    const withLine = document.toData();
    const message = actions.makeNewObject();
    const objectIds = document.scene.objects().map((object) => object.id);
    expect(objectIds).toHaveLength(2);
    const newObjectId = objectIds[1];
    expect(message).toBe(`Moved the line into Object ${newObjectId.slice(1)}.`);
    expect(document.scene.object(newObjectId).name).toBe('');
    expect(document.scene.shapeOfObject(newObjectId).edges().map((edge) => edge.id)).toEqual([drawn.edgeId]);
    expect(counts(document)).toEqual({ points: BOX_COUNTS.points + 2, lines: BOX_COUNTS.lines + 1, faces: BOX_COUNTS.faces });
    expect(session.openObjectId).toBe(newObjectId);
    expect(session.looseLine).toBeNull();
    expect(document.status.message).toBe('Make new object');
    document.undo();
    expect(document.toData()).toEqual(withLine);
    expect(document.scene.shapeOfObject(BOX_OBJECT).hasEdge(drawn.edgeId)).toBe(true);
    expect(session.openObjectId).toBeNull();
  });

  it('moves the selection with the line', () => {
    const { document, session, actions } = setUp();
    const drawn = drawLooseLine({ document, session });
    session.setSelection([{ objectId: BOX_OBJECT, kind: 'edge', id: drawn.edgeId }, pointTag(BOX_OBJECT)]);
    actions.makeNewObject();
    expect(session.selection).toEqual([{ objectId: session.openObjectId, kind: 'edge', id: drawn.edgeId }, pointTag(BOX_OBJECT)]);
  });

  it('does nothing without a loose line', () => {
    const { document, actions } = setUp();
    expect(actions.makeNewObject()).toEqual(errorText('There is no new line to move into its own object.'));
    expect(document.canUndo).toBe(false);
  });
});

describe('Clean up', () => {
  it('cleans up the open object in one undo step, and undo puts it back', () => {
    const { document, session, actions } = setUp({ file: EMPTY_CUBE_FILE });
    session.setOpenObject(EMPTY_CUBE_OBJECT);
    const before = document.toData();
    expect(counts(document)).toEqual(EMPTY_CUBE_COUNTS);
    expect(actions.cleanUp()).toBe('Cleaned up Object 2: removed 7 points, 10 lines and 3 faces.');
    expect(counts(document)).toEqual(EMPTY_CUBE_CLEAN);
    expect(document.status.message).toBe('Clean up');
    document.undo();
    expect(document.toData()).toEqual(before);
  });

  it('says so when there is nothing to clean up, and makes no undo step', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(BOX_OBJECT);
    expect(actions.cleanUp()).toBe('Box is already clean, so nothing changed.');
    expect(document.canUndo).toBe(false);
  });

  it('needs an open object', () => {
    const { document, actions } = setUp();
    expect(actions.cleanUp()).toEqual(errorText('Open an object first, then clean it up.'));
    expect(document.canUndo).toBe(false);
  });

  it('joins points closer than the Clean up distance setting', () => {
    const { document, session, actions } = setUp({ file: CORNERS_FILE });
    session.setOpenObject(CORNERS_OBJECT);
    expect(actions.cleanUp()).toBe(CORNER_WALLS_TEXT);
    expect(actions.cleanUp()).toBe('empty cube is already clean, so nothing changed.');
    session.setSetting('cleanUpDistance', CORNER_DISTANCE);
    expect(actions.cleanUp()).toBe(CORNER_JOIN_TEXT);
    expect(counts(document)).toEqual(CORNERS_CLEAN);
    document.undo();
    expect(counts(document)).toEqual(CORNERS_NO_WALLS);
    document.undo();
    expect(counts(document)).toEqual(CORNERS_COUNTS);
  });
});

describe('the clean up preview', () => {
  it('shows what Clean up would change at the Clean up distance, without changing the document', () => {
    const { document, session, actions } = setUp({ file: CORNERS_FILE });
    session.setOpenObject(CORNERS_OBJECT);
    expect(actions.cleanUpPreviewText()).toBe('Clean up would remove 4 faces from empty cube.');
    expect(actions.cleanUp()).toBe(CORNER_WALLS_TEXT);
    const before = document.toData();
    expect(actions.cleanUpPreview().points).toEqual([]);
    expect(actions.cleanUpPreviewText()).toBe('empty cube is already clean at this distance.');
    session.setSetting('cleanUpDistance', CORNER_DISTANCE);
    const preview = actions.cleanUpPreview();
    expect(preview.points).toEqual(CORNER_POINTS);
    expect(actions.cleanUpPreviewText()).toBe('Clean up would remove 3 points and 2 lines from empty cube.');
    expect(document.toData()).toEqual(before);
    // The preview added no undo step: one undo takes back the walls' Clean up.
    document.undo();
    expect(counts(document)).toEqual(CORNERS_COUNTS);
    document.redo();
    expect(document.toData()).toEqual(before);
    // What the button then does matches the preview.
    expect(actions.cleanUp()).toBe(CORNER_JOIN_TEXT);
    expect(preview.points.filter((pointId) => !document.scene.shapeOfObject(CORNERS_OBJECT).hasPoint(pointId))).toHaveLength(preview.removed.points);
  });

  it('runs Clean up again only when the distance or the shape changes', () => {
    const { document, session, actions } = setUp({ file: CORNERS_FILE });
    session.setOpenObject(CORNERS_OBJECT);
    session.setSetting('cleanUpDistance', CORNER_DISTANCE);
    const first = actions.cleanUpPreview();
    expect(actions.cleanUpPreview()).toBe(first);
    actions.cleanUp();
    const afterCleanUp = actions.cleanUpPreview();
    expect(afterCleanUp).not.toBe(first);
    expect(afterCleanUp.removed.changed).toBe(false);
    document.undo();
    expect(actions.cleanUpPreview()).toEqual(first);
  });

  it('needs an open object', () => {
    const { actions } = setUp({ file: CORNERS_FILE });
    expect(actions.cleanUpPreview()).toBeNull();
    expect(actions.cleanUpPreviewText()).toEqual(errorText('Open an object first, then clean it up.'));
  });
});

describe('Delete', () => {
  it('deletes a selected face alone in one undo step, and undo brings it back', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(BOX_OBJECT);
    session.setSelection([{ objectId: BOX_OBJECT, kind: 'face', id: BOX_FRONT }]);
    const before = document.toData();
    expect(actions.deleteSelection()).toBe('Deleted 1 face from Box.');
    expect(counts(document)).toEqual({ ...BOX_COUNTS, faces: BOX_COUNTS.faces - 1 });
    expect(document.scene.shapeOfObject(BOX_OBJECT).facesUsingEdge(BOX_LINE)).toEqual([BOX_BOTTOM]);
    expect(document.status.message).toBe('Delete');
    expect(session.selection).toEqual([]);
    document.undo();
    expect(document.toData()).toEqual(before);
    expect(document.canUndo).toBe(false);
  });

  it('deletes a selected line the same way Erase does', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(BOX_OBJECT);
    session.setSelection([{ objectId: BOX_OBJECT, kind: 'edge', id: BOX_LINE }]);
    expect(actions.deleteSelection()).toBe('Deleted 1 line from Box.');
    const shape = document.scene.shapeOfObject(BOX_OBJECT);
    expect(shape.hasEdge(BOX_LINE)).toBe(false);
    expect(shape.hasFace(BOX_FRONT)).toBe(false);
    expect(shape.hasFace(BOX_BOTTOM)).toBe(false);
  });

  it('deletes only what is selected in the open object', () => {
    const { document, session, actions, secondBox } = setUp({ twoBoxes: true });
    session.setOpenObject(BOX_OBJECT);
    session.setSelection([pointTag(BOX_OBJECT), pointTag(secondBox)]);
    expect(actions.deleteSelection()).toBe('Deleted 1 point from Box.');
    expect(document.scene.shapeOfObject(BOX_OBJECT).hasPoint(BOX_POINT)).toBe(false);
    expect(document.scene.shapeOfObject(secondBox).hasPoint(BOX_POINT)).toBe(true);
  });

  it('removes a thin wall of the thin walls scene and leaves the solid', () => {
    const { document, session, actions } = setUp({ file: THIN_WALLS_FILE });
    session.setOpenObject(THIN_WALLS_OBJECT);
    session.setSelection(THIN_WALLS.map((id) => ({ objectId: THIN_WALLS_OBJECT, kind: 'face', id })));
    expect(actions.deleteSelection()).toBe('Deleted 4 faces from empty cube.');
    const shape = document.scene.shapeOfObject(THIN_WALLS_OBJECT);
    for (const edge of shape.edges()) expect(shape.facesUsingEdge(edge.id)).toHaveLength(SOLID_FACES);
  });

  it('needs an open object and a selection in it, and makes no undo step otherwise', () => {
    const { document, session, actions, secondBox } = setUp({ twoBoxes: true });
    session.setSelection([pointTag(BOX_OBJECT)]);
    expect(actions.deleteSelection()).toEqual(errorText('Open an object, then select the points, lines or faces to delete.'));
    session.setOpenObject(BOX_OBJECT);
    session.setSelection([pointTag(secondBox)]);
    expect(actions.deleteSelection()).toEqual(errorText('Select a point, line or face in the open object to delete it.'));
    session.setSelection([]);
    expect(actions.deleteSelection()).toEqual(errorText('Select a point, line or face in the open object to delete it.'));
    expect(document.canUndo).toBe(true);
    document.undo();
    expect(document.canUndo).toBe(false);
  });
});

describe('Clean up on the thin walls scene', () => {
  it('counts the walls it removes', () => {
    const { session, actions } = setUp({ file: THIN_WALLS_FILE });
    session.setOpenObject(THIN_WALLS_OBJECT);
    expect(actions.cleanUp()).toBe('Cleaned up empty cube: removed 4 faces.');
  });
});

describe('targets', () => {
  const tag = (objectId, kind, id) => ({ objectId, kind, id });

  it('has nothing to work on with nothing selected or open', () => {
    const { actions } = setUp();
    expect(actions.targets()).toEqual({ selection: null, open: false, ready: new Set() });
  });

  it('counts a selection outside the open object by object', () => {
    const { session, actions, secondBox } = setUp({ twoBoxes: true });
    session.setSelection([tag(BOX_OBJECT, 'face', BOX_FRONT), tag(BOX_OBJECT, 'point', BOX_POINT)]);
    expect(actions.targets()).toEqual({ selection: '1 object', open: false, ready: new Set(['separate', 'copy']) });
    session.setSelection([tag(BOX_OBJECT, 'face', BOX_FRONT), tag(secondBox, 'face', session.selection[0].id)]);
    expect(actions.targets()).toEqual({ selection: '2 objects', open: false, ready: new Set(['join', 'copy']) });
  });

  it('counts the items in the open object, or the object when all of it is selected', () => {
    const { document, session, actions } = setUp();
    session.setOpenObject(BOX_OBJECT);
    expect(actions.targets()).toEqual({ selection: null, open: true, ready: new Set(['separate', 'cleanUp', 'copy']) });
    session.setSelection([tag(BOX_OBJECT, 'edge', BOX_LINE), tag(BOX_OBJECT, 'face', BOX_FRONT)]);
    expect(actions.targets()).toEqual({ selection: '1 line and 1 face', open: true, ready: new Set(['separate', 'cleanUp', 'deleteSelection', 'copy']) });
    const shape = document.scene.shapeOfObject(BOX_OBJECT);
    session.setSelection([
      ...shape.points().map(({ id }) => tag(BOX_OBJECT, 'point', id)),
      ...shape.edges().map(({ id }) => tag(BOX_OBJECT, 'edge', id)),
      ...shape.faces().map(({ id }) => tag(BOX_OBJECT, 'face', id)),
    ]);
    expect(actions.targets().selection).toBe('1 object');
  });
});
