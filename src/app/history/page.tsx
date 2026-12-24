import type { Metadata } from "next";
import { Suspense } from "react";
import { History } from "@/components/history";

export const metadata: Metadata = { title: "History", robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={<div className="min-h-dvh" />}>
      <History />
    </Suspense>
  );
}
