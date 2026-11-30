"use client";

import { useEffect, useState } from "react";
import { API_URL } from "../shared/config";
import type { LivePresentationData, PresentationSlide, StaffUser } from "../shared/types";

/** Same limit as the API (backend/php.ini allows a little more, so the API can answer 413). */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export function usePresentation(tournamentId: number, user: StaffUser) {
  const [slides, setSlides] = useState<PresentationSlide[]>([]);
  const [live, setLive] = useState<LivePresentationData | null>(null);
  const [editing, setEditing] = useState<PresentationSlide | "new" | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`${API_URL}/api/admin/tournaments/${tournamentId}/slides`, { credentials: "include" }).then(
        async (response) => {
          const result = await response.json();
          if (!response.ok) throw new Error(result.error);
          return result.slides;
        },
      ),
      fetch(`${API_URL}/api/public/live`).then(async (response) => (response.ok ? await response.json() : null)),
    ])
      .then(([slideRows, liveData]) => {
        if (active) {
          setSlides(slideRows);
          setLive(liveData);
        }
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Presentatie kon niet worden geladen.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tournamentId]);

  async function jsonRequest(path: string, options: RequestInit) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${API_URL}${path}`, {
        credentials: "include",
        ...options,
        headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrf_token, ...(options.headers ?? {}) },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Slide kon niet worden opgeslagen.");
      setSlides(result.slides);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Slide kon niet worden opgeslagen.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(payload: Record<string, unknown>) {
    const current = editing !== "new" ? editing : null;
    const success = await jsonRequest(
      current ? `/api/admin/slides/${current.id}` : `/api/admin/tournaments/${tournamentId}/slides`,
      { method: current ? "PATCH" : "POST", body: JSON.stringify(payload) },
    );
    if (success) setEditing(null);
  }

  async function upload(file: File, title: string, duration: number) {
    setError("");
    if (file.size > MAX_IMAGE_BYTES) {
      setError(`Deze afbeelding is ${(file.size / 1024 / 1024).toFixed(1)} MB. Het maximum is 10 MB.`);
      return;
    }
    setBusy(true);
    const form = new FormData();
    form.append("image", file);
    form.append("title", title);
    form.append("duration_seconds", String(duration));
    try {
      const response = await fetch(`${API_URL}/api/admin/tournaments/${tournamentId}/slides/upload`, {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": user.csrf_token },
        body: form,
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 413) throw new Error(result.error ?? "De afbeelding is te groot: het maximum is 10 MB.");
      if (!response.ok) throw new Error(result.error ?? "Afbeelding kon niet worden geüpload.");
      setSlides(result.slides);
      setEditing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Afbeelding kon niet worden geüpload.");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(slide: PresentationSlide) {
    await jsonRequest(`/api/admin/slides/${slide.id}`, {
      method: "PATCH",
      // Partial update: only the active state changes.
      body: JSON.stringify({ is_active: !slide.is_active }),
    });
  }

  async function remove(slide: PresentationSlide) {
    if (!window.confirm(`Slide “${slide.title ?? "zonder titel"}” verwijderen?`)) return;
    await jsonRequest(`/api/admin/slides/${slide.id}`, { method: "DELETE" });
  }

  async function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= slides.length) return;
    const next = [...slides];
    [next[index], next[target]] = [next[target], next[index]];
    setSlides(next);
    await jsonRequest(`/api/admin/tournaments/${tournamentId}/slides/reorder`, {
      method: "POST",
      body: JSON.stringify({ slide_ids: next.map((slide) => slide.id) }),
    });
  }

  return { slides, live, editing, setEditing, loading, busy, error, save, upload, toggle, remove, move };
}
