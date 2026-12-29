// The status line: plain messages and error texts, the orange flash for an
// error, and how long each one stays.
import { describe, expect, it } from 'vitest';
import { errorText, readStatusText } from '../../src/core/statusText.js';
import { findOpenings } from '../../src/modeling/openings.js';
import { breakText, createStatus, openingsText } from '../../src/ui/status.js';
import { sceneFromFile } from '../doc/shapeChecks.js';

// The times status.js uses, in milliseconds: a message stays 2.5 seconds,
// and the bar stays orange for 200 ms.
const MESSAGE_TIME = 2500;
const PULSE_TIME = 200;
const JUST_BEFORE = 1;

const REFUSAL = 'Select parts of two or more objects to join them.';
const CUT_REFUSAL = 'Cut needs a closed shape: every side needs a face.';

// A stand-in for a page element: its text and its class names.
function fakeElement() {
  const classes = new Set();
  return {
    textContent: '',
    classList: {
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name) => classes.has(name),
    },
  };
}

function setUp() {
  let now = 0;
  const bar = fakeElement();
  const text = fakeElement();
  const status = createStatus({ barElement: bar, textElement: text, countsElement: fakeElement(), clock: () => now });
  // Moves the clock on and draws a frame, as the app does each frame.
  function wait(milliseconds) {
    now += milliseconds;
    status.render();
  }
  const flashing = () => bar.classList.contains('flash');
  const isError = () => text.classList.contains('error');
  return { status, text, wait, flashing, isError };
}

describe('status text', () => {
  it('reads a plain string and an error text the same way', () => {
    expect(readStatusText('Joined 2 objects into Box.')).toEqual({ text: 'Joined 2 objects into Box.', error: false });
    expect(readStatusText(errorText(REFUSAL))).toEqual({ text: REFUSAL, error: true });
    expect(readStatusText('')).toEqual({ text: '', error: false });
  });
});

describe('status line', () => {
  it('shows a plain message with no orange and no flash', () => {
    const setup = setUp();
    setup.status.showMessage('Joined 2 objects into Box.');
    expect(setup.text.textContent).toBe('Joined 2 objects into Box.');
    expect(setup.isError()).toBe(false);
    expect(setup.flashing()).toBe(false);
  });

  it('shows an error message in orange and flashes the bar, then the flash ends', () => {
    const setup = setUp();
    setup.status.showMessage(errorText(REFUSAL));
    expect(setup.text.textContent).toBe(REFUSAL);
    expect(setup.isError()).toBe(true);
    expect(setup.flashing()).toBe(true);
    setup.wait(PULSE_TIME - JUST_BEFORE);
    expect(setup.flashing()).toBe(true);
    setup.wait(JUST_BEFORE);
    expect(setup.flashing()).toBe(false);
    // The text stays orange for as long as it shows.
    expect(setup.isError()).toBe(true);
  });

  it('keeps an error message as long as a plain one, then clears the orange', () => {
    const setup = setUp();
    setup.status.showMessage(errorText(REFUSAL));
    setup.wait(MESSAGE_TIME - JUST_BEFORE);
    expect(setup.text.textContent).toBe(REFUSAL);
    setup.wait(JUST_BEFORE);
    expect(setup.text.textContent).toBe('');
    expect(setup.isError()).toBe(false);
    expect(setup.flashing()).toBe(false);
  });

  it('flashes again when the same error comes again', () => {
    const setup = setUp();
    setup.status.showMessage(errorText(REFUSAL));
    setup.wait(PULSE_TIME);
    expect(setup.flashing()).toBe(false);
    setup.status.showMessage(errorText(REFUSAL));
    expect(setup.flashing()).toBe(true);
  });

  it('a plain message after an error takes the orange away', () => {
    const setup = setUp();
    setup.status.showMessage(errorText(REFUSAL));
    setup.status.showMessage('Undo: Join objects');
    expect(setup.isError()).toBe(false);
  });

  it('flashes a live error once when it first shows, not every frame', () => {
    const setup = setUp();
    setup.status.setLiveText(errorText(CUT_REFUSAL));
    expect(setup.flashing()).toBe(true);
    // The tool says the same thing each frame, as a new object each time.
    for (let frame = 0; frame < PULSE_TIME * 2; frame++) {
      setup.status.setLiveText(errorText(CUT_REFUSAL));
      setup.wait(1);
    }
    expect(setup.text.textContent).toBe(CUT_REFUSAL);
    expect(setup.isError()).toBe(true);
    expect(setup.flashing()).toBe(false);
  });

  it('flashes a live error again when it changes or comes back', () => {
    const setup = setUp();
    setup.status.setLiveText(errorText(CUT_REFUSAL));
    setup.wait(PULSE_TIME);
    expect(setup.flashing()).toBe(false);
    setup.status.setLiveText('Cut line · 0.50 long · on the grid');
    setup.wait(PULSE_TIME);
    expect(setup.isError()).toBe(false);
    setup.status.setLiveText(errorText(CUT_REFUSAL));
    expect(setup.flashing()).toBe(true);
  });

  it('does not flash for plain live text', () => {
    const setup = setUp();
    setup.status.setLiveText('Line · 1.00 long · on the grid');
    expect(setup.flashing()).toBe(false);
    expect(setup.isError()).toBe(false);
  });

  it('does not flash for an error message the live text hides', () => {
    const setup = setUp();
    setup.status.setLiveText('Line · 1.00 long · on the grid');
    setup.status.showMessage(errorText(REFUSAL));
    expect(setup.text.textContent).toBe('Line · 1.00 long · on the grid');
    expect(setup.flashing()).toBe(false);
  });
});

