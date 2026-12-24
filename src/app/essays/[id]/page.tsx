import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Reader } from "@/components/reader";
import { APP_NAME, siteUrl } from "@/lib/brand";
import { loadEssay } from "@/lib/essay-page";
import { getPublicNote } from "@/lib/shelf";
import { getViewer } from "@/lib/viewer";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ note?: string; w?: string }>;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  await connection();
  const { id } = await params;
  const { note } = await searchParams;
  const essay = await loadEssay(Number(id));
  if (!essay) return { title: "Essay not found" };
  const shared = note ? await getPublicNote(Number(note), essay.id) : null;
  const by = essay.author ?? essay.sourceName;
  const description = shared ? `“${shared.body.slice(0, 180)}” (${shared.authorName} on ${by}’s essay)` : essay.excerpt;
  const base = siteUrl();
  const image = { url: new URL(`/og/${essay.id}${shared ? `?note=${shared.id}` : ""}`, base).toString(), width: 1200, height: 630, alt: essay.title };
  const canonical = new URL(`/essays/${essay.id}${shared ? `?note=${shared.id}` : ""}`, base).toString();
  return {
    title: essay.title,
    description,
    alternates: { canonical: essay.url },
    robots: { index: false, follow: true },
    openGraph: { type: "article", url: canonical, title: essay.title, description, siteName: APP_NAME, authors: [by], images: [image] },
    twitter: { card: "summary_large_image", title: essay.title, description, images: [image.url] },
  };
}

async function EssayLoader({ params, searchParams }: Props) {
  await connection();
  const { id } = await params;
  const { note, w } = await searchParams;
  const essay = await loadEssay(Number(id), (await getViewer())?.id);
  if (!essay) notFound();
  const shared = note ? await getPublicNote(Number(note), essay.id) : null;
  const win = w === "5" || w === "10" || w === "20" || w === "any" ? w : null;
  return <Reader essay={essay} sharedNote={shared} windowHint={win} />;
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<div className="mx-auto min-h-dvh max-w-[65ch] px-5 pt-24" aria-busy="true" />}>
      <EssayLoader {...props} />
    </Suspense>
  );
}
