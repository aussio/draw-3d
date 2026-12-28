// Watches the menu controls that carry a data-preview name, such as the
// Clean up button and the Clean up distance slider, and says which preview
// the scene should show. A preview shows while the pointer is over one of
// them, while the pen holds one down, and for a short while after the
// slider moves, so a touch or a key press also shows what would change.
// The frame loop in main.js reads `shown` each frame.

// How long the preview stays after the last move of the slider, in
// milliseconds, once the pointer has left it.
const LINGER_MILLISECONDS = 1200;

// needs:
//   element  the element whose controls carry data-preview
//   view     the window, for its timers and the pointer letting go
export function createPreviewWatch({ element, view }) {
  // The preview under the pointer, the one the pen holds down, and the one
  // that stays a moment after the slider moved.
  let hovered = null;
  let held = null;
  let lingering = null;
  let lingerTimer = 0;

  function previewOf(target) {
    return target?.closest?.('[data-preview]')?.dataset.preview ?? null;
  }

  function linger(name) {
    view.clearTimeout(lingerTimer);
    lingering = name;
    lingerTimer = view.setTimeout(() => {
      lingering = null;
    }, LINGER_MILLISECONDS);
  }

  element.addEventListener('pointerover', (event) => {
    hovered = previewOf(event.target);
  });
  element.addEventListener('pointerout', (event) => {
    const to = event.relatedTarget;
    hovered = to && element.contains(to) ? previewOf(to) : null;
  });
  element.addEventListener('pointerdown', (event) => {
    held = previewOf(event.target);
  });
  const letGo = () => {
    if (held === null) return;
    linger(held);
    held = null;
  };
  view.addEventListener('pointerup', letGo);
  view.addEventListener('pointercancel', letGo);
  element.addEventListener('input', (event) => {
    const name = previewOf(event.target);
    if (name !== null) linger(name);
  });

  return {
    // The preview name to show, such as 'cleanUp', or null for none.
    get shown() {
      return held ?? hovered ?? lingering;
    },
  };
}
