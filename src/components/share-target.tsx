"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { useChrome } from "@/components/app-chrome";
import { extractUrl, useIngest } from "@/components/add-url";
import { authClient } from "@/lib/client";

/** PWA share target: "Share → One Good Line" from any app lands here and opens the essay in the reader. */
export function ShareTarget() {
  const { canAdd, me, known } = useChrome();
  const params = useSearchParams();
  const { data: session, isPending } = authClient.useSession();
  const { busy, message, submit } = useIngest();
  const started = useRef(false);
  const url = extractUrl([params.get("url"), params.get("text"), params.get("title")].filter(Boolean).join(" "));

  useEffect(() => {
    if (!canAdd || isPending || !session?.user || !url || started.current) return;
    started.current = true;
    void submit(url);
  }, [canAdd, isPending, session?.user, url, submit]);

  const here = `/share?url=${encodeURIComponent(url ?? "")}`;
  return (
    <div className="mx-auto max-w-md px-5 pt-16">
      <h1 className="display text-[2.2rem]">Add to One Good Line</h1>
      {!known || isPending ? (
        <p className="mt-3 text-ink-2" role="status">One moment</p>
      ) : !canAdd ? (
        <>
          <p className="mt-3 text-ink-2">Only the person who runs this site can add essays to it.</p>
          <Link href="/library" className="btn btn-primary mt-5">Browse the library</Link>
          {!me && (
            <p className="mt-6 text-[0.9375rem] text-ink-2">
              If that’s you, <Link href={`/signin?next=${encodeURIComponent(here)}`} className="link">sign in</Link>
            </p>
          )}
        </>
      ) : !url ? (
        <>
          <p className="mt-3 text-ink-2">There was no link in what you shared.</p>
          <Link href="/library" className="btn btn-quiet mt-5">Browse the library</Link>
        </>
      ) : !session?.user ? (
        <>
          <p className="mt-3 break-all text-ink-2">{url}</p>
          <p className="mt-3 text-ink-2">Sign in to add essays to the library.</p>
          <div className="mt-5 flex gap-2">
            <Link href={`/signin?next=${encodeURIComponent(here)}`} className="btn btn-primary">Sign in</Link>
            <Link href={`/signup?next=${encodeURIComponent(here)}`} className="btn btn-quiet">Create an account</Link>
          </div>
        </>
      ) : (
        <>
          <p className="mt-3 break-all text-ink-2">{url}</p>
          <p className={`mt-4 ${message && !message.ok ? "text-accent" : "text-ink-2"}`} role="status">
            {message ? message.text : busy ? "Reading the page" : "Starting"}
          </p>
          {message && <Link href="/" className="btn btn-quiet mt-5">Back to today</Link>}
        </>
      )}
    </div>
  );
}
