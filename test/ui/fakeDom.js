// A very small stand-in for the browser page, so a Node test can build a
// panel, click its buttons and type in its boxes. It has only what the
// library panel uses. Events go up from the element to the page's body and
// then to the window, unless a listener stops them, as in a browser.

class FakeElement {
  constructor(page, tagName) {
    this.page = page;
    this.tagName = tagName.toUpperCase();
    this.parent = null;
    this.children = [];
    this.classes = new Set();
    this.listeners = new Map();
    this.style = {};
    this.textContent = '';
    this.value = '';
    this.hidden = false;
    const element = this;
    this.classList = {
      add: (name) => element.classes.add(name),
      remove: (name) => element.classes.delete(name),
      contains: (name) => element.classes.has(name),
      toggle: (name, on = !element.classes.has(name)) => (on ? element.classes.add(name) : element.classes.delete(name), on),
    };
  }

  get className() {
    return [...this.classes].join(' ');
  }

  set className(text) {
    this.classes = new Set(text.split(' ').filter(Boolean));
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  // Sends an event of this type, such as { key: 'Enter' } for keydown, and
  // returns it, with `stopped` and `defaultPrevented`.
  dispatch(type, fields = {}) {
    const event = {
      type,
      target: this,
      stopped: false,
      defaultPrevented: false,
      stopPropagation() {
        event.stopped = true;
      },
      preventDefault() {
        event.defaultPrevented = true;
      },
      ...fields,
    };
    const bubbles = type !== 'blur' && type !== 'focus';
    let at = this;
    while (at && !event.stopped) {
      for (const listener of at.listeners.get(type) ?? []) listener(event);
      at = bubbles ? at.parent : null;
    }
    return event;
  }

  click() {
    return this.dispatch('click');
  }

  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
    this.append(...nodes);
  }

  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }

  replaceWith(node) {
    this.after(node);
    this.remove();
  }

  after(node) {
    const parent = this.parent;
    node.remove();
    node.parent = parent;
    parent.children.splice(parent.children.indexOf(this) + 1, 0, node);
  }

  focus() {
    this.page.activeElement = this;
  }

  blur() {
    if (this.page.activeElement !== this) return;
    this.page.activeElement = this.page.body;
    this.dispatch('blur');
  }

  select() {}

  // Every element under this one with the class, in page order.
  findAll(className) {
    return this.children.flatMap((child) => [...(child.classes.has(className) ? [child] : []), ...child.findAll(className)]);
  }

  find(className) {
    return this.findAll(className)[0] ?? null;
  }
}

// { page, view }: the DOM document and the window. The body sits under the
// window, so events from the page reach the window's listeners last.
export function fakePage() {
  const view = new FakeElement(null, 'window');
  const page = { activeElement: null, createElement: (tagName) => new FakeElement(page, tagName) };
  view.page = page;
  page.body = page.createElement('body');
  page.body.parent = view;
  page.activeElement = page.body;
  return { page, view };
}
