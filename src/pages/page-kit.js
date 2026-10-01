// definePage() — the contract every page uses. A page module calls it with its
// own import.meta.url (so the loader can find the page directory), a set of
// defaults for its settings block and, optionally, a setup and render function.

export function definePage(metaUrl, definition) {
  return Object.freeze({
    metaUrl,
    defaults: definition.defaults ?? {},
    requires: definition.requires ?? null,
    setup: definition.setup ?? null,
    render: definition.render ?? null,
  });
}
