// One shared tooltip for the panel. Any element with a data-tip attribute
// shows its text while the mouse or pen hovers anywhere over it. The box sits
// just to the right of the panel, level with the hovered row, so it never
// covers the controls and the panel's scroll area does not cut it off.

// Wait this long, in milliseconds, before the first tooltip shows.
const DELAY_MILLISECONDS = 300;
// Pixels between the tooltip and the panel or the window edge.
const GAP = 8;

// needs:
//   panel  the panel element, whose rows carry data-tip
//   page   the DOM document
//   view   the window, for its height and timers
export function createTooltips({ panel, page, view }) {
  const tip = page.createElement('div');
  tip.id = 'tip';
  tip.setAttribute('role', 'tooltip');
  page.body.appendChild(tip);

  // The element whose text is showing, or about to show.
  let current = null;
  let timer = 0;

  function place() {
    const panelBox = panel.getBoundingClientRect();
    const rowBox = current.getBoundingClientRect();
    const height = tip.offsetHeight;
    const top = Math.max(GAP, Math.min(rowBox.top + rowBox.height / 2 - height / 2, view.innerHeight - height - GAP));
    tip.style.left = `${panelBox.right + GAP}px`;
    tip.style.top = `${top}px`;
  }

  function show(element) {
    current = element;
    tip.textContent = element.dataset.tip;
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
    const element = event.target.closest('[data-tip]');
    if (!element || element === current) return;
    view.clearTimeout(timer);
    // Moving from one option to the next swaps the text at once.
    if (tip.classList.contains('show')) show(element);
    else {
      current = element;
      timer = view.setTimeout(() => show(element), DELAY_MILLISECONDS);
    }
  }

  function onOut(event) {
    if (!current) return;
    const to = event.relatedTarget;
    // Still inside the same option.
    if (to && current.contains(to)) return;
    const next = to && panel.contains(to) ? to.closest('[data-tip]') : null;
    if (!next) hide();
  }

  panel.addEventListener('pointerover', onOver);
  panel.addEventListener('pointerout', onOut);
  panel.addEventListener('scroll', hide);

  return { hide };
}
