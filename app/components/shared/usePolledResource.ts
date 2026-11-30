"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPoller, type Poller, type PollResult } from "./poller";

export type ConnectionStatus = "loading" | "live" | "offline";

type Cached<T> = { data: T; etag: string | null; receivedAt: number };

/**
 * A request without an answer in this time counts as failed. Venue wifi can swallow requests
 * without an error; without a limit one hanging poll would stall polling and keep showing "Live".
 */
export const REQUEST_TIMEOUT_MS = 15_000;

/** localStorage prefix of every cached feed; staff feeds use `staff:` keys below it (see staffCache.ts). */
export const CACHE_PREFIX = "matchpoint:feed:";

function readCache<T>(key: string): Cached<T> | null {
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + key);
    return raw ? (JSON.parse(raw) as Cached<T>) : null;
  } catch {
    return null;
  }
}

function writeCache<T>(key: string, value: Cached<T>) {
  try {
    window.localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch {
    // Private mode or a full quota: keep working from memory only.
  }
}

/**
 * Polls a JSON resource with the shared poller (sequential, slower when hidden, backoff with
 * jitter, ETag/304). With a `cacheKey` the last good response is kept in localStorage, so a
 * reload without network still shows it, marked as `fromCache`.
 *
 * `replace` sets data from elsewhere (such as a save response); a poll that started before it
 * is ignored, so it cannot overwrite newer data with an older answer.
 */
export function usePolledResource<T>(
  url: string,
  {
    cacheKey = null,
    credentials = "omit",
    errorMessage = "De gegevens konden niet worden geladen.",
  }: { cacheKey?: string | null; credentials?: RequestCredentials; errorMessage?: string } = {},
) {
  const [data, setData] = useState<T | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("loading");
  const [fromCache, setFromCache] = useState(false);
  const [receivedAt, setReceivedAt] = useState<number | null>(null);
  // When the request behind the current state was sent: an answer to a request sent before some
  // event (such as a failed save) says nothing about the server's state after that event.
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const poller = useRef<Poller | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    let active = true;
    let started = generation.current;
    let sentAt = 0;

    const fetchOnce = async (etag: string | null, signal: AbortSignal): Promise<PollResult<T>> => {
      started = generation.current;
      sentAt = Date.now();
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(new DOMException("Timeout", "TimeoutError")), REQUEST_TIMEOUT_MS);
      const stop = () => timeout.abort(signal.reason);
      signal.addEventListener("abort", stop);
      let response: Response;
      try {
        response = await fetch(url, {
          credentials,
          cache: "no-store",
          signal: timeout.signal,
          headers: etag ? { "If-None-Match": etag } : undefined,
        });
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      }
      if (response.status === 304) return { kind: "unchanged" };
      const result = await response.json().catch(() => null);
      if (!response.ok || result === null) throw new Error(result?.error ?? errorMessage);
      return { kind: "data", data: result as T, etag: response.headers.get("ETag") };
    };

    const instance = createPoller<T>({
      fetchOnce,
      isHidden: () => document.visibilityState === "hidden",
      onData(next, etag, at) {
        if (!active || started !== generation.current) return;
        setData(next);
        setStatus("live");
        setFromCache(false);
        setReceivedAt(at);
        setRequestedAt(sentAt);
        setError("");
        if (cacheKey) writeCache(cacheKey, { data: next, etag, receivedAt: at });
      },
      onUnchanged(at) {
        if (!active) return;
        setStatus("live");
        setFromCache(false);
        setReceivedAt(at);
        setRequestedAt(sentAt);
        setError("");
        if (cacheKey) {
          const cached = readCache<T>(cacheKey);
          if (cached) writeCache(cacheKey, { ...cached, receivedAt: at });
        }
      },
      onError(cause) {
        if (!active) return;
        setStatus("offline");
        setError(cause instanceof Error ? cause.message : errorMessage);
      },
    });
    poller.current = instance;

    // The cache is read after mount, so the pre-rendered HTML and the first render match.
    void Promise.resolve().then(() => {
      if (!active) return;
      const cached = cacheKey ? readCache<T>(cacheKey) : null;
      if (cached) {
        setData(cached.data);
        setFromCache(true);
        setReceivedAt(cached.receivedAt);
        instance.setEtag(cached.etag);
      }
      instance.start();
    });

    const wake = () => {
      if (document.visibilityState === "visible") instance.refreshNow();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      active = false;
      instance.stop();
      poller.current = null;
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [url, cacheKey, credentials, errorMessage]);

  const replace = useCallback((next: T) => {
    generation.current += 1;
    setData(next);
  }, []);
  const refresh = useCallback(() => poller.current?.refreshNow(), []);

  return { data, status, fromCache, receivedAt, requestedAt, error, replace, refresh };
}
