// Each cut line cuts as the user drew it, pushed straight through: bowed
// lines, circles, and the lines on other sides that trim them. Every cut
// checks the removed volume and that what stays is a clean solid.
import { describe, expect, it } from 'vitest';
import { CLOSED_LINE_SEGMENTS } from '../../src/core/curves.js';
import { cutEdit } from '../../src/cut/apply.js';
import { drawLine } from '../../src/modeling/edits.js';
import { boxDocument, circleArea, circleLine, counts, cutPlansFor, cutWith, expectSoundShape, shapeOf, solidVolume, STROKE_SEGMENTS, turned } from './cutHelpers.js';

const VOLUME_DIGITS = 6;
// A saved line keeps its bends to 4 decimals and is cut into even pieces, so
// the solid that stays agrees to fewer.
const LEFT_VOLUME_DIGITS = 3;
// A cut through a saved round hole meets the hole as it was saved.
const SAVED_HOLE_DIGITS = 4;

const RADIUS = 0.25;
const TOP_CIRCLE = circleLine([0.5, 0.5, 1], RADIUS);
// The front is the side at y = 0.
const FRONT = { u: [1, 0, 0], v: [0, 0, 1] };
const FRONT_NORMAL = [0, -1, 0];

// A line across the top at x = 0.4. Its one bend in the middle moves it
// sideways, which adds or takes away a triangle.
const BOWED_AT = 0.4;
const BOW = 0.1;
const bowedLine = (side) => ({ a: [BOWED_AT, 0, 1], b: [BOWED_AT, 1, 1], curve: { type: 'path', n: [0, 0, 1], points: [[0.5, side * BOW]] } });

const FRONT_HALFWAY = { a: [0, 0, 0.5], b: [1, 0, 0.5] };
// The same line with a wave that is the same above and below.
const FRONT_WAVE = { ...FRONT_HALFWAY, curve: { type: 'path', n: FRONT_NORMAL, points: [[0.25, 0.1], [0.75, -0.1]] } };
// The same line with a step up or down under the whole circle. The steps are
// as long as 4 of its 16 pieces, or 8 for the level part, so the pieces meet
// the bends.
const STEP = 1 / 3;
const frontStep = (side) => ({ ...FRONT_HALFWAY, curve: { type: 'path', n: FRONT_NORMAL, points: [[0.25, side * STEP], [0.75, side * STEP]] } });
const DEPTH = 0.4;
const DEPTH_LINE = { a: [0.5, 0, 1], b: [0.5, 0, 1 - DEPTH] };
// A line on the front that loops over itself.
const CROSSING_LINE = { ...FRONT_HALFWAY, curve: { type: 'path', n: FRONT_NORMAL, points: [[0.7, 0], [0.7, 0.3], [0.3, 0.3], [0.3, -0.2]] } };

async function expectCut(document, cutLines, removedVolume, { cleanUp = false, digits = VOLUME_DIGITS } = {}) {
  const before = await solidVolume(shapeOf(document));
  const found = await cutWith(document, cutPlansFor(document), cutLines, { cleanUp });
  expect(found.problem).toBeNull();
  expect(found.plans).toHaveLength(1);
  expect(document.status.error).toBeNull();
  expect(document.cuts()).toEqual([]);
  expect(found.plans[0].removedVolume).toBeCloseTo(removedVolume, digits);
  expectSoundShape(shapeOf(document));
  expect(await solidVolume(shapeOf(document))).toBeCloseTo(before - removedVolume, LEFT_VOLUME_DIGITS);
  return found.plans[0];
}

