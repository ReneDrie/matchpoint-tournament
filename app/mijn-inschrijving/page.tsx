"use client";

import { Suspense } from "react";
import { PlayerSelfService } from "../components/PlayerSelfService/PlayerSelfService";
import { useQueryToken } from "../components/shared/useQueryToken";

function Content() {
  return <PlayerSelfService token={useQueryToken()} />;
}

export default function MijnInschrijvingPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
