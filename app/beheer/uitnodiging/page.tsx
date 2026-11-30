"use client";

import { Suspense } from "react";
import { StaffInvitation } from "../../components/StaffInvitation/StaffInvitation";
import { useQueryToken } from "../../components/shared/useQueryToken";

function Content() {
  return <StaffInvitation token={useQueryToken()} />;
}

export default function UitnodigingPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