describe('a bowed cut line', () => {
  for (const [side, name] of [
    [1, 'one way'],
    [-1, 'the other way'],
  ]) {
    it(`cuts along its bow, ${name}`, async () => {
      const document = boxDocument();
      // `side` runs to the left of the line, which is toward x = 0 here.
      await expectCut(document, [bowedLine(side)], BOWED_AT - (side * BOW) / 2);
      // The new wall is one bent face between two drawn lines.
      expect(counts(shapeOf(document))).toEqual([8, 12, 6]);
      expect(shapeOf(document).edges().filter((edge) => edge.curve.type === 'path')).toHaveLength(2);
    });
  }

  it('that wobbles along an edge of the face cuts like the edge', async () => {
    const straight = [
      { a: [0.7, 0.2, 1], b: [1, 0.2, 1] },
      { a: [0.7, 0.8, 1], b: [0.7, 0.2, 1] },
      { a: [1, 0.8, 1], b: [0.7, 0.8, 1] },
    ];
    const wobbly = { a: [1, 0.2, 1], b: [1, 0.8, 1], curve: { type: 'path', n: [0, 0, 1], points: [[0.2, 0.003], [0.4, -0.004], [0.6, 0.004], [0.8, -0.002]] } };
    const document = boxDocument();
    await expectCut(document, [...straight, wobbly], 0.3 * 0.6);
    const plain = boxDocument();
    await expectCut(plain, straight, 0.3 * 0.6);
    expect(counts(shapeOf(document))).toEqual(counts(shapeOf(plain)));
  });
});

describe('a circle', () => {
  it('cuts a round hole straight through', async () => {
    const document = boxDocument();
    await expectCut(document, [TOP_CIRCLE], circleArea(RADIUS));
    // The tube is two bent faces: two points and two lines on each end, and
    // two straight lines between the ends.
    expect(counts(shapeOf(document))).toEqual([8 + 4, 12 + 4 + 2, 6 + 2]);
  });

  it('removes its inside also when that is the bigger area', async () => {
    const radius = 0.45;
    expect(circleArea(radius)).toBeGreaterThan(1 / 2);
    await expectCut(boxDocument(), [circleLine([0.5, 0.5, 1], radius)], circleArea(radius));
  });

  it('cuts a round hole in a turned box', async () => {
    const turn = [0.6, 0, 0, 0.8];
    const corner = (position) => turned(position, turn);
    const document = boxDocument({ turn });
    const [u, v] = [corner([1, 0, 0]), corner([0, 1, 0])];
    await expectCut(document, [circleLine(corner([0.5, 0.5, 1]), RADIUS, { u, v })], circleArea(RADIUS));
    expect(counts(shapeOf(document))).toEqual([12, 18, 8]);
  });

  it('keeps the hole when clean up runs after the cut', async () => {
    const document = boxDocument();
    await expectCut(document, [TOP_CIRCLE], circleArea(RADIUS), { cleanUp: true });
    expect(counts(shapeOf(document))).toEqual([12, 18, 8]);
  });
});

describe('a circle with a line on another side', () => {
  it('removes half the cylinder with a straight line halfway down', async () => {
    const document = boxDocument();
    await expectCut(document, [TOP_CIRCLE, FRONT_HALFWAY], circleArea(RADIUS) / 2);
    expect(counts(shapeOf(document))).toEqual([12, 18, 9]);
  });

  it('removes half the cylinder with a wave halfway down', async () => {
    await expectCut(boxDocument(), [TOP_CIRCLE, FRONT_WAVE], circleArea(RADIUS) / 2);
  });

  for (const side of [1, -1]) {
    it(`follows a step ${side > 0 ? 'up' : 'down'} in the line`, async () => {
      await expectCut(boxDocument(), [TOP_CIRCLE, frontStep(side)], circleArea(RADIUS) * (1 / 2 - side * STEP));
    });
  }

  it('makes a round pocket with a depth line', async () => {
    const document = boxDocument();
    await expectCut(document, [TOP_CIRCLE, DEPTH_LINE], circleArea(RADIUS) * DEPTH);
    expect(counts(shapeOf(document))).toEqual([12, 18, 9]);
  });

  it('makes no cut and says why when the line crosses itself', async () => {
    const document = boxDocument();
    const found = await cutWith(document, cutPlansFor(document), [TOP_CIRCLE, CROSSING_LINE]);
    expect(found.plans).toEqual([]);
    expect(found.problem).toBe('A cut line crosses or meets itself, so Cut cannot tell which side goes.');
    expect(counts(shapeOf(document))).toEqual([8, 12, 6]);
  });
});

