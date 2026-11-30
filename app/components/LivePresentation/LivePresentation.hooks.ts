"use client";

import { useEffect, useRef, useState } from "react";
import { API_URL } from "../shared/config";
import type { LivePresentationData, PresentationSlide } from "../shared/types";
import { useDisplayServiceWorker } from "../shared/useDisplayServiceWorker";
import { usePolledResource } from "../shared/usePolledResource";
import { createSlideshow, type Slideshow } from "./slideshow";

const fallbackSlide: PresentationSlide = {
  id: 0,
  type: "upcoming_matches",
  title: "Komende wedstrijden",
  content_json: null,
  image_path: null,
  image_url: null,
  sponsor_id: null,
  sponsor_name: null,
  sponsor_logo_path: null,
  duration_seconds: 10,
  sort_order: 0,
  is_active: true,
};

export function useLivePresentation() {
  useDisplayServiceWorker();
  const feed = usePolledResource<LivePresentationData>(`${API_URL}/api/public/live`, {
    cacheKey: "live",
    errorMessage: "De presentatie kon niet worden geladen.",
  });
  const [index, setIndex] = useState(0);
  const slides = feed.data?.slides.length ? feed.data.slides : [fallbackSlide];
  const durations = useRef<number[]>([]);
  const show = useRef<Slideshow | null>(null);

  useEffect(() => {
    durations.current = slides.map((slide) => slide.duration_seconds);
    show.current?.refresh();
  });

  useEffect(() => {
    const instance = createSlideshow({ durations: () => durations.current, onChange: setIndex });
    show.current = instance;
    instance.start();
    function key(event: KeyboardEvent) {
      if (event.key === "ArrowRight" || event.key === " ") instance.next();
      if (event.key === "ArrowLeft") instance.previous();
    }
    window.addEventListener("keydown", key);
    return () => {
      instance.stop();
      show.current = null;
      window.removeEventListener("keydown", key);
    };
  }, []);

  return {
    data: feed.data,
    current: slides[index % slides.length],
    index: index % slides.length,
    count: slides.length,
    status: feed.status,
    fromCache: feed.fromCache,
    receivedAt: feed.receivedAt,
    loading: feed.status === "loading" && !feed.data,
    next: () => show.current?.next(),
  };
}
