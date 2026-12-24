// A text for the status line that says the user's action did not happen or
// failed, such as "Select parts of two or more objects to join them." The
// status line flashes orange for it. Every other status text stays a plain
// string.
export function errorText(text) {
  return Object.freeze({ text, error: true });
}

// A plain string or an error text, as { text, error }.
export function readStatusText(value) {
  if (typeof value === 'string') return { text: value, error: false };
  return { text: value?.text ?? '', error: value?.error === true };
}
