// A small stand-in for the DOM document, with just what src/ui/menus.js
// uses: elements with children, text, classes, attributes and events.

export function fakePage() {
  return { createElement: (tagName) => fakeElement(tagName) };
}

function fakeElement(tagName) {
  const classes = new Set();
  const attributes = new Map();
  const listeners = new Map();
  const element = {
    tagName: tagName.toUpperCase(),
    children: [],
    text: '',
    id: '',
    hidden: false,
    dataset: {},
    focused: false,
    get className() {
      return [...classes].join(' ');
    },
    set className(names) {
      classes.clear();
      for (const name of names.split(' ').filter(Boolean)) classes.add(name);
    },
    get textContent() {
      return [element.text, ...element.children.map((child) => (typeof child === 'string' ? child : child.textContent))].join('');
    },
    set textContent(text) {
      element.text = text;
      element.children = [];
    },
    classList: {
      add: (name) => classes.add(name),
      contains: (name) => classes.has(name),
      toggle: (name, on = !classes.has(name)) => (on ? classes.add(name) : classes.delete(name)),
    },
    setAttribute: (name, value) => attributes.set(name, String(value)),
    getAttribute: (name) => attributes.get(name) ?? null,
    append: (...items) => element.children.push(...items),
    replaceChildren: (...items) => {
      element.children = items;
    },
    addEventListener: (type, listener) => listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    // Sends an event to the element's own listeners, as a browser would.
    dispatch(type, fields = {}) {
      const event = {
        type,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() {
          event.defaultPrevented = true;
        },
        stopPropagation() {
          event.propagationStopped = true;
        },
        ...fields,
      };
      for (const listener of listeners.get(type) ?? []) listener(event);
      return event;
    },
    contains: (other) => allElements(element).includes(other),
    focus() {
      element.focused = true;
    },
    blur() {
      element.focused = false;
    },
  };
  return element;
}

// Every element under `root`, root first, in page order.
export function allElements(root) {
  const elements = [root];
  for (const child of root.children) if (typeof child !== 'string') elements.push(...allElements(child));
  return elements;
}
