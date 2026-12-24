"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { coverStyle, inksOf } from "@/lib/cover";
import type { LookbackAnswer, LookbackItem } from "@/lib/lookback";

const ago = (days: number) => (days === 1 ? "yesterday" : days < 14 ? `${days} days ago` : days < 60 ? `${Math.round(days / 7)} weeks ago` : `${Math.round(days / 30)} months ago`);
const inDays = (days: number) => (days === 1 ? "tomorrow" : days < 14 ? `in ${days} days` : days < 60 ? `in ${Math.round(days / 7)} weeks` : "in a few months");

/** A line you kept comes back with its key words missing. Say them, look, and be honest about it. */
export function Recall({ signedIn, className = "" }: { signedIn: boolean; className?: string }) {
  const [item, setItem] = useState<LookbackItem | null>(null);
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState(false);
  const [said, setSaid] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  const load = useCallback(() => api<{ item: LookbackItem | null }>("/api/lookback").then((r) => setItem(r.item)).catch(() => undefined), []);
  useEffect(() => {
    if (signedIn) void load();
    else setItem(null);
  }, [signedIn, load]);

  // Next keeps the page you leave, hidden. A dialog left open on it would block every tap on the next one.
  useEffect(() => () => dialog.current?.close(), []);

  if (!item) return null;

  const answer = async (a: LookbackAnswer) => {
    setFailed(false);
    try {
      const r = await api<{ item: LookbackItem | null }>("/api/lookback", { body: { kind: item.kind, id: item.id, answer: a } });
      setSaid(a === "had" ? `Good. It comes back ${inDays(item.nextInDays)}.` : a === "lost" ? "It comes back tomorrow." : "It won’t come back. It stays in your notes.");
      setShown(false);
      if (!r.item) dialog.current?.close();
      setItem(r.item);
    } catch {
      setFailed(true);
    }
  };

  const inks = inksOf(item.essay?.domain ?? "philosophy");
  return (
    <>
      <button
        type="button"
        data-testid="lookback"
        aria-haspopup="dialog"
        onClick={() => {
          setShown(false);
          setSaid("");
          dialog.current?.showModal();
        }}
        className={`flex w-full items-center gap-4 rounded-2xl bg-raised p-4 text-left shadow-[var(--lift)] transition-[scale] duration-150 active:scale-[0.98] ${className}`}
      >
        <span aria-hidden className="h-12 w-1.5 shrink-0 rounded-full" style={{ background: inks.dot }} />
        <span className="min-w-0 flex-1">
          <span className="block text-[0.875rem] text-muted">You kept this {ago(item.daysAgo)}. Can you finish it?</span>
          <span className="serif mt-0.5 block truncate text-[1.0625rem]">{item.cloze ? `${item.cloze.before}${"\u2007".repeat(3)}…` : `Something from ${item.essay?.title ?? "your notes"}`}</span>
        </span>
      </button>

      <dialog ref={dialog} className="stage" style={coverStyle(item.essay?.domain ?? "philosophy")} aria-labelledby="recall-title" data-testid="recall">
        <div className="mx-auto flex min-h-full max-w-xl flex-col px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
          <div className="flex min-h-11 items-center justify-between text-[0.9375rem]">
            <h2 id="recall-title">You kept this {ago(item.daysAgo)}</h2>
            <button type="button" className="-mr-3 min-h-11 px-3" onClick={() => dialog.current?.close()} data-testid="recall-close">
              Close
            </button>
          </div>
          <p className="min-h-6 text-[0.875rem] text-white/80" role="status">
            {said}
          </p>
          <div className="my-auto py-8">
            {item.cloze ? (
              <p className="serif text-[1.6rem] leading-[1.4] sm:text-[1.9rem]" data-testid="recall-line">
                {item.cloze.before}
                {shown ? (
                  <span className="fade-in rounded-[4px] px-1" style={{ background: inks.line, color: inks.ground }} data-testid="recall-answer">
                    {item.cloze.hidden}
                  </span>
                ) : (
                  <span className="inline-block min-w-[5ch] border-b-2 border-white/70 text-transparent" style={{ width: `${Math.min(16, item.cloze.hidden.length)}ch` }}>
                    <span className="sr-only">blank</span>
                    {"\u00a0"}
                  </span>
                )}
                {item.cloze.after}
              </p>
            ) : (
              <p className="serif text-[1.6rem] leading-[1.4]" data-testid="recall-line">
                {shown ? item.text : `What did you keep from ${item.essay?.title ?? "that day"}?`}
              </p>
            )}
            {shown && item.note && <p className="mt-4 text-white/85">{item.note}</p>}
            {item.essay && (
              <p className="mt-6 text-[0.9375rem] text-white/85">
                {item.essay.author ? `${item.essay.author}, ` : ""}
                <Link href={`/essays/${item.essay.id}`} className="underline decoration-white/40 underline-offset-4">
                  {item.essay.title}
                </Link>
              </p>
            )}
          </div>
          {failed && (
            <p className="mb-3 text-[0.9375rem]" role="alert">
              That didn’t save. Check your connection and try again.
            </p>
          )}
          {shown ? (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn btn-lg btn-ghost" onClick={() => answer("lost")} data-testid="recall-lost">
                Lost it
              </button>
              <button type="button" className="btn btn-lg btn-cover" onClick={() => answer("had")} data-testid="recall-had">
                Had it
              </button>
              <button type="button" className="col-span-2 min-h-11 text-[0.875rem] text-white/80" onClick={() => answer("drop")} data-testid="recall-drop">
                Stop bringing this one back
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-lg w-full btn-cover" onClick={() => setShown(true)} data-testid="recall-show">
              Show me
            </button>
          )}
        </div>
      </dialog>
    </>
  );
}
