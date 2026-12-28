// Deep freeze: stops any later change to a value and to everything inside it.

export function deepFreeze(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}
