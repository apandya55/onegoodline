"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useChrome } from "@/components/app-chrome";

/** The page for an address with nothing behind it. */
export function Missing() {
  const { setMissing } = useChrome();
  useEffect(() => {
    setMissing(true);
    return () => setMissing(false);
  }, [setMissing]);
  return (
    <div className="mx-auto max-w-md px-5 pt-12 sm:pt-20">
      <h1 className="display text-[2.4rem]">Nothing here</h1>
      <p className="mt-3 text-ink-2">That page or essay doesn’t exist, or it was taken out of the library.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Link href="/" className="btn btn-primary">
          Go to today’s essay
        </Link>
        <Link href="/library" className="btn btn-quiet">
          Browse the library
        </Link>
      </div>
    </div>
  );
}
