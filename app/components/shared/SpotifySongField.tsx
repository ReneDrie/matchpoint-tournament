"use client";

import { useEffect, useState } from "react";
import { API_URL } from "./config";

type Track = {
  id: string;
  title: string;
  artists: string;
  album: string;
  image_url: string | null;
  spotify_url: string;
};

/**
 * Walk-on song input with Spotify suggestions, shared by registration and self-service. Typing
 * new text removes a previously picked track (the caller's `change` clears the link), so the
 * stored link never belongs to a different song than the text.
 */
export function SpotifySongField({
  query,
  url,
  change,
  pick,
}: {
  query: string;
  url: string;
  change: (query: string) => void;
  pick: (query: string, url: string) => void;
}) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "unavailable">("idle");

  useEffect(() => {
    const search = query.trim();
    if (search.length < 2 || url) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setState("loading");
      try {
        const response = await fetch(`${API_URL}/api/spotify/search?q=${encodeURIComponent(search)}`, {
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        setTracks(result.tracks ?? []);
        setState("idle");
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setTracks([]);
        setState("unavailable");
      }
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, url]);

  return (
    <>
      <label>
        Artiest en titel
        <input required value={query} onChange={(event) => change(event.target.value)} placeholder="Artiest – titel" />
      </label>
      <small className="hint">Tijdens het typen zoeken we naar de bijpassende Spotify-track.</small>
      {state === "loading" && <small className="hint">Spotify doorzoeken…</small>}
      {state === "unavailable" && (
        <small className="hint">Spotify zoeken is nu niet beschikbaar. Je vrije tekst blijft geldig.</small>
      )}
      {url && <div className="spotify-selection">✓ Spotify-track gekozen. Pas de tekst aan om opnieuw te zoeken.</div>}
      {!url && query.trim().length >= 2 && tracks.length > 0 && (
        <div className="spotify-results" role="listbox" aria-label="Spotify zoekresultaten">
          {tracks.map((track) => (
            <button
              type="button"
              key={track.id}
              onClick={() => {
                pick(`${track.artists} – ${track.title}`, track.spotify_url);
                setTracks([]);
              }}
            >
              {track.image_url ? (
                // Spotify artwork comes from a dynamic CDN URL returned by its API.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={track.image_url} alt="" />
              ) : (
                <span className="spotify-placeholder">♫</span>
              )}
              <span>
                <strong>{track.title}</strong>
                <small>
                  {track.artists} · {track.album}
                </small>
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