describe('circles on two sides', () => {
  // The volume inside both circles, each pushed through the box, summed in
  // slices from the left to the right.
  const SLICES = 20000;
  const widthAt = (radius, x) => {
    const step = (2 * Math.PI) / CLOSED_LINE_SEGMENTS;
    const corner = Math.floor(Math.acos(x / radius) / step) * step;
    const [x1, y1, x2, y2] = [corner, corner + step].flatMap((angle) => [radius * Math.cos(angle), radius * Math.sin(angle)]);
    return 2 * (y1 + ((y2 - y1) * (x - x1)) / (x2 - x1));
  };
  const overlap = (big, small) => {
    const slice = (2 * small) / SLICES;
    let volume = 0;
    for (let index = 0; index < SLICES; index++) volume += widthAt(big, (index + 1 / 2) * slice - small) * widthAt(small, (index + 1 / 2) * slice - small) * slice;
    return volume;
  };

  it('removes only what is inside both', async () => {
    const small = 0.2;
    await expectCut(boxDocument(), [TOP_CIRCLE, circleLine([0.5, 0, 0.5], small, FRONT)], overlap(RADIUS, small));
  });
});

describe('cuts that do not meet', () => {
  const small = 0.1;
  const LOW_ON_FRONT = circleLine([0.5, 0, 0.5], small, FRONT);
  // To the left of the front circle, so the two never meet.
  const LEFT_ON_TOP = circleLine([0.2, 0.5, 1], small);

  it.each([0, 1])('each get a plan, and applying plan %i keeps the other', async (first) => {
    const document = boxDocument();
    const cutPlans = cutPlansFor(document);
    document.edit('Cut lines', (_, cuts) => cuts.push(structuredClone(LOW_ON_FRONT), structuredClone(LEFT_ON_TOP)));
    const { plans, problem } = await cutPlans.find();
    expect(problem).toBeNull();
    expect(plans.map((plan) => plan.cutLineIndexes)).toEqual([[0], [1]]);
    document.edit('Cut', cutEdit(plans[first]));
    expect(document.cuts()).toHaveLength(1);
    const rest = await cutPlans.find();
    expect(rest.plans).toHaveLength(1);
    expect(rest.plans[0].removedVolume).toBeCloseTo(circleArea(small), SAVED_HOLE_DIGITS);
    document.edit('Cut', cutEdit(rest.plans[0]));
    expect(document.cuts()).toEqual([]);
    expectSoundShape(shapeOf(document));
    expect(await solidVolume(shapeOf(document))).toBeCloseTo(1 - 2 * circleArea(small), LEFT_VOLUME_DIGITS);
  });

  it('keeps a circle whose path meets the first one only outside the solid', async () => {
    // A corner notch takes away the place where the two paths meet.
    const document = boxDocument();
    const cutPlans = cutPlansFor(document);
    const notch = [{ a: [0, 0.5, 1], b: [0.5, 0.5, 1] }, { a: [0.5, 0.5, 1], b: [0.5, 1, 1] }, { a: [0, 1, 1], b: [0, 1, 0.5] }];
    await cutWith(document, cutPlans, notch);
    expect(counts(shapeOf(document))).toEqual([14, 21, 9]);
    // Up through the notch floor, and in from the right above that floor.
    const onFloor = circleLine([0.25, 0.75, 0], small);
    const onRight = circleLine([1, 0.75, 0.75], small, { u: [0, 1, 0], v: [0, 0, 1] });
    document.edit('Cut lines', (_, cuts) => cuts.push(structuredClone(onFloor), structuredClone(onRight)));
    const { plans } = await cutPlans.find();
    expect(plans.map((plan) => plan.cutLineIndexes)).toEqual([[0], [1]]);
    for (const plan of plans) expect(plan.removedVolume).toBeCloseTo(circleArea(small) / 2, VOLUME_DIGITS);
  });

  it('gives a line only to the cut that it trims', async () => {
    const document = boxDocument();
    // This line halfway down the left side trims only the front circle.
    const besideFront = { a: [0, 0.5, 0], b: [0, 0.5, 1] };
    document.edit('Cut lines', (_, cuts) => cuts.push(...structuredClone([LOW_ON_FRONT, besideFront, LEFT_ON_TOP])));
    const { plans } = await cutPlansFor(document).find();
    expect(plans.map((plan) => plan.cutLineIndexes)).toEqual([[0, 1], [2]]);
    expect(plans[0].removedVolume).toBeCloseTo(circleArea(small) / 2, VOLUME_DIGITS);
    expect(plans[1].removedVolume).toBeCloseTo(circleArea(small), VOLUME_DIGITS);
  });

  it('still cuts the others when one line crosses itself', async () => {
    const document = boxDocument();
    // Low on the right side and near the back, clear of both.
    const onRight = circleLine([1, 0.9, 0.05], 0.03, { u: [0, 1, 0], v: [0, 0, 1] });
    document.edit('Cut lines', (_, cuts) => cuts.push(...structuredClone([TOP_CIRCLE, CROSSING_LINE, onRight])));
    const { plans, problem } = await cutPlansFor(document).find();
    expect(problem).toBe('A cut line crosses or meets itself, so Cut cannot tell which side goes.');
    expect(plans.map((plan) => plan.cutLineIndexes)).toEqual([[2]]);
  });
});

