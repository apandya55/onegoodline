"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { inksOf } from "@/lib/cover";
import { api } from "@/lib/client";
import { DOMAINS, DOMAIN_KEYS, type DomainKey } from "@/lib/domains";
import { formatCount } from "@/lib/format";
import type { TimeWindow } from "@/lib/recommender";
import { byline } from "@/lib/slate-client";
import type { SearchResult } from "@/lib/search";

const WINDOWS: Array<{ key: TimeWindow; label: string }> = [
  { key: "any", label: "Any length" },
  { key: "5", label: "5 min" },
  { key: "10", label: "10 min" },
  { key: "20", label: "20+ min" },
];

export function SearchDialog({
  open,
  initialDomain,
  onClose,
}: {
  open: boolean;
  initialDomain: DomainKey | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [domain, setDomain] = useState<DomainKey | null>(initialDomain);
  const [win, setWin] = useState<TimeWindow>("any");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setDomain(initialDomain);
      setActive(0);
      d.showModal();
      inputRef.current?.focus(); // at once: a frame later, fast typing loses its first letters
    }
    if (!open && d.open) d.close();
  }, [open, initialDomain]);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    const delay = q.trim() ? 180 : 0;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (domain) params.set("domain", domain);
      if (win !== "any") params.set("window", win);
      params.set("limit", "20");
      api<SearchResult>(`/api/search?${params.toString()}`, { signal: ctrl.signal })
        .then((r) => {
          setResult(r);
          setActive(0);
        })
        .catch((err) => {
          if (!ctrl.signal.aborted) setError(err instanceof Error ? err.message : "Could not search the library");
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false);
        });
    }, delay);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [open, q, domain, win, tries]);

  const close = () => {
    onClose();
  };

  const items = result?.items ?? [];

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!items.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && document.activeElement === inputRef.current) {
      const hit = items[active];
      if (hit) {
        e.preventDefault();
        close();
        router.push(`/essays/${hit.id}`);
      }
    }
  };

  return (
    <dialog
      ref={ref}
      onClose={close}
      onClick={(e) => e.target === ref.current && close()}
      onKeyDown={onKeyDown}
      className="sheet sheet-wide !p-0"
      aria-labelledby="search-dialog-title"
      data-testid="search-dialog"
    >
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <div className="border-b border-rule p-5 pb-4">
          <div className="flex items-baseline justify-between gap-4">
            <h2 id="search-dialog-title" className="display text-[1.7rem]">
              Search the library
            </h2>
            <button type="button" onClick={close} className="btn btn-plain -mr-2 !min-h-10 text-sm">
              Close
            </button>
          </div>
          <input
            ref={inputRef}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Topic, title, author, or idea"
            aria-label="Search essays by topic, title, author, or idea"
            className="field mt-3"
            data-testid="library-search-input"
          />

          <div className="mt-3 flex items-center gap-1.5 max-sm:-mx-5 max-sm:overflow-x-auto max-sm:px-5 max-sm:[scrollbar-width:none] sm:flex-wrap" role="group" aria-label="Filter by field">
            <button
              type="button"
              onClick={() => setDomain(null)}
              aria-pressed={domain === null}
              className={`min-h-9 shrink-0 rounded-lg border px-2.5 max-sm:min-h-11 text-[0.8125rem] transition-colors ${
                domain === null ? "border-ink bg-ink text-bg" : "border-rule text-ink-2 hover:border-rule-strong hover:text-ink"
              }`}
            >
              All fields
            </button>
            {DOMAIN_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setDomain(domain === key ? null : key)}
                aria-pressed={domain === key}
                data-search-domain={key}
                className={`inline-flex min-h-9 shrink-0 max-sm:min-h-11 items-center gap-1.5 rounded-lg border px-2.5 text-[0.8125rem] transition-colors ${
                  domain === key ? "border-ink bg-ink text-bg" : "border-rule text-ink-2 hover:border-rule-strong hover:text-ink"
                }`}
              >
                <span aria-hidden className="h-2 w-2 rounded-[2px]" style={{ background: inksOf(key).dot }} />
                {DOMAINS[key].label}
              </button>
            ))}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by length">
              {WINDOWS.map((w) => (
                <button
                  key={w.key}
                  type="button"
                  onClick={() => setWin(w.key)}
                  aria-pressed={win === w.key}
                  className={`min-h-8 rounded-md px-2 max-sm:min-h-11 text-[0.8125rem] transition-colors ${
                    win === w.key ? "bg-surface font-medium text-ink" : "text-muted hover:text-ink"
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
            <p className="meta tnum" aria-live="polite">
              {loading
                ? "Searching"
                : result
                  ? q.trim()
                    ? `${formatCount(result.total)} ${result.total === 1 ? "match" : "matches"}`
                    : `${formatCount(result.total)} of ${formatCount(result.corpusTotal)} essays`
                  : ""}
            </p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-2">
          {error && (
            <p className="py-6 text-[0.9375rem] text-ink-2" role="alert">
              {error}{" "}
              <button type="button" className="link" onClick={() => setTries((n) => n + 1)}>
                Try again
              </button>
            </p>
          )}
          {!error && result && items.length === 0 && (
            <div className="py-10 text-center">
              <p className="serif text-[1.15rem] text-ink-2">Nothing matches{q.trim() ? ` “${q.trim()}”` : ""}.</p>
              {(q.trim() || domain || win !== "any") && (
                <button
                  type="button"
                  className="btn btn-quiet mt-4 !min-h-10 text-sm"
                  onClick={() => {
                    setQ("");
                    setDomain(null);
                    setWin("any");
                    inputRef.current?.focus();
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>
          )}
          {items.length > 0 && (
            <ul className="divide-y divide-rule" data-testid="search-results">
              {items.map((item, idx) => (
                <li key={item.id}>
                  <Link
                    href={`/essays/${item.id}`}
                    onClick={close}
                    onMouseEnter={() => setActive(idx)}
                    data-testid="search-result"
                    className={`-mx-2 block rounded-lg px-2 py-3.5 transition-colors ${idx === active ? "bg-surface" : ""}`}
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="serif text-[1.08rem] leading-snug text-ink">{item.title}</span>
                      <span className="meta tnum shrink-0">{item.readMinutes} min</span>
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 text-[0.8125rem] text-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden className="h-2 w-2 rounded-[2px]" style={{ background: inksOf(item.domain).dot }} />
                        {item.domainLabel}
                      </span>
                      <span>{byline(item)}</span>
                    </p>
                    <p className="mt-1.5 line-clamp-2 text-[0.875rem] text-ink-2">{item.excerpt}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="hidden items-center justify-between border-t border-rule px-5 py-2.5 text-[0.75rem] text-muted sm:flex">
          <span>Matches words and meaning across the library</span>
          <span className="flex items-center gap-2">
            <span>
              <kbd>↑</kbd> <kbd>↓</kbd> move
            </span>
            <span>
              <kbd>Enter</kbd> open
            </span>
            <span>
              <kbd>Esc</kbd> close
            </span>
          </span>
        </div>
      </div>
    </dialog>
  );
}
