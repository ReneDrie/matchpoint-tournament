"use client";

import { useEffect } from "react";
import { routeHref } from "./routing";

/**
 * Registers the service worker that keeps /presentatie and /toernooi loadable without network
 * (public/display-sw.js). Only in production builds: in development it would cache dev chunks.
 */
export function useDisplayServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const scope = routeHref("/").replace(/\/?$/, "/");
    navigator.serviceWorker.register(`${scope}display-sw.js`, { scope }).catch(() => {
      // Without a service worker the screens still work online and keep their last feed.
    });
  }, []);
}
