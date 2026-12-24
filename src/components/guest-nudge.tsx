"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { authClient, guest, GUEST_EVENT, local } from "@/lib/client";

/** Shown to guests once they have reacted to something: quiet, dismissible, never a wall. */
export function GuestNudge({ className = "" }: { className?: string }) {
  const { data: session, isPending } = authClient.useSession();
  const pathname = usePathname();
  const [count, setCount] = useState(0);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    const sync = () => setCount(guest.actions());
    sync();
    setDismissed(local.get("nudge-dismissed", false));
    window.addEventListener(GUEST_EVENT, sync);
    return () => window.removeEventListener(GUEST_EVENT, sync);
  }, []);

  if (isPending || session?.user || dismissed || count < 1) return null;
  return (
    <div className={`fade-in flex items-center gap-3 border-y border-rule py-1.5 text-[0.875rem] ${className}`} role="status" data-testid="guest-nudge">
      <p className="flex-1 text-ink-2">
        Your picks are adapting on this device.{" "}
        <Link href={`/signup?next=${encodeURIComponent(pathname)}`} className="font-medium text-ink underline decoration-rule-strong underline-offset-4">
          Sign up
        </Link>{" "}
        to keep them, along with your lines and notes.
      </p>
      <button
        aria-label="Dismiss"
        className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted hover:text-ink"
        onClick={() => {
          local.set("nudge-dismissed", true);
          setDismissed(true);
        }}
      >
        ×
      </button>
    </div>
  );
}
