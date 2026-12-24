"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useChrome } from "@/components/app-chrome";
import { Cover } from "@/components/cover-art";
import { GuestNudge } from "@/components/guest-nudge";
import { SaveButton } from "@/components/save-button";
import { Segmented } from "@/components/segmented";
import { STARTER_BOOKS } from "@/lib/book-shelf";
import { api, authClient, fetchSlate, GUEST_EVENT, local } from "@/lib/client";
import { byline, WINDOWS, type Win } from "@/lib/slate-client";
import type { Card, EssayRef, Slate } from "@/lib/taste";

const PAGE = 20;

interface ItemProps {
  card: Card;
  win: Win;
  index: number;
  saved: boolean;
  selected: boolean;
  onSave: () => void;
}

/** One essay on the shelf. */
function ShelfItem({ card, win, index, saved, selected, onSave }: ItemProps) {
  return (
    <li data-card-index={index} data-testid="feed-card" data-essay-id={card.id} data-slot={card.slot} className={`shelf-item min-w-0 scroll-mt-32 ${selected ? "rounded-md outline-2 outline-offset-8 outline-accent" : ""}`}>
      <Link href={`/essays/${card.id}?w=${win}`} className="block">
        <h3>
          <Cover essay={card} />
        </h3>
      </Link>
      <div className="mt-3 flex items-start gap-1">
        <div className="min-w-0 flex-1 text-[0.875rem] leading-snug">
          <p className="line-clamp-2 text-ink-2">{byline(card)}</p>
          <p className="mt-0.5 text-muted">
            {card.domainLabel},{" "}
            <span className="tnum" data-testid="read-minutes">
              {card.readMinutes} min
            </span>
          </p>
          {card.wildcard && <p className="mt-0.5 text-wild">For a change</p>}
          {card.preview && (
            <p className="mt-0.5 text-muted" data-testid="preview-label">
              Opens on their site
            </p>
          )}
        </div>
        <SaveButton title={card.title} saved={saved} onSave={onSave} />
      </div>
    </li>
  );
}

/** Opt-in: a real book, with the offer to have it briefed. */
function BookItem({ n }: { n: number }) {
  const [title, author, domain] = STARTER_BOOKS[n % STARTER_BOOKS.length];
  return (
    <li className="shelf-item min-w-0" data-testid="book-card">
      <Link href={`/books?q=${encodeURIComponent(`${title} ${author}`)}`} className="block">
        <Cover essay={{ title, domain, readMinutes: 20, shape: [0.5, -0.8, 0.6, 0] }} />
        <span className="mt-3 block text-[0.875rem] leading-snug text-ink-2">{author}</span>
        <span className="mt-0.5 block text-[0.875rem] text-muted">Book brief, written by AI when you ask</span>
      </Link>
    </li>
  );
}

