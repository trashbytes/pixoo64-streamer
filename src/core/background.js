// Background-GIF registry. Backgrounds are registered by a page (the gifs
// page), never by the core. The render loop draws the selected background
// behind every page that has `background: true`.
//
// Selection and the autoplay flag live in db.data.background / db.data.autoplay
// because they are top-level runtime state (see AGENTS.md). The registry is the
// only thing that reads or writes them.
//
// The methods are closure-local (no `this`) so they survive being destructured
// — registerBackground in particular is passed around unbound.

import { pager } from './pager.js';

export function createBackgroundRegistry({ db, state, log } = {}) {
  const backgrounds = [];

  function index() {
    if (!db || backgrounds.length === 0) return 0;
    return pager(db.data.background ?? 0, backgrounds.length);
  }

  function current(value) {
    if (backgrounds.length === 0) return undefined;
    const i = value === undefined ? index() : pager(value, backgrounds.length);
    return backgrounds[i];
  }

  async function select(delta) {
    if (!db || backgrounds.length === 0) return;
    db.data.background = pager(
      (db.data.background ?? 0) + delta,
      backgrounds.length,
    );
    await db.write();
  }

  return {
    registerBackground(name, frames) {
      const existing = backgrounds.findIndex((b) => b.name === name);
      const entry = { name, frames };
      if (existing === -1) {
        backgrounds.push(entry);
      } else {
        backgrounds[existing] = entry;
      }
      log?.debug(`registered background "${name}" (${frames.length} frames)`);
    },
    list() {
      return backgrounds.map((b) => b.name);
    },
    count() {
      return backgrounds.length;
    },
    current,
    name(value) {
      return current(value)?.name;
    },
    select,
    advance() {
      return select(1);
    },
    autoplay() {
      return Boolean(db?.data.autoplay);
    },
    async toggleAutoplay() {
      if (!db) return;
      db.data.autoplay = !db.data.autoplay;
      await db.write();
    },
    setAutoplay(value) {
      if (!db) return;
      db.data.autoplay = Boolean(value);
      return db.write();
    },
  };
}
