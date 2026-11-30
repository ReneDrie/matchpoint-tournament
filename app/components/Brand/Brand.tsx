/* The supplied SVG stays unoptimized so it can also work in the static TransIP build. */
/* eslint-disable @next/next/no-img-element */
import { routeHref } from "../shared/routing";

export function Brand() {
  return (
    <div className="brand">
      <img src={routeHref("/mpt-logo.svg")} alt="Matchpoint Tournament" />
    </div>
  );
}
