"use client";

import { Suspense } from "react";
import { PaymentConfirmation } from "../../components/PaymentConfirmation/PaymentConfirmation";
import { useQueryToken } from "../../components/shared/useQueryToken";

function Content() {
  return <PaymentConfirmation token={useQueryToken()} />;
}

export default function BevestigingPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
