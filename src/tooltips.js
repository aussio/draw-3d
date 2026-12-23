// One shared tooltip for the panel. Any element with a data-tip attribute
// shows its text while the mouse or pen hovers anywhere over it. The box sits
// just to the right of the panel, level with the hovered row, so it never
// covers the controls and the panel's scroll area does not cut it off.

const DELAY_MS = 300; // wait this long before the first tooltip shows

export function setupTooltips(panel) {
  const tip = document.createElement('div');
  tip.id = 'tip';
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);

  let current = null; // the element whose text is showing (or about to show)
  let timer = 0;

  function place() {
    const p = panel.getBoundingClientRect();
    const r = current.getBoundingClientRect();
    const h = tip.offsetHeight;
    const top = Math.max(8, Math.min(r.top + r.height / 2 - h / 2, innerHeight - h - 8));
    tip.style.left = `${p.right + 8}px`;
    tip.style.top = `${top}px`;
  }

  function show(el) {
    current = el;
    tip.textContent = el.dataset.tip;
    place();
    tip.classList.add('show');
  }

  function hide() {
    clearTimeout(timer);
    current = null;
    tip.classList.remove('show');
  }

  panel.addEventListener('pointerover', (ev) => {
    if (ev.pointerType === 'touch') return; // a finger has no hover
    const el = ev.target.closest('[data-tip]');
    if (!el || el === current) return;
    clearTimeout(timer);
    // Moving from one option to the next swaps the text at once.
    if (tip.classList.contains('show')) show(el);
    else {
      current = el;
      timer = setTimeout(() => show(el), DELAY_MS);
    }
  });

  panel.addEventListener('pointerout', (ev) => {
    if (!current) return;
    const to = ev.relatedTarget;
    if (to && current.contains(to)) return; // still inside the same option
    const next = to && panel.contains(to) ? to.closest('[data-tip]') : null;
    if (!next) hide();
  });

  panel.addEventListener('scroll', hide);
}
