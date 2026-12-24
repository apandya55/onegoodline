"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useChrome } from "@/components/app-chrome";
import { Calibration } from "@/components/calibration";
import { Cover, WeekLine } from "@/components/cover-art";
import { GuestNudge } from "@/components/guest-nudge";
import { LineMark } from "@/components/line-mark";
import { Recall } from "@/components/recall";
import { SaveButton } from "@/components/save-button";
import { ShareButton } from "@/components/share-button";
import { Segmented } from "@/components/segmented";
import { api, authClient, fetchSlate, guest, GUEST_EVENT, keepOffline, local, type GuestLine } from "@/lib/client";
import { inksOf } from "@/lib/cover";
import type { Today as Day } from "@/lib/day";
import { pushState } from "@/lib/push-client";
import { byline, WINDOWS, type Win } from "@/lib/slate-client";
import type { Card, EssayRef, Slate } from "@/lib/taste";

/** The pick and four others. More than that is a feed, and the feed is in the library. */
const PICKS = 5;

function Run({ day }: { day: Day }) {
  const { run } = day;
  const done = !!day.week.at(-1) && day.week.at(-1)!.state === "kept";
  return (
    <Link href="/line" className="block [--h:44px]" data-testid="run">
      <span className="sr-only">Your line, {done ? "today is done" : "today is open"}. </span>
      <div aria-hidden>
        <WeekLine week={day.week} />
      </div>
      <span className="tnum mt-2 flex justify-between gap-4 text-[0.875rem] text-ink-2">
        <span>
          {run.current > 0 ? (
            <>
              <span className="font-semibold text-ink">{run.current === 1 ? "1 day" : `${run.current} days`}</span> in a row
            </>
          ) : (
            "Keep a line today to start a run"
          )}
        </span>
        {run.rest > 0 && <span>{run.rest === 1 ? "1 rest day saved" : `${run.rest} rest days saved`}</span>}
      </span>
    </Link>
  );
}

function Hero({ card, win, saved, onSave }: { card: Card; win: Win; saved: boolean; onSave: () => void }) {
  const href = `/essays/${card.id}?w=${win}`;
  return (
    <article data-testid="hero" data-essay-id={card.id} data-card-index={0} className="shelf-item fade-in grid gap-y-6 md:grid-cols-[17rem_minmax(0,1fr)] md:items-center md:gap-x-14 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-x-20">
      <h2>
        <Link href={href} className="block">
          <Cover essay={card} wide className="md:!hidden" />
          <Cover essay={card} className="max-md:!hidden" />
        </Link>
      </h2>
      <div>
        <p className="flex flex-wrap gap-x-4 text-[0.9375rem] text-ink-2">
          <span className="font-medium text-ink">{byline(card)}</span>
          <span>{card.wildcard ? `${card.wildcard}, for a change` : card.domainLabel}</span>
          <span className="tnum" data-testid="read-minutes">
            {card.readMinutes} min
          </span>
        </p>
        <p className="serif mt-4 line-clamp-6 text-[1.45rem] leading-[1.5] max-md:hidden lg:text-[1.6rem]">{card.excerpt}</p>
        <div className="mt-4 flex items-center gap-2 md:mt-8 md:max-w-sm">
          <Link href={href} className="btn btn-primary btn-lg flex-1" data-testid="read-hero">
            Read
          </Link>
          <button className="btn btn-quiet btn-lg !px-5" onClick={onSave} aria-pressed={saved} aria-label={saved ? "Saved for later" : "Save for later"}>
            {saved ? "Saved" : "Save"}
          </button>
        </div>
        <p className="mt-4 flex items-start gap-2.5 text-[0.875rem] text-muted" data-testid="reason">
          <LineMark className="mt-[0.2rem] h-3 w-auto shrink-0 text-accent" />
          {card.reason}
        </p>
      </div>
    </article>
  );
}

/** In the first week, a way to be reminded, for anyone whose device could be and isn't yet. */
function ReminderHint() {
  const [can, setCan] = useState(false);
  useEffect(() => {
    void pushState()
      .then(({ state }) => setCan(state === "off" || state === "install"))
      .catch(() => undefined);
  }, []);
  if (!can) return null;
  return (
    <p className="mt-6 text-[0.9375rem] text-ink-2" data-testid="reminder-hint">
      There’s a new essay tomorrow.{" "}
      <Link href="/you" className="link font-medium text-ink">
        Set a reminder
      </Link>
    </p>
  );
}