describe('a second cut', () => {
  const ACROSS_MIDDLE = { a: [0.5, -0.5, 1], b: [0.5, 1.5, 1] };

  it('goes through a round hole', async () => {
    const document = boxDocument();
    await expectCut(document, [TOP_CIRCLE], circleArea(RADIUS));
    await expectCut(document, [ACROSS_MIDDLE], (1 - circleArea(RADIUS)) / 2, { digits: SAVED_HOLE_DIGITS });
  });

  it('goes through a round hole off its middle and at a slant', async () => {
    const document = boxDocument();
    await expectCut(document, [TOP_CIRCLE], circleArea(RADIUS));
    // The line runs through the middle of the box, so it halves box and hole.
    await expectCut(document, [{ a: [0.4, 0, 1], b: [0.6, 1, 1] }], (1 - circleArea(RADIUS)) / 2, { digits: SAVED_HOLE_DIGITS });
  });

  it('makes a round hole across another one', async () => {
    const document = boxDocument();
    await expectCut(document, [TOP_CIRCLE], circleArea(RADIUS));
    const small = 0.15;
    const found = await cutWith(document, cutPlansFor(document), [circleLine([0.5, 0, 0.5], small, FRONT)]);
    expect(document.status.error).toBeNull();
    expect(found.plans).toHaveLength(1);
    expectSoundShape(shapeOf(document));
    expect(await solidVolume(shapeOf(document))).toBeCloseTo(1 - circleArea(RADIUS) - found.plans[0].removedVolume, LEFT_VOLUME_DIGITS);
  });
});

