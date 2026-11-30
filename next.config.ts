import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

// Production is a static export uploaded to Apache (TransIP) below NEXT_PUBLIC_BASE_PATH.
// See docs/DEPLOYMENT_TRANSIP.md.
export default function config(phase: string): NextConfig {
  const apiUrl = (process.env.NEXT_PUBLIC_API_URL ?? "").trim();
  if (phase === PHASE_PRODUCTION_BUILD && !/^https?:\/\/.+/.test(apiUrl)) {
    throw new Error(
      "NEXT_PUBLIC_API_URL ontbreekt of is ongeldig. Zet de URL waar /api achter komt (bijv. https://voorbeeld.nl/tournament) voordat je `npm run build` draait; een statische build kan dit later niet meer wijzigen.",
    );
  }
  return {
    output: "export",
    // Every route becomes <route>/index.html, which Apache serves without rewrite rules.
    trailingSlash: true,
    basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
    images: { unoptimized: true },
  };
}
