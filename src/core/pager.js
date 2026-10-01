// Positive modulo: pager(-1, 4) === 3. Used for page and frame rotation.
export function pager(input, max) {
  return ((input % max) + max) % max;
}