// Lines on the top split it into several faces. They touch and lie on one
// plane, so a cut line crosses them as if they were one face.
describe('a cut across faces that lines split', () => {
  const LEFT = 0.1;
  const RIGHT = 0.5;
  const NEAR = 0.2;
  const FAR = 0.8;
  const across = (x) => ({ a: [x, -0.5, 1], b: [x, 1.5, 1] });
  const path = (...spots) => spots.slice(1).map((spot, index) => ({ a: [...spots[index], 1], b: [...spot, 1] }));
  const cases = [
    { name: 'a slanted line across the top', lines: path([0.3, 0], [0.7, 1]), cutAt: 0.5 },
    { name: 'a square loop', lines: path([LEFT, NEAR], [RIGHT, NEAR], [RIGHT, FAR], [LEFT, FAR], [LEFT, NEAR]), cutAt: 0.4 },
    { name: 'a notch from the edge', lines: path([LEFT, 0], [LEFT, FAR], [RIGHT, FAR], [RIGHT, 0]), cutAt: 0.4 },
    { name: 'a circle', lines: [{ ...TOP_CIRCLE, segments: CLOSED_LINE_SEGMENTS }], cutAt: 0.5 },
    { name: 'a circle, off its middle', lines: [{ ...TOP_CIRCLE, segments: CLOSED_LINE_SEGMENTS }], cutAt: 0.4 },
  ];
  const drawn = (lines) => {
    const document = boxDocument();
    const objectId = document.scene.objects()[0].id;
    document.edit('Lines', (scene) => lines.forEach(({ a, b, curve, segments }) => drawLine(scene, { objectId, start: { position: a }, end: { position: b }, curve, segments })));
    expect(shapeOf(document).faces()).toHaveLength(7);
    return document;
  };
  for (const { name, lines, cutAt } of cases) {
    it(`takes everything on one side of the cut line, with ${name}`, async () => {
      const plan = await expectCut(drawn(lines), [across(cutAt)], cutAt);
      expect(plan.outlineFaceIds).toHaveLength(2);
    });
  }

  it('leaves a drawn circle that it does not touch as one closed line', async () => {
    const document = drawn([{ ...circleLine([0.3, 0.5, 1], 0.2), segments: CLOSED_LINE_SEGMENTS }]);
    const closedLines = () => shapeOf(document).edges().filter((edge) => edge.a === edge.b);
    const before = closedLines();
    expect(before).toHaveLength(1);
    await expectCut(document, [across(0.7)], 0.3);
    expect(closedLines()).toEqual(before);
    expect(counts(shapeOf(document))).toEqual([9, 13, 7]);
  });

  it('removes the inside of a circle that runs over two of them', async () => {
    await expectCut(drawn(path([0.3, 0], [0.7, 1])), [TOP_CIRCLE], circleArea(RADIUS));
  });
});

// A line that starts on an edge of the top and ends inside it. The top runs
// along that line out and back, so the line has the top on both sides.
describe('a cut on a face that runs out and back along a line', () => {
  const TIP = [0.4, 0.5, 1];
  const withSpur = () => {
    const document = boxDocument();
    document.edit('Spur', (scene) => {
      const [shape] = scene.shapes();
      const corner = shape.points().find(({ position }) => position.every((value, axis) => value === [0, 0, 1][axis])).id;
      const spur = shape.addEdge({ a: corner, b: shape.addPoint(TIP) });
      const top = shape.faces().find(({ loops }) => loops[0].every((entry) => [shape.edge(Math.abs(entry)).a, shape.edge(Math.abs(entry)).b].every((pointId) => shape.pointPosition(pointId)[2] === 1)));
      const at = top.loops[0].findIndex((entry) => shape.edge(Math.abs(entry))[entry > 0 ? 'a' : 'b'] === corner);
      shape.updateFace(top.id, { loops: [[...top.loops[0].slice(0, at), spur, -spur, ...top.loops[0].slice(at)]] });
    });
    expect(document.status.error).toBeNull();
    expect(shapeOf(document).edges()).toHaveLength(13);
    return document;
  };
  const cases = [
    { name: 'the line goes with the removed part', cutLines: [{ a: [0.45, 0, 1], b: [0.45, 1, 1] }], removed: 0.45 },
    { name: 'the line stays', cutLines: [{ a: [0.6, 0, 1], b: [0.6, 1, 1] }], removed: 0.4 },
    { name: 'the cut crosses the line', cutLines: [{ a: [0.3, 0, 1], b: [0.3, 1, 1] }], removed: 0.3 },
    { name: 'a circle holds the end of the line', cutLines: [TOP_CIRCLE], removed: circleArea(RADIUS) },
  ];
  for (const { name, cutLines, removed } of cases) {
    it(`cuts cleanly when ${name}`, async () => {
      await expectCut(withSpur(), cutLines, removed);
    });
  }
});

