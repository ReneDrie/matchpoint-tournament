/**
 * Slideshow timing without React. After every change of slide (automatic or manual) the next
 * advance is armed with the new slide's own duration, so equal durations keep cycling.
 */

import type { Timers } from "../shared/poller";

export type Slideshow = {
  start: () => void;
  stop: () => void;
  next: () => void;
  previous: () => void;
  /** Call when the list of slides changed; keeps the position in range; re-arms only when the duration changed. */
  refresh: () => void;
};

export function createSlideshow({
  durations,
  onChange,
  timers = {
    setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
    clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
}: {
  /** Durations in seconds of the current slides, in order. */
  durations: () => number[];
  onChange: (index: number) => void;
  timers?: Timers;
}): Slideshow {
  let index = 0;
  let timer: unknown = null;
  let armedSeconds: number | null = null;
  let running = false;

  function currentSeconds() {
    const list = durations();
    return list.length === 0 ? null : Math.max(1, list[index % list.length] || 10);
  }

  function arm() {
    timers.clearTimeout(timer);
    timer = null;
    armedSeconds = null;
    if (!running) return;
    const seconds = currentSeconds();
    if (seconds === null) return;
    armedSeconds = seconds;
    timer = timers.setTimeout(() => go(index + 1), seconds * 1000);
  }

  function go(target: number) {
    const count = durations().length || 1;
    index = ((target % count) + count) % count;
    onChange(index);
    arm();
  }

  return {
    start() {
      running = true;
      arm();
    },
    stop() {
      running = false;
      timers.clearTimeout(timer);
      timer = null;
      armedSeconds = null;
    },
    next: () => go(index + 1),
    previous: () => go(index - 1),
    refresh() {
      const count = durations().length || 1;
      if (index >= count) {
        go(0);
        return;
      }
      // New data every poll must not restart the countdown; only a changed duration does.
      if (currentSeconds() !== armedSeconds) arm();
    },
  };
}
