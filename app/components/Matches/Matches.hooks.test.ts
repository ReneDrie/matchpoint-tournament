import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MatchesData, StaffUser, TournamentMatch } from "../shared/types";
import { OFFLINE_MESSAGE, UNCONFIRMED_MESSAGE, useMatches } from "./Matches.hooks";

const host: StaffUser = { id: 7, name: "Host", email: "host@example.nl", role: "host", csrf_token: "token" };

function match(overrides: Partial<TournamentMatch> = {}): TournamentMatch {
  return {
    id: 11,
    round_number: 1,
    bracket_position: 1,
    player_one_id: 1,
    player_two_id: 2,
    player_one_name: "Een",
    player_two_name: "Twee",
    player_one_is_bye: false,
    player_two_is_bye: false,
    winner_id: null,
    winner_name: null,
    status: "scheduled",
    result_type: null,
    ...overrides,
  } as TournamentMatch;
}

const payload = (winner: number | null = null): MatchesData =>
  ({ matches: [match({ winner_id: winner })], round_count: 1, results_open: true }) as MatchesData;
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe("useMatches offline behaviour", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows the cached matches read-only after a reload offline and sends nothing on a tap", async () => {
    window.localStorage.setItem(
      "matchpoint:feed:staff:7:1:matches",
      JSON.stringify({ data: payload(), etag: null, receivedAt: 1_000 }),
    );
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const { result, unmount } = renderHook(() => useMatches(1, host));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.data.matches).toHaveLength(1);
    expect(result.current.status).toBe("offline");
    expect(result.current.writable).toBe(false);

    const calls = fetchMock.mock.calls.length;
    act(() => result.current.choose(result.current.data.matches[0], 1));
    expect(result.current.selected).toBeNull();
    expect(result.current.notice).toBe(OFFLINE_MESSAGE);
    expect(fetchMock.mock.calls.length).toBe(calls);
    unmount();
  });

  it("marks a save without an answer as unconfirmed until a later refresh shows the server state", async () => {
    let refreshes = 0;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "POST") return Promise.reject(new TypeError("Failed to fetch"));
      refreshes++;
      // The save did reach the server: later refreshes show the winner.
      return Promise.resolve(ok(payload(refreshes > 1 ? 1 : null)));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result, unmount } = renderHook(() => useMatches(1, host));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.writable).toBe(true);

    act(() => result.current.choose(result.current.data.matches[0], 1));
    await act(async () => {
      await result.current.submit();
    });
    expect(result.current.isUnconfirmed(11)).toBe(true);
    expect(result.current.error).toBe(UNCONFIRMED_MESSAGE);
    // Locked: another tap on this match sends nothing.
    act(() => result.current.choose(result.current.data.matches[0], 2));
    expect(result.current.selected).toBeNull();
    expect(result.current.notice).toBe(UNCONFIRMED_MESSAGE);

    // The refresh sent after the failure shows the server's actual state and unlocks the match.
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(result.current.isUnconfirmed(11)).toBe(false);
    expect(result.current.data.matches[0].winner_id).toBe(1);
    expect(result.current.error).toBe("");
    expect(result.current.notice).toBe("");
    unmount();
  });
});
