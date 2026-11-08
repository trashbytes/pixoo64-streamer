// Action dispatch. next_page, prev_page and backdrop are global: they change
// what the app displays, not what a page draws. Every other action is stored as
// the pending page action and handed to the active page for exactly one frame.

import { advancePage } from '#core/pager.js';

export const GLOBAL_ACTIONS = new Set(['next_page', 'prev_page', 'backdrop']);

export function createActionDispatcher({
  db,
  state,
  pageCount,
  onPageChange,
  onBackdrop,
}) {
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

    // The active page becomes the backdrop, or stops being it. Which pages may
    // do that is the app's decision (`backdrop: true`), not the trigger's.
    if (trigger.action === 'backdrop') {
      if (onBackdrop) await onBackdrop();
      return;
    }

    state.action = trigger.action;
  }

  return { dispatch };
}
