"use client";

import { SlideCanvas } from "../Presentation/SlideCanvas";
import { FeedStatus } from "../shared/FeedStatus";
import { useLivePresentation } from "./LivePresentation.hooks";

export function LivePresentation() {
  const presentation = useLivePresentation();
  if (presentation.loading)
    return (
      <main className="live-presentation loading">
        <div>
          <strong>Matchpoint Tournament</strong>
          <span>Live presentatie laden…</span>
        </div>
      </main>
    );
  return (
    <main className="live-presentation" onClick={presentation.next}>
      <SlideCanvas slide={presentation.current} live={presentation.data} />
      <FeedStatus
        className="live-feed-status"
        status={presentation.status}
        fromCache={presentation.fromCache}
        receivedAt={presentation.receivedAt}
      />
      <div className="live-controls">
        <button
          className="fullscreen-trigger"
          onClick={(event) => {
            event.stopPropagation();
            void document.documentElement.requestFullscreen?.();
          }}
        >
          ⛶ Volledig scherm
        </button>
      </div>
    </main>
  );
}
