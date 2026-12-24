import type { Metadata } from "next";
import { Suspense } from "react";
import { BriefView } from "@/components/books";

export const metadata: Metadata = { title: "Book brief", robots: { index: false } };

async function Brief({ params }: { params: Promise<{ id: string }> }) {
  return <BriefView id={Number((await params).id) || 0} />;
}

export default function Page(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<div className="min-h-dvh" />}>
      <Brief {...props} />
    </Suspense>
  );
}
