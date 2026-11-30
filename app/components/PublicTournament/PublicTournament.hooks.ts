"use client";

import { useMemo, useState } from "react";
import { API_URL } from "../shared/config";
import type { PublicTournamentData, PublicTournamentTab } from "../shared/types";
import { useDisplayServiceWorker } from "../shared/useDisplayServiceWorker";
import { usePolledResource } from "../shared/usePolledResource";

export function usePublicTournament() {
  useDisplayServiceWorker();
  const feed = usePolledResource<PublicTournamentData>(`${API_URL}/api/public/tournament-page`, {
    cacheKey: "tournament-page",
    errorMessage: "De toernooigegevens konden niet worden geladen.",
  });
  const data = feed.data;
  const [tab, setTab] = useState<PublicTournamentTab>("schedule");

  const schedule = useMemo(() => {
    if (!data) return [];
    const matches = data.matches
      .filter((match) => match.scheduled_at)
      .map((match) => ({ kind: "match" as const, starts_at: match.scheduled_at as string, match }));
    const items = data.schedule_items.map((item) => ({ kind: "item" as const, starts_at: item.starts_at, item }));
    return [...matches, ...items].sort((left, right) => left.starts_at.localeCompare(right.starts_at));
  }, [data]);

  const results = useMemo(
    () =>
      data?.matches
        .filter((match) => match.status === "complete")
        .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? "")) ?? [],
    [data],
  );

  return {
    data,
    tab,
    setTab,
    schedule,
    results,
    loading: feed.status === "loading" && !data,
    offline: feed.status === "offline",
    status: feed.status,
    fromCache: feed.fromCache,
    receivedAt: feed.receivedAt,
  };
}
