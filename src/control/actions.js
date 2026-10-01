// Action dispatch. next_page and prev_page are global and move the page index.
// Every other action is stored as the pending page action and handed to the
// active page for exactly one frame.

import { advancePage } from '#core/pager.js';

export const GLOBAL_ACTIONS = new Set(['next_page', 'prev_page']);

export function createActionDispatcher({ db, state, pageCount, onPageChange }) {
  async function dispatch(trigger) {
    if (!trigger?.action) return;

    if (trigger.page) {
      await advancePage({ db, pageCount: pageCount(), delta: trigger.page });
      if (onPageChange) onPageChange();
    }

    if (trigger.action === 'next_page' || trigger.action === 'prev_page') {
      const delta = trigger.action === 'next_page' ? 1 : -1;
      await advancePage({ db, pageCount: pageCount(), delta });
      if (onPageChange) onPageChange();
      return;
    }

    state.action = trigger.action;
  }

  return { dispatch };
}
