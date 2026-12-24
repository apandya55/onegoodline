import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Cover } from "@/components/cover-art";
import { LineMark } from "@/components/line-mark";
import { APP_NAME, siteUrl } from "@/lib/brand";
import { byline } from "@/lib/slate-client";
import { getShelf } from "@/lib/shelf";
import { getViewer } from "@/lib/viewer";

interface Props {
  params: Promise<{ handle: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection();
  const shelf = await getShelf((await params).handle);
  if (!shelf) return { title: "Shelf", robots: { index: false } };
  const description = shelf.bio ?? `${shelf.entries.length} essays that sparked something for ${shelf.name}.`;
  const url = new URL(`/u/${shelf.handle}`, siteUrl()).toString();
  return { title: `${shelf.name}’s shelf`, description, alternates: { canonical: url }, openGraph: { title: `${shelf.name}’s reading shelf`, description, url, siteName: APP_NAME, type: "profile" } };
}

async function ShelfView({ params }: Props) {
  const viewer = await getViewer();
  const { handle } = await params;
  const shelf = await getShelf(handle, viewer?.id);
  if (!shelf) notFound();
  const mine = viewer?.handle === shelf.handle;
  const since = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(shelf.joinedAt);
  return (
    <div className="mx-auto max-w-3xl px-5 pt-8 sm:pt-12" data-testid="shelf">
      {mine && (
        <p className="mb-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-y border-rule py-3 text-[0.9375rem] text-ink-2" data-testid="shelf-owner">
          <span>{shelf.published ? "This is your public shelf. Anyone with the link can see it." : "Only you can see this. Publish your shelf to share it."}</span>
          <Link href="/account" className="link">
            {shelf.published ? "Edit" : "Publish it"}
          </Link>
        </p>
      )}
      <h1 className="display [overflow-wrap:anywhere] text-[2.8rem] sm:text-[4rem]">{shelf.name}</h1>
      <p className="mt-3 text-muted [overflow-wrap:anywhere]">
        @{shelf.handle}, reading since {since}
      </p>
      {shelf.bio && <p className="serif mt-4 max-w-prose text-[1.12rem] leading-relaxed [overflow-wrap:anywhere]">{shelf.bio}</p>}
      {shelf.topDomains.length > 0 && (
        <p className="mt-3 text-ink-2" data-testid="shelf-domains">
          Reads most in {new Intl.ListFormat("en").format(shelf.topDomains.map((d) => d.label.toLowerCase()))}
        </p>
      )}

      <h2 className="mt-12 border-b border-ink pb-2 text-[0.9375rem] font-medium">Essays that sparked something</h2>
      {shelf.entries.length === 0 ? (
        <p className="mt-5 max-w-prose text-ink-2">
          {mine ? "Nothing here yet. When an essay sparks an idea, rate it “Sparked an idea” at the end and add it to your shelf." : "Nothing on this shelf yet."}
        </p>
      ) : (
        <ul className="divide-y divide-rule">
          {shelf.entries.map((e) => (
            <li key={e.essayId} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-6 py-7 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-x-8" data-testid="shelf-entry">
              <span aria-hidden>
                <Cover essay={e} />
              </span>
              <div className="min-w-0">
                <Link href={`/essays/${e.essayId}${e.takeaways[0] ? `?note=${e.takeaways[0].id}` : ""}`} className="display text-[1.7rem] hover:text-accent">
                  {e.title}
                </Link>
                <p className="mt-1.5 text-[0.875rem] text-muted">
                  {byline(e)}, <span className="tnum">{e.readMinutes} min</span>
                </p>
                {e.takeaways.map((t) => (
                  <p key={t.id} className="serif mt-3 flex items-start gap-2.5 text-[1.05rem] leading-relaxed">
                    <LineMark className="mt-[0.45rem] h-3 w-auto shrink-0 text-accent" />
                    {t.body}
                  </p>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}

      {shelf.looseNotes.length > 0 && (
        <>
          <h2 className="mt-12 border-b border-ink pb-2 text-[0.9375rem] font-medium">Notes</h2>
          <ul className="divide-y divide-rule">
            {shelf.looseNotes.map((n) => (
              <li key={n.id} className="py-5">
                <p className="serif text-[1.05rem] leading-relaxed">{n.body}</p>
                {n.essayId && n.essayTitle && (
                  <Link href={`/essays/${n.essayId}?note=${n.id}`} className="link mt-1 inline-block text-[0.875rem] text-muted">
                    {n.essayTitle}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {!viewer && (
        <p className="mt-16 border-t border-rule pt-6 text-[0.9375rem] text-ink-2">
          <Link href="/" className="link">
            {APP_NAME}
          </Link>{" "}
          picks essays for the time you have and remembers what you kept from them
        </p>
      )}
    </div>
  );
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<div className="min-h-dvh" />}>
      <ShelfView {...props} />
    </Suspense>
  );
}
