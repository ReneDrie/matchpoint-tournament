import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSlideshow } from "./slideshow";

describe("createSlideshow", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("cycles three slides of 10 seconds: 1, 2, 3 and back to 1 within 35 seconds", () => {
    const shown = [0];
    const show = createSlideshow({ durations: () => [10, 10, 10], onChange: (index) => shown.push(index) });
    show.start();
    vi.advanceTimersByTime(35_000);
    expect(shown).toEqual([0, 1, 2, 0]);
    vi.advanceTimersByTime(10_000);
    expect(shown).toEqual([0, 1, 2, 0, 1]);
    show.stop();
  });

  it("uses each slide's own duration and is not held back by data refreshes", () => {
    let durations = [5, 20];
    const shown = [0];
    const show = createSlideshow({ durations: () => durations, onChange: (index) => shown.push(index) });
    show.start();
    // A poll every 3 seconds with unchanged slides must not restart the countdown.
    vi.advanceTimersByTime(3_000);
    show.refresh();
    vi.advanceTimersByTime(3_000);
    show.refresh();
    expect(shown).toEqual([0, 1]);
    // Slide 2 started at t=5 s and lasts 20 s.
    vi.advanceTimersByTime(18_000);
    expect(shown).toEqual([0, 1]);
    vi.advanceTimersByTime(1_000);
    expect(shown).toEqual([0, 1, 0]);
    // The list shrinks while on the last slide: back to the first.
    show.next();
    durations = [5];
    show.refresh();
    expect(shown.at(-1)).toBe(0);
    show.stop();
  });
});
