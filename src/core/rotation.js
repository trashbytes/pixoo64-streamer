// Automatic page rotation. Advances the active page on a timer, using an
// optional per-page duration and an optional allowlist. The timer is injected
// so tests can drive it without wall-clock waits.
//
// The rotation must not fight the user: any manual page change resets the
// timer, so a knob press is not undone seconds later, while the rotation's own
// advance leaves the timer alone (it has just been (re)scheduled).

export function createRotation({
  config,
  pageCount,
  currentIndex,
  pageNameAt,
  advance,
  log,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const duration = config?.interval ?? 0;
  const durations = config?.durations ?? {};
  const only = Array.isArray(config?.only) ? config.only : null;

  let timer = null;
  let running = false;

  const enabled = duration > 0 && pageCount() > 0;

  function nextDelay() {
    const name = pageNameAt(currentIndex());
    const pageDuration = name !== null ? durations[name] : undefined;
    return pageDuration ?? duration;
  }

  // The next allowed page, scanning forward and bounded by the number of pages
  // so a list that matches nothing cannot loop forever.
  function nextAllowedStep() {
    const count = pageCount();
    if (!only || only.length === 0) return 1;
    const allowed = new Set(only);
    for (let step = 1; step <= count; step++) {
      const index = (((currentIndex() + step) % count) + count) % count;
      if (allowed.has(pageNameAt(index))) return step;
    }
    return 1;
  }

  function schedule() {
    if (!running) return;
    timer = setTimer(tick, nextDelay());
    if (timer && timer.unref) timer.unref();
  }

  function tick() {
    timer = null;
    if (!running) return;
    const step = nextAllowedStep();
    Promise.resolve(advance(step)).then(
      () => {
        // Do not reset on our own advance: just schedule the next one.
        schedule();
      },
      (error) => {
        log?.error?.(`rotation advance failed: ${error?.message ?? error}`);
        schedule();
      },
    );
  }

  function start() {
    if (!enabled || running) return;
    running = true;
    schedule();
  }

  function stop() {
    running = false;
    if (timer) {
      clearTimer(timer);
      timer = null;
    }
  }

  // A manual page change restarts the countdown for the page now shown.
  function reset() {
    if (!running) return;
    if (timer) {
      clearTimer(timer);
      timer = null;
    }
    schedule();
  }

  return {
    start,
    stop,
    reset,
    nextDelay,
    status() {
      return { enabled, interval: duration };
    },
  };
}
