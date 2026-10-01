// Positive modulo: pager(-1, 4) === 3. Used for page and frame rotation.
export function pager(input, max) {
  return ((input % max) + max) % max;
}

// The single place that writes a page-index change: applies the wrap and
// persists it. `delta` may be any signed step; `pageCount` of 0 is a no-op.
export async function advancePage({ db, pageCount, delta }) {
  if (pageCount <= 0) return;
  db.data.page = pager((db.data.page ?? 0) + delta, pageCount);
  await db.write();
}