/** Today's line, once it is kept. Nothing else is asked for. */
function Done({ day }: { day: Day }) {
  const line = day.line;
  const seed = day.week.at(-1)?.essay ?? null;
  return (
    <article data-testid="today-done" className="fade-in grid gap-y-6 md:grid-cols-[17rem_minmax(0,1fr)] md:items-center md:gap-x-14">
      {seed && (
        <Link href={`/essays/${seed.id}`} tabIndex={-1} aria-hidden className="shelf-item block max-md:w-40">
          <Cover essay={seed} />
        </Link>
      )}
      <div>
        <h2 className="display text-[2.3rem] sm:text-[3.2rem]">Today is done</h2>
        {line && (
          <>
            <blockquote className="serif mt-4 max-w-[40ch] text-[1.3rem] leading-[1.45] sm:text-[1.6rem]">{line.text}</blockquote>
            {line.essay && (
              <p className="mt-4 text-[0.9375rem] text-ink-2">
                {line.essay.author ? `${line.essay.author}, ` : ""}
                <Link href={`/essays/${line.essay.id}`} className="link">
                  {line.essay.title}
                </Link>
              </p>
            )}
            {seed && line.essay && <ShareButton className="btn btn-quiet mt-6" line={{ text: line.text, title: line.essay.title, author: line.essay.author, seed, run: day.run.current }} />}
          </>
        )}
        {day.kept <= 7 && <ReminderHint />}
      </div>
    </article>
  );
}

function Pick({ card, index, win, saved, onSave }: { card: Card; index: number; win: Win; saved: boolean; onSave: () => void }) {
  return (
    <li data-card-index={index} data-testid="queue-card" data-essay-id={card.id} data-slot={card.slot} className="shelf-item min-w-0">
      <Link href={`/essays/${card.id}?w=${win}`} className="block">
        <Cover essay={card} />
      </Link>
      <div className="mt-3 flex items-start gap-1">
        <p className="min-w-0 flex-1 text-[0.875rem] leading-snug text-ink-2">
          <span className="line-clamp-2">{byline(card)}</span>
          <span className="tnum block text-muted" data-testid="read-minutes">
            {card.readMinutes} min
          </span>
          {card.wildcard && <span className="block text-wild">{card.wildcard}, for a change</span>}
        </p>
        <SaveButton title={card.title} saved={saved} onSave={onSave} />
      </div>
    </li>
  );
}