// Each of these went wrong once in its own way.
describe('cuts that meet the walls of drawn cuts', () => {
  const TOP_NORMAL = [0, 0, 1];
  const RIGHT_NORMAL = [1, 0, 0];
  const RIGHT = { u: [0, 1, 0], v: [0, 0, 1] };
  const bent = (a, b, n, points) => ({ a, b, curve: { type: 'path', n, points } });
  const cases = [
    {
      name: 'a round hole beside a bent wall leaves no thin plate along the wall',
      cuts: [
        [bent([1, 0.445, 0], [1, 0.201, 1], RIGHT_NORMAL, [[0.5, -0.094]])],
        [{ a: [0.646, 0, 0], b: [0.435, 0, 1] }, circleLine([1, 0.512, 0.504], 0.255, RIGHT)],
      ],
    },
    {
      name: 'a wavy wall that a slanted wall trims has no face between two copies of one line',
      cuts: [[bent([1, 0, 0.593], [1, 1, 0.655], RIGHT_NORMAL, [[0.167, 0.016], [0.333, 0.019], [0.5, 0.023], [0.667, -0.047], [0.833, -0.045]]), { a: [0.33, 0, 0], b: [0.833, 0, 1] }]],
    },
    {
      name: 'a straight cut across a wavy wall leaves no crumbs',
      cuts: [[bent([1, 0.751, 0], [1, 0.688, 1], RIGHT_NORMAL, [[0.167, -0.007], [0.333, 0.007], [0.5, 0.011], [0.667, 0.024], [0.833, -0.036]])], [{ a: [0.737, 0, 1], b: [0.719, 1, 1] }]],
    },
    {
      name: 'a straight line between two spots of an old bow stays straight',
      cuts: [[bent([0, 0.513, 1], [1, 0.411, 1], TOP_NORMAL, [[0.5, -0.11]])], [{ a: [1, 0, 0.162], b: [1, 1, 0.704] }, bent([0.705, 0, 0], [0.692, 0, 1], FRONT_NORMAL, [[0.5, 0.113]])]],
    },
    {
      name: 'the part of an old bow that stays keeps its bend',
      cuts: [[bent([1, 0, 0.267], [1, 1, 0.701], RIGHT_NORMAL, [[0.5, 0.069]])], [{ a: [0, 0, 0.137], b: [1, 0, 0.212] }]],
    },
    {
      name: 'a straight cut goes across half a round hole',
      cuts: [[circleLine([0.6, 0.38, 1], 0.092), { a: [1, 0.129, 0], b: [1, 0.708, 1] }], [{ a: [0, 0, 0.466], b: [1, 0, 0.569] }]],
    },
  ];
  for (const { name, cuts } of cases) {
    for (const cleanUp of [false, true]) {
      it(`${name}${cleanUp ? ', with clean up' : ''}`, async () => {
        const document = boxDocument();
        const cutPlans = cutPlansFor(document);
        let volume = 1;
        for (const cutLines of cuts) {
          const { plans } = await cutWith(document, cutPlans, cutLines, { cleanUp });
          expect(document.status.error).toBeNull();
          expect(plans).toHaveLength(1);
          volume -= plans[0].removedVolume;
          expectSoundShape(shapeOf(document));
          const left = await solidVolume(shapeOf(document));
          expect(left).toBeCloseTo(volume, LEFT_VOLUME_DIGITS);
          volume = left;
        }
      });
    }
  }
});

