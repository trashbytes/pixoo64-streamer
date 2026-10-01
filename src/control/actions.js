// Action dispatch. next_page and prev_page are global and move the page index.
// Every other action is stored as the pending page action and handed to the
// active page for exactly one frame.

import { pager } from '#core/pager.js';

export const GLOBAL_ACTIONS = new Set(['next_page', 'prev_page']);

export function createActionDispatcher({ db, state, pageCount }) {
  async function dispatch(trigger) {
    if (!trigger?.action) return;

    if (trigger.page) {
      const count = pageCount();
      if (count > 0) {
        db.data.page = pager((db.data.page ?? 0) + trigger.page, count);
        await db.write();
      }
    }

    if (trigger.action === 'next_page' || trigger.action === 'prev_page') {
      const count = pageCount();
      if (count > 0) {
        const delta = trigger.action === 'next_page' ? 1 : -1;
        db.data.page = pager((db.data.page ?? 0) + delta, count);
        await db.write();
      }
      return;
    }

    state.action = trigger.action;
  }

  return { dispatch };
}