describe('the steady text', () => {
  it('shows while no live text or message shows, and never flashes', () => {
    const setup = setUp();
    setup.status.setSteadyText('2 openings (12 lines), no extra faces.');
    expect(setup.text.textContent).toBe('2 openings (12 lines), no extra faces.');
    expect(setup.flashing()).toBe(false);
    setup.status.setLiveText('Line · 1.00 long · on the grid');
    expect(setup.text.textContent).toBe('Line · 1.00 long · on the grid');
    setup.status.setLiveText('');
    setup.status.showMessage('Cleaned up Box.');
    expect(setup.text.textContent).toBe('Cleaned up Box.');
    setup.wait(MESSAGE_TIME);
    expect(setup.text.textContent).toBe('2 openings (12 lines), no extra faces.');
    setup.status.setSteadyText('');
    expect(setup.text.textContent).toBe('');
  });
});

describe('the warning about the last edit', () => {
  const WARNING = breakText({ objects: [{ openingLines: [1], crossings: [] }] });

  it('comes before the live text and a message, but not before an error', () => {
    const setup = setUp();
    setup.status.setWarning(WARNING);
    setup.status.setLiveText('Press a face and drag.');
    setup.status.showMessage('Extrude');
    expect(setup.text.textContent).toBe(WARNING);
    setup.status.setLiveText(errorText(CUT_REFUSAL));
    expect(setup.text.textContent).toBe(CUT_REFUSAL);
    setup.status.setLiveText('');
    setup.status.showMessage(errorText(REFUSAL));
    expect(setup.text.textContent).toBe(REFUSAL);
    setup.wait(MESSAGE_TIME);
    expect(setup.text.textContent).toBe(WARNING);
    setup.status.setWarning('');
    expect(setup.text.textContent).toBe('');
  });

  it('says what broke', () => {
    const opened = { openingLines: [1], crossings: [] };
    const crossed = { openingLines: [], crossings: [[[0, 0, 0], [1, 0, 0]]] };
    expect(breakText({ objects: [opened] })).toBe('This left an opening in a closed shape. Undo takes it back.');
    expect(breakText({ objects: [crossed] })).toBe('This made walls go through each other. Undo takes it back.');
    expect(breakText({ objects: [opened, crossed] })).toBe('This left an opening in a closed shape and made walls go through each other. Undo takes it back.');
  });
});

describe('the Show openings text', () => {
  it('counts the openings with their lines, and the lines with extra faces', () => {
    expect(openingsText(findOpenings(sceneFromFile('bugs/open-corner.json')))).toBe('2 openings (12 lines), no extra faces.');
    expect(openingsText(findOpenings(sceneFromFile('bugs/thin-walls.json')))).toBe('No openings, extra faces on 12 lines.');
    expect(openingsText({ openings: 1, openingLines: 1, extraFaceLines: 1 })).toBe('1 opening (1 line), extra faces on 1 line.');
  });

  it('says when every line with a face has 2 faces', () => {
    expect(openingsText(findOpenings(sceneFromFile('box.json')))).toBe('No openings and no extra faces. Every line with a face has 2 faces.');
  });
});
