"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { EssayRef } from "@/lib/taste";

/** First visit after signing up: a few essays to choose between, so the first picks fit. */
export function Calibration({ onDone }: { onDone: () => Promise<void> }) {
  const [choices, setChoices] = useState<EssayRef[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    api<{ choices: EssayRef[] }>("/api/calibration")
      .then((r) => setChoices(r.choices))
      .catch(() => setError(true));
  }, []);
  const submit = async (skipped: boolean) => {
    setBusy(true);
    setError(false);
    try {
      await api("/api/calibration", { body: { essayIds: skipped ? [] : picked, skipped } });
      await onDone();
    } catch {
      setError(true);
      setBusy(false);
    }
  };
  return (
    <section className="mx-auto max-w-2xl px-5 pt-10 sm:pt-16" data-testid="calibration">
      <h1 className="display text-[2.4rem] sm:text-[3.2rem]">Which of these would you open first?</h1>
      <p className="mt-3 max-w-prose text-ink-2">Pick two or three from different fields. They set your first picks, and what you finish takes over from there.</p>
      <ul className="mt-8 divide-y divide-rule border-y border-rule">
        {(choices ?? Array.from({ length: 9 }, () => null)).map((c, i) => {
          const on = c ? picked.includes(c.id) : false;
          return (
            <li key={c?.id ?? i}>
              <label className="grid min-h-[68px] cursor-pointer grid-cols-[2.5rem_1fr] items-center py-3">
                <input type="checkbox" className="peer sr-only" disabled={!c} checked={on} onChange={() => c && setPicked((p) => (on ? p.filter((x) => x !== c.id) : p.length < 5 ? [...p, c.id] : p))} />
                <span aria-hidden className={`grid h-6 w-6 place-items-center rounded-md border transition-colors duration-100 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent ${on ? "border-ink bg-ink text-bg" : "border-rule-strong"}`}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className={`h-4 w-4 ${on ? "" : "opacity-0"}`}>
                    <path d="m4.500 12.500 5 5 10-11" />
                  </svg>
                </span>
                <span className={`min-w-0 ${on ? "" : "text-ink-2"}`}>
                  <span className="serif block text-[1.1rem] leading-snug">{c?.title ?? "\u00a0"}</span>
                  <span className="meta tnum mt-0.5 block">{c ? `${c.domainLabel}, ${c.readMinutes} min` : "\u00a0"}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="mt-4 text-sm text-accent" role="alert">
          That didn’t go through. Check your connection and try again.
        </p>
      )}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <button className="btn btn-primary" disabled={picked.length < 1 || busy} onClick={() => submit(false)} data-testid="calibration-continue">
          {picked.length ? `Start with ${picked.length === 1 ? "this one" : `these ${picked.length}`}` : "Pick a few"}
        </button>
        <button className="btn btn-plain" disabled={busy} onClick={() => submit(true)} data-testid="calibration-skip">
          Skip, show me a mix
        </button>
      </div>
    </section>
  );
}
