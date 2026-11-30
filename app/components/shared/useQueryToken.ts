"use client";

import { useSearchParams } from "next/navigation";

/**
 * Reads `?token=` in the browser. The site is a static export, so there is no server to read it.
 * Components using this hook must be rendered inside a <Suspense> boundary.
 */
export function useQueryToken(name = "token") {
  return useSearchParams().get(name) ?? "";
}
