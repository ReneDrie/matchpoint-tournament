"use client";

import { FeedStatus } from "./FeedStatus";
import type { ConnectionStatus } from "./usePolledResource";

/** Connection state, last update and "Opnieuw synchroniseren" for the staff event-day views. */
export function StaffFeedBar({
  status,
  fromCache,
  receivedAt,
  writable,
  readOnlyText,
  resync,
}: {
  status: ConnectionStatus;
  fromCache: boolean;
  receivedAt: number | null;
  writable: boolean;
  readOnlyText: string;
  resync: () => void;
}) {
  return (
    <div className="staff-feed-bar">
      <div>
        <FeedStatus status={status} fromCache={fromCache} receivedAt={receivedAt} />
        <button type="button" className="secondary" onClick={resync}>
          ↻ Opnieuw synchroniseren
        </button>
      </div>
      {!writable && (status !== "loading" || fromCache) && (
        <p className="staff-read-only" role="status">
          {readOnlyText}
        </p>
      )}
    </div>
  );
}