export function Library() {
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const signedIn = !!session?.user;
  const { requireAccount, me } = useChrome();
  const [win, setWin] = useState<Win>("10");
  const [slate, setSlate] = useState<Slate | null>(null);
  const [items, setItems] = useState<Card[]>([]);
  const [shown, setShown] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState<"idle" | "loading" | "end" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState(-1);
  const [saved, setSaved] = useState<Set<number>>(new Set());
  const reqId = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);

  const load = useCallback(async (w: Win, exclude: number[], asReader: boolean) => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const s = await fetchSlate<Slate>({ window: w, exclude, limit: PAGE, signedIn: asReader });
      if (id !== reqId.current) return;
      setSlate(s);
      setItems(s.items);
      setShown([...exclude, ...s.items.map((c) => c.id)]);
      setSaved(new Set([...s.saved.map((c) => c.id), ...s.items.filter((c) => c.saved).map((c) => c.id)]));
      setMore(s.items.length < PAGE ? "end" : "idle");
      setSel(-1);
    } catch (e) {
      if (id !== reqId.current) return;
      const last = navigator.onLine ? null : local.get<Slate | null>("last-slate", null);
      if (last) {
        setSlate(last);
        setItems(last.items);
        setMore("end");
      } else setError(e instanceof Error ? e.message : "Could not load picks");
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isPending) return;
    const w = local.get<Win>("window", "10");
    setWin(w);
    void load(w, [], signedIn);
  }, [isPending, signedIn, load]);

  // Guests: a reaction elsewhere (another tab, the reader) re-ranks this slate live.
  useEffect(() => {
    if (isPending || signedIn) return;
    const onSignal = () => void load(local.get<Win>("window", "10"), [], false);
    window.addEventListener(GUEST_EVENT, onSignal);
    return () => window.removeEventListener(GUEST_EVENT, onSignal);
  }, [isPending, signedIn, load]);

  const loadMore = useCallback(async () => {
    if (loading || more !== "idle") return;
    const id = reqId.current;
    setMore("loading");
    try {
      const s = await fetchSlate<Slate>({ window: win, exclude: shown, limit: PAGE, signedIn });
      if (id !== reqId.current) return;
      const fresh = s.items.filter((c) => !shown.includes(c.id)); // past the end, the server starts over
      setItems((prev) => [...prev, ...fresh]);
      setShown((prev) => [...prev, ...fresh.map((c) => c.id)]);
      setMore(fresh.length < PAGE ? "end" : "idle");
    } catch {
      if (id === reqId.current) setMore("error");
    }
  }, [loading, more, win, shown, signedIn]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const seen = new IntersectionObserver((e) => e[0].isIntersecting && void loadMore(), { rootMargin: "1200px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, [loadMore]);

  const chooseWindow = (w: Win) => {
    setWin(w);
    local.set("window", w);
    if (signedIn) void api("/api/settings", { method: "PUT", body: { window: w } }).catch(() => undefined);
    void load(w, [], signedIn);
  };

  const refresh = () => {
    window.scrollTo({ top: 0 });
    void load(win, shown, signedIn);
  };

  const toggleSave = async (card: EssayRef) => {
    if (!requireAccount("save essays for later")) return;
    const on = !saved.has(card.id);
    const set = (add: boolean) =>
      setSaved((s) => {
        const n = new Set(s);
        if (add) n.add(card.id);
        else n.delete(card.id);
        return n;
      });
    set(on);
    setSlate((s) => s && { ...s, saved: on ? [card, ...s.saved.filter((c) => c.id !== card.id)] : s.saved.filter((c) => c.id !== card.id) });
    await api("/api/interactions", { body: { action: "save", essayId: card.id, saved: on } }).catch(() => set(!on));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest("input,textarea,[contenteditable]")) return;
      if (!items.length || document.querySelector("dialog[open]")) return;
      // Enter on a focused button or link belongs to that control.
      if (e.key === "Enter" && (sel < 0 || (e.target as HTMLElement)?.closest("a,button,summary"))) return;
      if (e.key === "j") setSel((s) => Math.min(items.length - 1, s + 1));
      else if (e.key === "k") setSel((s) => Math.max(0, s - 1));
      else if (e.key === "Enter") router.push(`/essays/${items[sel].id}?w=${win}`);
      else if (e.key === "s" && sel >= 0) void toggleSave(items[sel]);
      else if (e.key === "r") refresh();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (sel >= 0) document.querySelector(`[data-card-index="${sel}"]`)?.scrollIntoView({ block: "center" });
  }, [sel]);

  return (
    <div className="mx-auto max-w-6xl px-5 pt-6 sm:pt-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="display text-[2.15rem] sm:text-[2.8rem]">Library</h1>
          <p className="tnum mt-1.5 min-h-6 text-ink-2">{slate ? `${slate.library.essays.toLocaleString("en")} essays, the likeliest to suit you first` : ""}</p>
        </div>
        <Segmented label="Reading time" options={WINDOWS} value={win} onChange={chooseWindow} data="window" testId="window-pills" className="sm:w-[25rem]" />
      </div>

      <GuestNudge className="mt-5" />

      {error && (
        <p className="mt-10 text-ink-2" role="alert">
          {error}.{" "}
          <button className="link" onClick={() => load(win, [], signedIn)}>
            Try again
          </button>
        </p>
      )}

      <div className={`mt-8 grid gap-x-14 gap-y-10 transition-opacity duration-150 ${slate?.saved.length ? "lg:grid-cols-[minmax(0,1fr)_16rem]" : ""} ${loading && items.length ? "opacity-60" : ""}`} aria-busy={loading} data-slate-window={loading ? "" : slate?.window}>
        <section aria-labelledby="essays-title" className="min-w-0">
          <h2 id="essays-title" className="sr-only">
            Essays
          </h2>
          <ol className={`grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 sm:gap-x-8 lg:grid-cols-4 ${slate?.saved.length ? "" : "xl:grid-cols-5"}`}>
            {items.flatMap((c, i) => [
              <ShelfItem key={c.id} card={c} win={win} index={i} saved={saved.has(c.id)} selected={sel === i} onSave={() => void toggleSave(c)} />,
              ...(me?.aiBooks && i % 9 === 4 ? [<BookItem key={`book-${i}`} n={new Date().getDate() + Math.floor(i / 9)} />] : []),
            ])}
          </ol>
          {!loading && !error && items.length === 0 && <p className="serif py-16 text-[1.2rem] text-ink-2">You have read everything at this length. Try another one.</p>}
          <div ref={sentinel} className="py-10 text-center text-[0.9375rem] text-muted" aria-live="polite">
            {more === "loading" && "Finding more"}
            {more === "end" && items.length > 0 && "That’s everything at this length"}
            {more === "error" && (
              <button className="btn btn-quiet" onClick={() => setMore("idle")}>
                Couldn’t load more. Try again
              </button>
            )}
          </div>
        </section>

        <aside className={`space-y-8 max-lg:order-first ${slate?.saved.length ? "" : "hidden"} lg:sticky lg:top-32 lg:self-start`} aria-label="Yours">
          {!!slate?.saved.length && (
            <section data-testid="saved-list">
              <h2 className="font-semibold">Saved for later</h2>
              <ul className="mt-2 divide-y divide-rule border-y border-rule">
                {slate.saved.slice(0, 6).map((c) => (
                  <li key={c.id}>
                    <Link href={`/essays/${c.id}`} className="flex min-h-11 items-baseline justify-between gap-3 py-2.5 text-[0.9375rem] leading-snug hover:underline hover:decoration-rule-strong hover:underline-offset-4">
                      <span className="min-w-0">{c.title}</span>
                      <span className="tnum shrink-0 text-muted">{c.readMinutes} min</span>
                    </Link>
                  </li>
                ))}
              </ul>
              {slate.saved.length > 6 && (
                <Link href="/history?show=saved" className="link mt-3 inline-block text-[0.875rem] text-muted">
                  All {slate.saved.length} saved
                </Link>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
