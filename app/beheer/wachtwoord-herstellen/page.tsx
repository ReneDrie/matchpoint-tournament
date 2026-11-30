"use client";

import { Suspense } from "react";
import { PasswordReset } from "../../components/PasswordReset/PasswordReset";
import { useQueryToken } from "../../components/shared/useQueryToken";

function Content() {
  return <PasswordReset token={useQueryToken()} />;
}

export default function WachtwoordHerstellenPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
