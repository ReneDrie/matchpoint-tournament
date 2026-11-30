// Unit tests for the timing logic of the public screens, with fake timers. Node runs the
// TypeScript modules directly (type stripping), so no extra frontend test runner is needed.
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createSlideshow } from "../app/components/LivePresentation/slideshow.ts";
import { createPoller, nextPollDelay } from "../app/components/shared/poller.ts";

const fakeTimers = () => ({
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle),
});
/** Advances fake time in 1-second steps, so timers armed by a timer also fire. */
const advance = (ms) => {
  for (let elapsed = 0; elapsed < ms; elapsed += 1_000) mock.timers.tick(Math.min(1_000, ms - elapsed));
};
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

test("three slides of 10 seconds cycle 1, 2, 3 and back to 1 within 35 seconds", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const shown = [0];
    const show = createSlideshow({
      durations: () => [10, 10, 10],
      onChange: (index) => shown.push(index),
      timers: fakeTimers(),
    });
    show.start();
    advance(35_000);
    assert.deepEqual(shown, [0, 1, 2, 0]);
    advance(10_000);
    assert.deepEqual(shown, [0, 1, 2, 0, 1]);
    show.stop();
  } finally {
    mock.timers.reset();
  }
});

test("each slide uses its own duration, and new data does not restart the countdown", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let durations = [5, 20];
    const shown = [0];
    const show = createSlideshow({
      durations: () => durations,
      onChange: (index) => shown.push(index),
      timers: fakeTimers(),
    });
    show.start();
    // A poll every 3 seconds with the same slides must not hold the slide back.
    for (let second = 3; second <= 6; second += 3) {
      advance(3_000);
      show.refresh();
    }
    assert.deepEqual(shown, [0, 1]);
    // Slide 2 started at t=5 s and lasts 20 s: still showing at t=24 s, next at t=25 s.
    advance(18_000);
    assert.deepEqual(shown, [0, 1]);
    advance(1_000);
    assert.deepEqual(shown, [0, 1, 0]);
    // The list shrinks while on the last slide: back to the first.
    show.next();
    durations = [5];
    show.refresh();
    assert.equal(shown.at(-1), 0);
    // A manual advance re-arms the timer for the new slide.
    show.next();
    advance(5_000);
    assert.deepEqual(shown.slice(-2), [0, 0]);
    show.stop();
  } finally {
    mock.timers.reset();
  }
});

test("poll delays: 10 s visible, 60 s hidden, backoff with ±20% jitter up to 60 s", () => {
  assert.equal(nextPollDelay(0, false), 10_000);
  assert.equal(nextPollDelay(0, true), 60_000);
  assert.equal(
    nextPollDelay(1, false, () => 0.5),
    10_000,
  );
  assert.equal(
    nextPollDelay(2, false, () => 0.5),
    20_000,
  );
  assert.equal(
    nextPollDelay(3, false, () => 0.5),
    40_000,
  );
  assert.equal(
    nextPollDelay(9, false, () => 0.5),
    60_000,
  );
  assert.equal(
    nextPollDelay(2, false, () => 0),
    16_000,
  );
  assert.equal(
    nextPollDelay(2, false, () => 0.9999999),
    24_000,
  );
  assert.equal(
    nextPollDelay(1, true, () => 0),
    60_000,
    "hidden never polls faster than 60 s",
  );
});

test("the poller never overlaps requests, sends the ETag and keeps data on 304 and errors", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const calls = [];
    const events = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const answers = [
      { kind: "data", data: { v: 1 }, etag: '"a"' },
      { kind: "unchanged" },
      new Error("offline"),
      new Error("offline"),
      { kind: "data", data: { v: 2 }, etag: '"b"' },
    ];
    const resolvers = [];
    const poller = createPoller({
      fetchOnce: (etag) => {
        calls.push(etag);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise((resolve, reject) => {
          resolvers.push(() => {
            inFlight--;
            const answer = answers.shift();
            if (answer instanceof Error) reject(answer);
            else resolve(answer);
          });
        });
      },
      onData: (data, etag) => events.push(["data", data.v, etag]),
      onUnchanged: () => events.push(["unchanged"]),
      onError: (_error, failures) => events.push(["error", failures]),
      isHidden: () => false,
      random: () => 0.5,
      timers: fakeTimers(),
    });
    poller.start();
    // A slow request: time passes and refreshNow is called, but nothing overlaps.
    mock.timers.tick(30_000);
    poller.refreshNow();
    assert.equal(calls.length, 1);
    resolvers.shift()();
    await flush();
    mock.timers.tick(10_000);
    assert.equal(calls.length, 2);
    resolvers.shift()();
    await flush();
    mock.timers.tick(10_000);
    resolvers.shift()();
    await flush();
    // First error: retry after 10 s; second error: after 20 s.
    mock.timers.tick(10_000);
    assert.equal(calls.length, 4);
    resolvers.shift()();
    await flush();
    mock.timers.tick(19_999);
    assert.equal(calls.length, 4);
    mock.timers.tick(1);
    assert.equal(calls.length, 5);
    resolvers.shift()();
    await flush();
    assert.equal(maxInFlight, 1);
    assert.deepEqual(calls, [null, '"a"', '"a"', '"a"', '"a"']);
    assert.deepEqual(events, [["data", 1, '"a"'], ["unchanged"], ["error", 1], ["error", 2], ["data", 2, '"b"']]);
    poller.stop();
    mock.timers.tick(120_000);
    assert.equal(calls.length, 5, "a stopped poller does not poll");
  } finally {
    mock.timers.reset();
  }
});
