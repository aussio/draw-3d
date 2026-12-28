// Things that open and close: a button that shows and hides a box, and the
// drop-down menus, where only one is open at a time.

// The keys that open or close a box from its focused button. The app's own
// keys never see them there: Enter saves a library tile and Space turns the
// view.
const TOGGLE_KEYS = Object.freeze(['Enter', ' ']);
const LEFT_BUTTON = 0;

// Makes `button` open and close `box`, which starts closed. The button says
// which in aria-expanded. `onOpen` is called just before the box opens.
export function createOpener({ button, box, onOpen = () => {} }) {
  let open = false;

  function show(nextOpen) {
    if (nextOpen && !open) onOpen();
    open = nextOpen;
    button.setAttribute('aria-expanded', String(open));
    box.hidden = !open;
  }

  button.type = 'button';
  button.setAttribute('aria-controls', box.id);
  button.addEventListener('click', (event) => {
    show(!open);
    // A mouse or pen click lets go of the focus, as the other buttons do.
    // A click from the keyboard keeps it, so the user can press again.
    if (event.detail > 0) button.blur();
  });
  button.addEventListener('keydown', (keyEvent) => {
    if (!TOGGLE_KEYS.includes(keyEvent.key)) return;
    keyEvent.preventDefault();
    keyEvent.stopPropagation();
    if (!keyEvent.repeat) show(!open);
  });
  show(false);

  return { close: () => show(false) };
}

// needs:
//   view  the window, for a press or a key outside the open menu
export function createDropdowns({ view }) {
  // The open menu, as { holder, box, close }, or null.
  let current = null;

  function close() {
    current?.close();
    current = null;
  }

  // holder: the element around the button and the box. closeOnPick: true for
  // a menu of actions, which closes when the user picks one.
  function add({ holder, button, box, closeOnPick = false }) {
    const entry = { holder, box, close: () => {} };
    const opener = createOpener({
      button,
      box,
      onOpen: () => {
        close();
        current = entry;
      },
    });
    entry.close = opener.close;
    if (closeOnPick) box.addEventListener('click', close);
  }

  // Both listen on the way down, before the drawing and the app's keys. A
  // press outside only closes the menu, so it never erases or cuts anything.
  view.addEventListener(
    'pointerdown',
    (event) => {
      if (!current || current.box.hidden || current.holder.contains(event.target)) return;
      close();
      if (event.button === LEFT_BUTTON && event.target.tagName === 'CANVAS') event.stopPropagation();
    },
    true,
  );
  view.addEventListener(
    'keydown',
    (keyEvent) => {
      if (keyEvent.key !== 'Escape' || !current || current.box.hidden) return;
      close();
      keyEvent.stopPropagation();
    },
    true,
  );

  return { add };
}