export function Today() {
  const { data: session, isPending } = authClient.useSession();
  const signedIn = !!session?.user;
  const { requireAccount, today } = useChrome();
  const [win, setWin] = useState<Win>("10");
  const [slate, setSlate] = useState<Slate | null>(null);
  const [passed, setPassed] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Set<number>>(new Set());
  const [first, setFirst] = useState<GuestLine | null>(null);
  useEffect(() => setFirst(signedIn ? null : guest.line()), [signedIn]);
  const reqId = useRef(0);

  const load = useCallback(async (w: Win, exclude: number[], asReader: boolean) => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const s = await fetchSlate<Slate>({ window: w, exclude, limit: PICKS, signedIn: asReader, readable: true });
      if (id !== reqId.current) return;
      setSlate(s);
      setPassed([...exclude, ...s.items.map((c) => c.id)]);
      setSaved(new Set([...s.saved.map((c) => c.id), ...s.items.filter((c) => c.saved).map((c) => c.id)]));
      local.set("last-slate", s);
    } catch (e) {
      if (id !== reqId.current) return;
      const last = navigator.onLine ? null : local.get<Slate | null>("last-slate", null);
      if (last) setSlate(last);
      else setError(e instanceof Error ? e.message : "Could not load picks");
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isPending) return;
    const w = local.get<Win>("window", signedIn ? "10" : "5");
    setWin(w);
    void load(w, [], signedIn);
  }, [isPending, signedIn, load]);

  // Guests: a reaction elsewhere (another tab, the reader) re-ranks these live.
  useEffect(() => {
    if (isPending || signedIn) return;
    const onSignal = () => void load(local.get<Win>("window", "5"), [], false);
    window.addEventListener(GUEST_EVENT, onSignal);
    return () => window.removeEventListener(GUEST_EVENT, onSignal);
  }, [isPending, signedIn, load]);

  // Offline: keep copies of all five.
  useEffect(() => {
    if (!slate) return;
    const t = window.setTimeout(() => void keepOffline(slate.items.map((c) => c.id)), 1500);
    return () => window.clearTimeout(t);
  }, [slate]);

  const chooseWindow = (w: Win) => {
    setWin(w);
    local.set("window", w);
    if (signedIn) void api("/api/settings", { method: "PUT", body: { window: w } }).catch(() => undefined);
    void load(w, [], signedIn);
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
    await api("/api/interactions", { body: { action: "save", essayId: card.id, saved: on } }).catch(() => set(!on));
  };

  if (slate?.needsCalibration && !today?.line) return (
      <Calibration
        onDone={async () => {
          await load(win, [], signedIn);
          window.scrollTo({ top: 0, behavior: "instant" });
        }}
      />
    );

  const done = signedIn && today?.week.at(-1)?.state === "kept";
  const items = slate?.items ?? [];
  const hero = done ? undefined : items[0];
  const rest = done ? items : items.slice(1);

  const picker = (
    <div className="mt-4 flex items-center gap-3 sm:mt-6">
      <span className="shrink-0 text-[0.9375rem] text-ink-2">I have</span>
      <Segmented label="Reading time" options={WINDOWS} value={win} onChange={chooseWindow} data="window" testId="window-pills" className="flex-1 sm:max-w-[25rem] [&_label]:px-1" />
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl px-5 pt-3 sm:pt-6">
      {(isPending || signedIn || first) && <h1 className="sr-only">Today</h1>}
      {today && <Run day={today} />}
      {!isPending && !signedIn && first && (
        <div className="border-l-[3px] py-1 pl-4" style={{ borderColor: inksOf(first.essay.domain).dot }} data-testid="first-line">
          <p className="serif max-w-[60ch] text-[1.125rem] leading-[1.5]">{first.quote}</p>
          <p className="mt-2 text-[0.9375rem] text-ink-2">
            Your first line, kept on this device.{" "}
            <Link href="/signup?next=/" className="link font-medium text-ink">
              Make a free account
            </Link>{" "}
            to save it and start a run.
          </p>
        </div>
      )}
      {!isPending && !signedIn && !first && (
        <div className="pb-1 pt-1 sm:pt-2">
          <h1 className="display text-[1.95rem] sm:text-[2.8rem]">Read one good essay a day. Keep the line that stays with you.</h1>
          <p className="mt-2 max-w-[60ch] text-ink-2">
            No account needed.{" "}
            <Link href="/about" className="link">
              How it works
            </Link>
          </p>
        </div>
      )}
      <GuestNudge className="mt-3" />

      {!done && picker}

      {error && (
        <p className="mt-10 text-ink-2" role="alert">
          {error}.{" "}
          <button className="link" onClick={() => load(win, [], signedIn)}>
            Try again
          </button>
        </p>
      )}

      <div className={`mt-4 transition-opacity duration-150 ${loading && slate ? "opacity-60" : ""}`} aria-busy={loading} data-slate-window={loading ? "" : slate?.window}>
        {done && today ? (
          <Done day={today} />
        ) : hero ? (
          <Hero card={hero} win={win} saved={saved.has(hero.id)} onSave={() => void toggleSave(hero)} />
        ) : loading ? (
          <div className="aspect-square rounded-md bg-surface md:aspect-[1/1.42] md:w-[17rem] lg:w-[20rem]" />
        ) : (
          !error && (
            <p className="serif py-16 text-[1.2rem] text-ink-2">
              {slate?.library.syncing
                ? `The library is filling up: ${slate.library.essays} essays so far, ${slate.library.sourcesDone} of ${slate.library.sourcesTotal} sources read. Refresh in a minute.`
                : "You have read everything at this length. Try another one."}
            </p>
          )
        )}

        <Recall signedIn={signedIn} className="mt-5" />

        {slate?.continueReading && (
          <Link href={`/essays/${slate.continueReading.id}`} className="group mt-5 flex min-h-12 items-baseline gap-3 border-y border-rule py-3 text-[0.9375rem]" data-testid="continue-reading">
            <span className="shrink-0 text-muted">Carry on with</span>
            <span className="min-w-0 flex-1 truncate font-medium">{slate.continueReading.title}</span>
            <span className="tnum shrink-0 text-muted">{slate.continueReading.minutesLeft} min left</span>
          </Link>
        )}

        {(done || rest.length > 0) && (
          <section className="mt-12 sm:mt-16" aria-labelledby="others-title">
            <div className="flex items-center justify-between">
              <h2 id="others-title" className="display text-[1.5rem]">
                {done ? "If you want another" : "Or one of these"}
              </h2>
              <button onClick={() => void load(win, passed, signedIn)} className="btn btn-plain -mr-2" data-testid="refresh">
                Show others
              </button>
            </div>
            {done && picker}
            <ol className="mt-5 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-4 sm:gap-x-8">
              {rest.map((c, i) => (
                <Pick key={c.id} card={c} index={i + 1} win={win} saved={saved.has(c.id)} onSave={() => void toggleSave(c)} />
              ))}
            </ol>
          </section>
        )}
      </div>
      {!isPending && !signedIn && (
        <footer className="mt-10 flex flex-wrap gap-x-6 border-t border-rule pt-2 text-[0.9375rem] text-ink-2">
          <Link href="/about" className="inline-flex min-h-11 items-center hover:text-ink">
            About
          </Link>
          <Link href="/about#privacy" className="inline-flex min-h-11 items-center hover:text-ink">
            Privacy
          </Link>
          <Link href="/you#feedback" className="inline-flex min-h-11 items-center hover:text-ink">
            Feedback
          </Link>
        </footer>
      )}
    </div>
  );
}
