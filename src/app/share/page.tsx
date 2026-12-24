import type { Metadata } from "next";
import { Suspense } from "react";
import { ShareTarget } from "@/components/share-target";

export const metadata: Metadata = { title: "Add to One Good Line", robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={<div className="min-h-dvh" />}>
      <ShareTarget />
    </Suspense>
  );
}
