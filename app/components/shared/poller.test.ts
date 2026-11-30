import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPoller, nextPollDelay, type PollResult } from "./poller";

describe("nextPollDelay", () => {
  it("polls every 10 s visible, 60 s hidden, and backs off with ±20% jitter up to 60 s", () => {
    expect(nextPollDelay(0, false)).toBe(10_000);
    expect(nextPollDelay(0, true)).toBe(60_000);
    expect(nextPollDelay(1, false, () => 0.5)).toBe(10_000);
    expect(nextPollDelay(2, false, () => 0.5)).toBe(20_000);
    expect(nextPollDelay(3, false, () => 0.5)).toBe(40_000);
    expect(nextPollDelay(9, false, () => 0.5)).toBe(60_000);
    expect(nextPollDelay(2, false, () => 0)).toBe(16_000);
    expect(nextPollDelay(2, false, () => 0.9999999)).toBe(24_000);
    expect(nextPollDelay(1, true, () => 0)).toBe(60_000);
  });
});

describe("createPoller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("never overlaps requests, sends the ETag and keeps data on 304 and errors", async () => {
    const calls: (string | null)[] = [];
    const events: unknown[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const answers: (PollResult<{ v: number }> | Error)[] = [
      { kind: "data", data: { v: 1 }, etag: '"a"' },
      { kind: "unchanged" },
      new Error("offline"),
      new Error("offline"),
      { kind: "data", data: { v: 2 }, etag: '"b"' },
    ];
    const finish: (() => void)[] = [];
    const poller = createPoller<{ v: number }>({
      fetchOnce: (etag) => {
        calls.push(etag);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise((resolve, reject) => {
          finish.push(() => {
            inFlight--;
            const answer = answers.shift()!;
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
    });
    const settle = async () => {
      finish.shift()!();
      await vi.advanceTimersByTimeAsync(0);
    };

    poller.start();
    // A slow first request: time passes and refreshNow is called, but nothing overlaps.
    await vi.advanceTimersByTimeAsync(30_000);
    poller.refreshNow();
    expect(calls).toHaveLength(1);
    await settle();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toHaveLength(2);
    await settle();
    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    // First error: retry after 10 s; second error: after 20 s.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toHaveLength(4);
    await settle();
    await vi.advanceTimersByTimeAsync(19_999);
    expect(calls).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(5);
    await settle();

    expect(maxInFlight).toBe(1);
    expect(calls).toEqual([null, '"a"', '"a"', '"a"', '"a"']);
    expect(events).toEqual([["data", 1, '"a"'], ["unchanged"], ["error", 1], ["error", 2], ["data", 2, '"b"']]);
    poller.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toHaveLength(5);
  });
});
