// Pointer input: turns pointer events on the view into tool calls with plain
// events. The pen or mouse draws with the left button. Space-drag and
// right-drag turn the view, which the stage's controls do. The last event is
// kept, so a change of keys, settings or camera can replay it.
//
// A mouse can send many moves between two frames, and each `move` call can
// search the whole scene. So moves and replays wait, and `frame` gives them to
// the tool as one call.

// Mouse button 0 is the left button, and bit 1 of `buttons` says it is down.
const LEFT_BUTTON = 0;
const LEFT_BUTTON_DOWN = 1;

// Input types that hold no typed text, so the app's keys still work on them.
const NOT_TEXT_INPUTS = Object.freeze(['checkbox', 'range', 'radio']);

// A plain event for a tool call:
//   screen    [x, y] in CSS pixels from the view's top left
//   samples   the pen spots since the last event, ending with `screen`
//   pressed   whether the pen is down
//   keys      { shift, alt, meta, control }
//   settings  the frozen settings at the time of the event
//   time      when it happened, in milliseconds, so a tool can tell a
//             double-tap. It defaults to now.
export function toolEvent({ screen, samples = [screen], pressed, keys = {}, settings, time = globalThis.performance.now() }) {
  const { shift = false, alt = false, meta = false, control = false } = keys;
  return Object.freeze({
    screen: Object.freeze([...screen]),
    samples: Object.freeze(samples.map((sample) => Object.freeze([...sample]))),
    pressed,
    keys: Object.freeze({ shift, alt, meta, control }),
    settings,
    time,
  });
}

// Whether a key event's target is a box the user types into, such as the
// library's name box. Keys there type text instead of running commands.
export function isTextField(target) {
  return target?.tagName === 'INPUT' && !NOT_TEXT_INPUTS.includes(target.type);
}

// needs:
//   element       the element the view draws into
//   view          the window, for key events
//   currentTool   returns the active tool
//   session       from app/session.js, for the settings
//   orbit         { setOrbitEnabled(on) } from view/stage.js
export function createPointer({ element, view, currentTool, session, orbit }) {
  // The last event, kept for replays, and whether a drag is running.
  let lastEvent = null;
  let pressed = false;
  // Whether a `move` call waits for the next frame, and the pen spots since
  // the last call.
  let moveWaits = false;
  let waitingSamples = [];
  let spaceHeld = false;
  let shiftHeld = false;
  // Where the pen hovers over the view, or null when it is outside.
  let hoverScreen = null;

  function call(method, event) {
    const tool = currentTool();
    tool[method]?.(event);
  }

  // Gives the waiting move to the tool, if there is one.
  function flushMove() {
    if (!moveWaits) return;
    const samples = waitingSamples.length ? waitingSamples : [lastEvent.screen];
    dropMove();
    call('move', toolEvent({ ...lastEvent, samples, settings: session.settings }));
  }

  function dropMove() {
    moveWaits = false;
    waitingSamples = [];
  }

  function callCancel() {
    dropMove();
    call('cancel');
  }

  function screenOf(event) {
    const box = element.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }

  function eventFrom(pointerEvent, isPressed) {
    const coalesced = pointerEvent.getCoalescedEvents?.() ?? [];
    const screen = screenOf(pointerEvent);
    const samples = coalesced.length ? coalesced.map(screenOf) : [screen];
    shiftHeld = pointerEvent.shiftKey;
    return toolEvent({ screen, samples, pressed: isPressed, keys: keysOf(pointerEvent), settings: session.settings, time: pointerEvent.timeStamp });
  }

  function keysOf(event) {
    return { shift: event.shiftKey, alt: event.altKey, meta: event.metaKey, control: event.ctrlKey };
  }

  // Fingers turn and zoom the view through the stage's controls; only the
  // pen and the mouse draw.
  function draws(pointerEvent) {
    return pointerEvent.pointerType !== 'touch';
  }

  function onDown(pointerEvent) {
    if (!draws(pointerEvent) || pointerEvent.button !== LEFT_BUTTON || spaceHeld) return;
    element.setPointerCapture?.(pointerEvent.pointerId);
    flushMove();
    pressed = true;
    lastEvent = eventFrom(pointerEvent, true);
    call('down', lastEvent);
  }

  function onMove(pointerEvent) {
    if (!draws(pointerEvent)) return;
    hoverScreen = screenOf(pointerEvent);
    if (spaceHeld && !pressed) return;
    // A button let go outside the window sends no pointerup.
    if (pressed && !(pointerEvent.buttons & LEFT_BUTTON_DOWN)) {
      onUp(pointerEvent);
      return;
    }
    lastEvent = eventFrom(pointerEvent, pressed);
    waitingSamples.push(...lastEvent.samples);
    moveWaits = true;
  }

  function onUp(pointerEvent) {
    if (!pressed) return;
    flushMove();
    pressed = false;
    lastEvent = eventFrom(pointerEvent, false);
    call('up', lastEvent);
  }

  function onCancel() {
    pressed = false;
    lastEvent = null;
    callCancel();
  }

  function onLeave() {
    hoverScreen = null;
    if (pressed) return;
    lastEvent = null;
    callCancel();
  }

  // --- keys -------------------------------------------------------------------

  function onKeyDown(keyEvent) {
    // A focused list uses its own keys, as in the old app, and a text box
    // needs Space and Shift for typing.
    if (keyEvent.target?.tagName === 'SELECT' || isTextField(keyEvent.target)) return;
    if (keyEvent.code === 'Space') {
      keyEvent.preventDefault();
      if (!spaceHeld) startOrbit();
      return;
    }
    if (keyEvent.key === 'Shift') setShift(true);
  }

  function onKeyUp(keyEvent) {
    if (keyEvent.code === 'Space') stopOrbit();
    if (keyEvent.key === 'Shift') setShift(false);
  }

  // While Space is held, a left drag turns the view, so the hover marker goes.
  function startOrbit() {
    spaceHeld = true;
    orbit.setOrbitEnabled(true);
    if (!pressed) {
      lastEvent = null;
      callCancel();
    }
  }

  function stopOrbit() {
    spaceHeld = false;
    orbit.setOrbitEnabled(false);
  }

  function setShift(held) {
    if (held === shiftHeld) return;
    shiftHeld = held;
    if (lastEvent) lastEvent = toolEvent({ ...lastEvent, keys: { ...lastEvent.keys, shift: held } });
    replay();
  }

  // --- for main.js --------------------------------------------------------------

  // Calls the tool's `move` again in the next frame, with the last event and
  // the current settings, after a key, setting or camera change. A drag then
  // follows the change.
  function replay() {
    if (!lastEvent || spaceHeld) return;
    moveWaits = true;
  }

  // Escape stops a drag. With no drag, it calls the tool's `clear`.
  function escape() {
    if (pressed) {
      pressed = false;
      lastEvent = null;
      callCancel();
    } else call('clear');
  }

  // After a tool switch, Open, undo or redo: any drag is over.
  function cancel() {
    pressed = false;
    callCancel();
  }

  element.addEventListener('pointerdown', onDown);
  element.addEventListener('pointermove', onMove);
  element.addEventListener('pointerup', onUp);
  element.addEventListener('pointercancel', onCancel);
  element.addEventListener('pointerleave', onLeave);
  element.addEventListener('contextmenu', (event) => event.preventDefault());
  view.addEventListener('keydown', onKeyDown);
  view.addEventListener('keyup', onKeyUp);

  return {
    frame: flushMove,
    replay,
    escape,
    cancel,
    get hoverScreen() {
      return hoverScreen;
    },
    get orbiting() {
      return spaceHeld;
    },
  };
}
