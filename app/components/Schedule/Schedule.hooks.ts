"use client";

import { useMemo, useState } from "react";
import { API_URL } from "../shared/config";
import { sessionConfirmed, staffFeedKey } from "../shared/staffCache";
import { useDisplayServiceWorker } from "../shared/useDisplayServiceWorker";
import { usePolledResource } from "../shared/usePolledResource";
import type { ScheduleData, ScheduleItem, StaffUser, TournamentMatch } from "../shared/types";

export type ScheduleRef = { kind: "match" | "item"; id: number };

export function toInputDate(value: string) {
  return value.replace(" ", "T").slice(0, 16);
}

export function useSchedule(tournamentId: number, user: StaffUser) {
  // Keeps this page loadable without network (public/display-sw.js).
  useDisplayServiceWorker();
  // Refreshed like the matches view and kept on this device for read-only use offline.
  const feed = usePolledResource<ScheduleData>(`${API_URL}/api/admin/tournaments/${tournamentId}/schedule`, {
    credentials: "include",
    cacheKey: staffFeedKey(user.id, tournamentId, "schedule"),
    errorMessage: "De planning kon niet worden geladen.",
  });
  const data = feed.data;
  const loading = feed.status === "loading" && data === null;
  const writable = feed.status === "live" && !feed.fromCache && sessionConfirmed(user);
  const [busy, setBusy] = useState(false);
  const [saveError, setError] = useState("");
  const error = saveError || (data === null ? feed.error : "");
  const [planOpen, setPlanOpen] = useState(false);
  const [item, setItem] = useState<ScheduleItem | "new" | null>(null);
  const [match, setMatch] = useState<TournamentMatch | null>(null);
  const [dragging, setDragging] = useState<ScheduleRef | null>(null);

  async function request(path: string, options?: RequestInit) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${API_URL}${path}`, {
        credentials: "include",
        ...options,
        headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrf_token, ...(options?.headers ?? {}) },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "De planning kon niet worden opgeslagen.");
      feed.replace(result);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "De planning kon niet worden opgeslagen.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const scheduledMatches = useMemo(
    () => data?.matches.filter((entry) => entry.scheduled_at && entry.court_id) ?? [],
    [data],
  );
  // Byes and finished matches need no slot.
  const unscheduled = useMemo(
    () =>
      data?.matches.filter(
        (entry) =>
          !entry.scheduled_at && entry.status !== "complete" && !entry.player_one_is_bye && !entry.player_two_is_bye,
      ) ?? [],
    [data],
  );
  const globalItems = useMemo(() => data?.items.filter((entry) => entry.is_tournament_wide) ?? [], [data]);

  async function plan(payload: Record<string, unknown>) {
    const success = await request(`/api/admin/tournaments/${tournamentId}/schedule/plan`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (success) setPlanOpen(false);
  }

  async function saveItem(payload: Record<string, unknown>) {
    const editing = item !== "new" && item;
    const success = await request(
      editing ? `/api/admin/schedule/items/${editing.id}` : `/api/admin/tournaments/${tournamentId}/schedule/items`,
      { method: editing ? "PATCH" : "POST", body: JSON.stringify(payload) },
    );
    if (success) setItem(null);
  }

  async function deleteItem(itemId: number) {
    if (!window.confirm("Dit programmaonderdeel verwijderen?")) return;
    const success = await request(`/api/admin/schedule/items/${itemId}`, { method: "DELETE" });
    if (success) setItem(null);
  }

  async function saveMatch(payload: Record<string, unknown>) {
    if (!match) return;
    const success = await request(`/api/admin/matches/${match.id}/schedule`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    if (success) setMatch(null);
  }

  /** Swaps the court and time of two planned entries (drag and drop, or the move buttons). */
  async function swap(first: ScheduleRef, second: ScheduleRef) {
    await request(`/api/admin/tournaments/${tournamentId}/schedule/swap`, {
      method: "POST",
      body: JSON.stringify({ first, second }),
    });
  }

  async function drop(target: ScheduleRef) {
    if (!dragging || (dragging.kind === target.kind && dragging.id === target.id)) return setDragging(null);
    await request(`/api/admin/tournaments/${tournamentId}/schedule/swap`, {
      method: "POST",
      body: JSON.stringify({ first: dragging, second: target }),
    });
    setDragging(null);
  }

  return {
    data,
    loading,
    status: feed.status,
    fromCache: feed.fromCache,
    receivedAt: feed.receivedAt,
    writable,
    resync: feed.refresh,
    busy,
    error,
    planOpen,
    setPlanOpen,
    item,
    setItem,
    match,
    setMatch,
    scheduledMatches,
    unscheduled,
    globalItems,
    dragging,
    setDragging,
    plan,
    saveItem,
    deleteItem,
    saveMatch,
    drop,
    swap,
  };
}
