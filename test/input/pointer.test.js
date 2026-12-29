// Pointer input: a tool gets at most one move for each drawn frame, however
// many moves the mouse sends, and no pen spot is lost.
import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../../src/core/settings.js';
import { createPointer } from '../../src/input/pointer.js';

const LEFT = 0;
const LEFT_DOWN = 1;
const RIGHT_DOWN = 2;
const FIRST = [10, 10];
const SECOND = [20, 15];
const THIRD = [30, 20];

// The pointer on a stand-in element, with a tool that records its calls.
function pointerSetup() {
  const element = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  const calls = [];
  const record = (method) => (event) => calls.push({ method, event });
  const tool = { down: record('down'), move: record('move'), up: record('up'), cancel: record('cancel'), clear: record('clear') };
  const pointer = createPointer({
    element,
    view: new EventTarget(),
    currentTool: () => tool,
    session: { settings: defaultSettings() },
    orbit: { setOrbitEnabled: () => {} },
  });
  const send = (type, [clientX, clientY] = FIRST, buttons = 0) =>
    element.dispatchEvent(Object.assign(new Event(type), { clientX, clientY, buttons, button: LEFT, pointerType: 'mouse', pointerId: 1 }));
  const methods = () => calls.map((call) => call.method);
  return { pointer, calls, methods, send };
}

describe('pointer moves', () => {
  it('joins the moves between two frames into one call', () => {
    const { pointer, calls, send } = pointerSetup();
    for (const spot of [FIRST, SECOND, THIRD]) send('pointermove', spot);
    expect(calls).toEqual([]);
    pointer.frame();
    pointer.frame();
    expect(calls).toHaveLength(1);
    expect(calls[0].event).toMatchObject({ screen: THIRD, samples: [FIRST, SECOND, THIRD], pressed: false });
  });

  it('makes one call when the view turns while the mouse moves', () => {
    const { pointer, methods, send } = pointerSetup();
    send('pointermove', SECOND, RIGHT_DOWN);
    pointer.replay();
    pointer.frame();
    expect(methods()).toEqual(['move']);
  });

  it('replays the last spot after the view changes, during a drag too', () => {
    const { pointer, calls, send } = pointerSetup();
    send('pointerdown', FIRST, LEFT_DOWN);
    send('pointermove', SECOND, LEFT_DOWN);
    pointer.frame();
    pointer.replay();
    pointer.frame();
    expect(calls.at(-1)).toMatchObject({ method: 'move', event: { screen: SECOND, samples: [SECOND], pressed: true } });
    expect(calls).toHaveLength(3);
  });

  it('gives the tool the waiting pen spots before the pen lifts', () => {
    const { calls, methods, send } = pointerSetup();
    send('pointerdown', FIRST, LEFT_DOWN);
    send('pointermove', SECOND, LEFT_DOWN);
    send('pointermove', THIRD, LEFT_DOWN);
    send('pointerup', THIRD);
    expect(methods()).toEqual(['down', 'move', 'up']);
    expect(calls[1].event.samples).toEqual([SECOND, THIRD]);
  });

  it('drops a waiting move when the pen leaves the view', () => {
    const { pointer, methods, send } = pointerSetup();
    send('pointermove');
    send('pointerleave');
    pointer.frame();
    expect(methods()).toEqual(['cancel']);
  });
});
