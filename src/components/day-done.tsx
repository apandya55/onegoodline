"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { CoverArt, WeekLine } from "@/components/cover-art";
import { ShareButton } from "@/components/share-button";
import { coverStyle } from "@/lib/cover";
import type { Today, Touch } from "@/lib/day";

export interface Closed {
  today: Today;
  touch: Touch | null;
  /** Kept on this device by a visitor without an account. */
  guest?: boolean;
}

/** Shown once a day, when the first line is kept: the run, the line joining the week, and what it runs into. */
export function DayDone({ closed, onClose }: { closed: Closed | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (closed && !d?.open) d?.showModal();
    // Next keeps the page you leave, hidden. A dialog left open on it would block every tap on the next one.
    return () => d?.close();
  }, [closed]);
  if (!closed) return null;
  const { today, touch, guest } = closed;
  const seed = today.week.at(-1)?.essay ?? null;
  const { run, line } = today;
  const domain = line?.essay?.domain ?? "philosophy";
  const best = run.current > 1 && run.current === run.longest;
  return (
    <dialog ref={dialog} className="stage" style={coverStyle(domain)} aria-labelledby="done-title" onClose={() => !dialog.current?.open && onClose()} data-testid="day-done">
      <div className="mx-auto flex min-h-full max-w-xl flex-col pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(3.5rem,env(safe-area-inset-top))]">
        <div className="px-6">
          <h2 id="done-title" className="display text-[3rem] sm:text-[3.6rem]">
            {run.current === 1 ? "Today is done" : `${run.current} days in a row`}
          </h2>
          <p className="mt-3 text-white/85">
            {guest ? "That’s your first line. It’s kept on this device until you save it. There’s a new essay tomorrow." : run.current === 1 ? "That’s the first day of your line." : best ? "Your longest run so far." : `Your longest is ${run.longest}.`}
            {run.nextRestIn !== null && run.current > 1 && ` ${run.nextRestIn} more ${run.nextRestIn === 1 ? "day" : "days"} to earn a rest day.`}
          </p>
        </div>
        {today.kept === 1 && seed ? (
          // The very first line: there is no week to join yet, so its own ribbon gets the whole width.
          <div className="mx-[calc(50%-50vw)] my-7 [--h:220px]">
            <CoverArt seed={seed} className="draw" />
          </div>
        ) : (
          <div className="my-8 px-6 [--h:92px]">
            <WeekLine week={today.week} drawn />
          </div>
        )}
        <div className="flex-1 px-6">
          {line && <blockquote className="serif text-[1.35rem] leading-[1.45]">{line.text}</blockquote>}
          {seed && line?.essay && <ShareButton className="btn mt-5 btn-ghost" line={{ text: line.text, title: line.essay.title, author: line.essay.author, seed, run: run.current }} />}
          {touch && (
            <div className="mt-8 border-t border-white/25 pt-5" data-testid="day-touch">
              <p className="text-[0.9375rem] text-white/85">It runs into something you kept {touch.daysAgo < 1 ? "today" : touch.daysAgo === 1 ? "yesterday" : `${touch.daysAgo} days ago`}</p>
              <p className="serif mt-2 text-[1.0625rem] leading-relaxed">{touch.text}</p>
              {touch.essay && (
                <Link href={`/essays/${touch.essay.id}`} className="mt-2 inline-block text-[0.875rem] text-white/85 underline decoration-white/40 underline-offset-4">
                  {touch.essay.title}
                </Link>
              )}
            </div>
          )}
        </div>
        <div className="mt-8 grid gap-2 px-6 sm:grid-cols-2">
          {guest ? (
            <>
              <Link href="/signup?next=/" className="btn btn-lg btn-cover" data-testid="save-first-line">
                Save it with a free account
              </Link>
              <button type="button" className="btn btn-lg btn-ghost" onClick={() => dialog.current?.close()} data-testid="day-done-close">
                Back to the essay
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-lg btn-cover" onClick={() => dialog.current?.close()} data-testid="day-done-close">
                Back to the essay
              </button>
              <Link href="/line" className="btn btn-lg btn-ghost">
                See your line
              </Link>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
