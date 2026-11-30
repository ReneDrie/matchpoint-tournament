"use client";

import type { ConnectionStatus } from "./usePolledResource";

function clock(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** Connection state and the time of the last successful update, for the public screens. */
export function FeedStatus({
  status,
  fromCache,
  receivedAt,
  className = "",
}: {
  status: ConnectionStatus;
  fromCache: boolean;
  receivedAt: number | null;
  className?: string;
}) {
  const stale = status === "offline" || fromCache;
  const label =
    status === "live" && !fromCache
      ? `Live · bijgewerkt ${receivedAt ? clock(receivedAt) : ""}`
      : fromCache && status === "loading"
        ? `Opgeslagen gegevens van ${receivedAt ? clock(receivedAt) : "eerder"} · verbinden…`
        : status === "offline"
          ? `Geen verbinding · ${receivedAt ? `laatst bijgewerkt ${clock(receivedAt)}` : "nog geen gegevens"}`
          : "Verbinden…";
  return (
    <p className={`feed-status ${stale ? "stale" : "live"} ${className}`} role="status" aria-live="polite">
      <span aria-hidden="true" />
      {label}
    </p>
  );
}
