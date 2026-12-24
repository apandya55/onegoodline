import type { Metadata } from "next";
import { Suspense } from "react";
import { Books } from "@/components/books";

export const metadata: Metadata = { title: "Books", robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={<div className="min-h-dvh" />}>
      <Books />
    </Suspense>
  );
}