// How many pieces the lines have that an earlier cut drew and a later cut
// makes shorter.
describe('a drawn line that a later cut makes shorter', () => {
  const HOLE_SHARE = 0.25;
  // Each of these goes across the hole and leaves less of it.
  const SLICES = [0.6, 0.5, 0.4];
  const SMALL_BOX = 0.1;
  // How much of the volume three cuts can lose or add.
  const WEAR_SHARE = 0.005;
  const curvedLines = (document) => shapeOf(document).edges().filter((edge) => edge.curve.type === 'path');
  const sides = (edge) => edge.curve.points.length + 1;

  // A box with a round hole down through it, sliced three times. Returns the
  // volume that the cuts say is left.
  async function sliceHoledBox(document, size) {
    const cutPlans = cutPlansFor(document);
    const slices = SLICES.map((x) => [{ a: [x * size, 0, size], b: [x * size, size, size] }]);
    let volume = size ** 3;
    for (const cutLines of [[circleLine([size / 2, size / 2, size], HOLE_SHARE * size)], ...slices]) {
      const { plans } = await cutWith(document, cutPlans, cutLines);
      expect(document.status.error).toBeNull();
      volume -= plans[0].removedVolume;
    }
    expectSoundShape(shapeOf(document));
    return volume;
  }

  it('gets no more pieces than it has straight sides', async () => {
    const document = boxDocument();
    await sliceHoledBox(document, 1);
    expect(curvedLines(document)).toHaveLength(4);
    for (const edge of curvedLines(document)) expect(edge.segments).toBe(sides(edge));
  });

  it('stays round when it is small and gets cut again and again', async () => {
    const document = boxDocument({ max: [SMALL_BOX, SMALL_BOX, SMALL_BOX] });
    const volume = await sliceHoledBox(document, SMALL_BOX);
    expect(curvedLines(document)).toHaveLength(4);
    for (const edge of curvedLines(document)) expect(edge.segments).toBeGreaterThanOrEqual(sides(edge));
    expect(Math.abs((await solidVolume(shapeOf(document))) / volume - 1)).toBeLessThan(WEAR_SHARE);
  });

  it('gets its share of the pieces when it has more bends than pieces', async () => {
    const SAG = 0.05;
    const points = Array.from({ length: STROKE_SEGMENTS - 1 }, (_, index) => (index + 1) / STROKE_SEGMENTS).map((t) => [t, SAG * 4 * t * (1 - t)]);
    const document = boxDocument();
    await cutWith(document, cutPlansFor(document), [{ ...bowedLine(1), curve: { type: 'path', n: [0, 0, 1], points } }]);
    // One more point in the middle of each side, so the line runs the same way.
    document.edit('More points', (scene) => {
      const shape = scene.shapes()[0];
      for (const { id, curve } of curvedLines(document)) {
        const ends = [[0, 0], ...curve.points, [1, 0]];
        const more = ends.slice(1).flatMap((end, index) => [end.map((value, axis) => (value + ends[index][axis]) / 2), end]);
        shape.updateEdge(id, { curve: { ...curve, points: more.slice(0, -1) } });
      }
    });
    expect(curvedLines(document).map((edge) => [sides(edge), edge.segments])).toEqual(Array(2).fill([2 * STROKE_SEGMENTS, STROKE_SEGMENTS]));
    await cutWith(document, cutPlansFor(document), [{ a: [0, 0.5, 1], b: [1, 0.5, 1] }]);
    expect(document.status.error).toBeNull();
    expect(curvedLines(document).map((edge) => [sides(edge), edge.segments])).toEqual(Array(2).fill([STROKE_SEGMENTS, STROKE_SEGMENTS / 2]));
  });

  it('gets one piece when the part that stays is straight', async () => {
    const document = boxDocument();
    const bentNearItsStart = { ...bowedLine(1), curve: { type: 'path', n: [0, 0, 1], points: [[0.25, BOW]] } };
    await cutWith(document, cutPlansFor(document), [bentNearItsStart]);
    expect(curvedLines(document)).toHaveLength(2);
    await cutWith(document, cutPlansFor(document), [{ a: [0, 0.4, 1], b: [1, 0.4, 1] }]);
    expect(document.status.error).toBeNull();
    expect(shapeOf(document).edges().map((edge) => [edge.curve.type, edge.segments])).toEqual(Array(12).fill(['line', 1]));
  });
});
