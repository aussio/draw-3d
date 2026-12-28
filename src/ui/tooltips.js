// One shared tooltip for the menus. Any element with a data-tip attribute
// shows its text while the mouse or pen hovers anywhere over it. The box
// around it with a data-tip-side attribute says where the text goes: 'beside'
// that box, level with the hovered row, or 'below' it. So the text never
// covers the controls, and a scrolling menu does not cut it off.

// Wait this long, in milliseconds, before the first tooltip shows.
const DELAY_MILLISECONDS = 300;
// Pixels between the tooltip and the menu or the window edge.
const GAP = 8;

// needs:
//   element  the element that holds the menus, whose rows carry data-tip
//   page     the DOM document
//   view     the window, for its size and timers
export function createTooltips({ element, page, view }) {
  const tip = page.createElement('div');
  tip.id = 'tip';
  tip.setAttribute('role', 'tooltip');
  page.body.appendChild(tip);

  // The element whose text is showing, or about to show.
  let current = null;
  let timer = 0;

  function place() {
    const box = current.closest('[data-tip-side]');
    const rowBox = current.getBoundingClientRect();
    const spot = tipSpot({
      side: box.dataset.tipSide,
      menuBox: box.getBoundingClientRect(),
      rowBox,
      tip: { width: tip.offsetWidth, height: tip.offsetHeight },
      window: { width: view.innerWidth, height: view.innerHeight },
    });
    tip.style.left = `${spot.left}px`;
    tip.style.top = `${spot.top}px`;
  }

  function show(row) {
    current = row;
    tip.textContent = row.dataset.tip;
    place();
    tip.classList.add('show');
  }

  function hide() {
    view.clearTimeout(timer);
    current = null;
    tip.classList.remove('show');
  }

  function onOver(event) {
    // A finger has no hover.
    if (event.pointerType === 'touch') return;
    const row = event.target.closest('[data-tip]');
    if (!row || row === current) return;
    view.clearTimeout(timer);
    // Moving from one option to the next swaps the text at once.
    if (tip.classList.contains('show')) show(row);
    else {
      current = row;
      timer = view.setTimeout(() => show(row), DELAY_MILLISECONDS);
    }
  }

  function onOut(event) {
    if (!current) return;
    const to = event.relatedTarget;
    // Still inside the same option.
    if (to && current.contains(to)) return;
    const next = to && element.contains(to) ? to.closest('[data-tip]') : null;
    if (!next) hide();
  }

  element.addEventListener('pointerover', onOver);
  element.addEventListener('pointerout', onOut);
  // A click can close the menu that the hovered control sits in.
  element.addEventListener('click', hide);
  // Scroll events do not bubble, so this listens on the way down.
  element.addEventListener('scroll', hide, true);

  return { hide };
}

// Where the tooltip goes, as { left, top } in window pixels. Beside means to
// the right of the menu, or to its left when the window ends too soon.
export function tipSpot({ side, menuBox, rowBox, tip, window }) {
  const within = (start, size, end) => Math.max(GAP, Math.min(start, end - size - GAP));
  if (side === 'below') return { left: within(rowBox.left, tip.width, window.width), top: menuBox.bottom + GAP };
  const fitsRight = menuBox.right + GAP + tip.width + GAP <= window.width;
  return {
    left: fitsRight ? menuBox.right + GAP : Math.max(GAP, menuBox.left - GAP - tip.width),
    top: within(rowBox.top + rowBox.height / 2 - tip.height / 2, tip.height, window.height),
  };
}
