// Persistence and the live Home Assistant state.
//
// lowdb holds everything that survives a restart under a single object:
//   db.data.page        current page index
//   db.data.background  selected background name (owned by the gifs page)
//   db.data.autoplay    background autoplay flag (owned by the gifs page)
//   db.data.backdrop    page name drawn behind every page, null = none
//   db.data.pages       per-page stores, keyed by page directory name
//
// Pages never touch db.data directly: they receive a store scoped to their own
// name via the render context.

import { JSONFilePreset } from 'lowdb/node';

function defaultData() {
  return {
    page: 0,
    background: 0,
    autoplay: false,
    // Name of the page drawn behind every other page. `null` means no backdrop
    // at all — a page then only shows what it paints itself. Only pages that
    // declare `backdrop: true` may appear here.
    backdrop: 'gifs',
    pages: {},
  };
}

export async function createState(file) {
  // lowdb uses the passed object as db.data by reference. A shared module-level
  // constant would therefore be mutated by the first createState() call and all
  // later calls (with their own, fresh files) would inherit those values.
  const db = await JSONFilePreset(file, defaultData());
  for (const [key, value] of Object.entries(defaultData())) {
    if (db.data[key] === undefined) {
      db.data[key] = key === 'pages' ? {} : value;
    }
  }
  if (db.data.pages === null || typeof db.data.pages !== 'object') {
    db.data.pages = {};
  }
  await db.write();

  return {
    db,
    // Live entities, replaced on every Home Assistant update.
    entities: {},
    // Pending page action, consumed by the render loop for exactly one frame.
    action: '',
    store(name) {
      if (!db.data.pages[name]) {
        db.data.pages[name] = {};
      }
      const pages = db.data.pages;
      return {
        get(key, fallback) {
          return pages[name][key] === undefined ? fallback : pages[name][key];
        },
        async set(key, value) {
          pages[name][key] = value;
          await db.write();
        },
      };
    },
    close() {
      return db.write();
    },
  };
}
