import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePolledResource } from "./usePolledResource";

type Feed = { value: number };

function response(status: number, body?: unknown, etag?: string) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: etag ? { ETag: etag } : {},
  });
}

describe("usePolledResource", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("loads, revalidates with the ETag, goes offline on errors and keeps the data", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(200, { value: 1 }, '"one"'))
      .mockResolvedValueOnce(response(304))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const { result, unmount } = renderHook(() => usePolledResource<Feed>("/feed", { cacheKey: "test" }));
    expect(result.current.status).toBe("loading");
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current).toMatchObject({ status: "live", data: { value: 1 }, fromCache: false });

    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(fetchMock.mock.calls[1][1].headers).toEqual({ "If-None-Match": '"one"' });
    expect(result.current).toMatchObject({ status: "live", data: { value: 1 } });

    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(result.current).toMatchObject({ status: "offline", data: { value: 1 } });
    unmount();
  });

  it("shows the cached feed after a reload without network, marked as cached", async () => {
    window.localStorage.setItem(
      "matchpoint:feed:test",
      JSON.stringify({ data: { value: 7 }, etag: '"seven"', receivedAt: 1_000 }),
    );
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const { result, unmount } = renderHook(() => usePolledResource<Feed>("/feed", { cacheKey: "test" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current).toMatchObject({ status: "offline", data: { value: 7 }, fromCache: true, receivedAt: 1_000 });
    unmount();
  });

  it("ignores a poll that started before data was replaced by a save", async () => {
    let answer: (value: Response) => void = () => undefined;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(200, { value: 1 }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal("fetch", fetchMock);

    const { result, unmount } = renderHook(() => usePolledResource<Feed>("/feed"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // The save answers first; the older poll answers afterwards and must not win.
    act(() => result.current.replace({ value: 3 }));
    await act(async () => {
      answer(response(200, { value: 2 }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.data).toEqual({ value: 3 });
    unmount();
  });
});

describe("usePolledResource timeouts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("counts a request that never answers as offline after 15 seconds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ value: 1 }), { status: 200 }))
      .mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
      );
    vi.stubGlobal("fetch", fetchMock);

    const { result, unmount } = renderHook(() => usePolledResource<{ value: number }>("/feed"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.status).toBe("live");
    await act(() => vi.advanceTimersByTimeAsync(10_000 + 14_999));
    expect(result.current.status).toBe("live");
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(result.current).toMatchObject({ status: "offline", data: { value: 1 } });
    unmount();
  });
});
