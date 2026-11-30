/**
 * Sequential polling without React, so it can be tested with fake timers.
 *
 * - The next request is scheduled only after the previous one finished: requests never overlap.
 * - Visible: every `visibleMs`. Hidden: every `hiddenMs`.
 * - After errors: exponential backoff from `visibleMs` up to `maxBackoffMs`, with ±20% jitter.
 * - The ETag of the last data is sent along; "unchanged" answers keep the current data.
 */

export type PollResult<T> = { kind: "data"; data: T; etag: string | null } | { kind: "unchanged" };

export type Timers = {
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

export type PollerOptions<T> = {
  fetchOnce: (etag: string | null, signal: AbortSignal) => Promise<PollResult<T>>;
  onData: (data: T, etag: string | null, receivedAt: number) => void;
  onUnchanged: (receivedAt: number) => void;
  onError: (error: unknown, failures: number) => void;
  isHidden: () => boolean;
  initialEtag?: string | null;
  visibleMs?: number;
  hiddenMs?: number;
  maxBackoffMs?: number;
  random?: () => number;
  now?: () => number;
  timers?: Timers;
};

export type Poller = {
  start: () => void;
  stop: () => void;
  /** Polls now, unless a request is already running (then that one counts). */
  refreshNow: () => void;
  setEtag: (etag: string | null) => void;
};

export const POLL_DEFAULTS = { visibleMs: 10_000, hiddenMs: 60_000, maxBackoffMs: 60_000 };

/** Delay before the next poll. `random` returns [0, 1); jitter is ±20% and only applies after errors. */
export function nextPollDelay(
  failures: number,
  hidden: boolean,
  random: () => number = Math.random,
  { visibleMs, hiddenMs, maxBackoffMs } = POLL_DEFAULTS,
): number {
  const interval = hidden ? hiddenMs : visibleMs;
  if (failures === 0) return interval;
  const backoff = Math.min(maxBackoffMs, visibleMs * 2 ** (failures - 1));
  const jittered = backoff * (0.8 + random() * 0.4);
  return Math.round(Math.max(hidden ? hiddenMs : 0, jittered));
}

export function createPoller<T>(options: PollerOptions<T>): Poller {
  const timers: Timers = options.timers ?? {
    setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
    clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const intervals = {
    visibleMs: options.visibleMs ?? POLL_DEFAULTS.visibleMs,
    hiddenMs: options.hiddenMs ?? POLL_DEFAULTS.hiddenMs,
    maxBackoffMs: options.maxBackoffMs ?? POLL_DEFAULTS.maxBackoffMs,
  };
  let etag = options.initialEtag ?? null;
  let failures = 0;
  let timer: unknown = null;
  let running = false;
  let stopped = true;
  let controller: AbortController | null = null;

  function schedule() {
    if (stopped) return;
    timers.clearTimeout(timer);
    timer = timers.setTimeout(run, nextPollDelay(failures, options.isHidden(), random, intervals));
  }

  async function run() {
    if (stopped || running) return;
    timers.clearTimeout(timer);
    timer = null;
    running = true;
    controller = new AbortController();
    try {
      const result = await options.fetchOnce(etag, controller.signal);
      if (stopped) return;
      failures = 0;
      if (result.kind === "data") {
        etag = result.etag;
        options.onData(result.data, result.etag, now());
      } else {
        options.onUnchanged(now());
      }
    } catch (error) {
      if (stopped) return;
      failures += 1;
      options.onError(error, failures);
    } finally {
      running = false;
      controller = null;
      schedule();
    }
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      void run();
    },
    stop() {
      stopped = true;
      timers.clearTimeout(timer);
      timer = null;
      controller?.abort();
    },
    refreshNow() {
      if (!stopped && !running) void run();
    },
    setEtag(value) {
      etag = value;
    },
  };
}
