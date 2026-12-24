"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CoverArt, DAY_RULES, dayName } from "@/components/cover-art";
import { ExampleWeek } from "@/components/example-week";
import { api, authClient } from "@/lib/client";
import type { DayCell, KeptLine, Month } from "@/lib/day";

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const monthName = (month: string) => new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(utc(`${month}-01`));
const dateName = (day: string) => new Intl.DateTimeFormat("en", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(utc(day));
const step = (month: string, by: number) => {
  const d = utc(`${month}-01`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
};
const STATE: Record<DayCell["state"], string> = { kept: "kept", rest: "rest day", missed: "nothing kept", open: "still open", ahead: "to come" };

/** The month as weeks of joined tiles, Monday first. A run is a line you can follow with your finger. */
function Calendar({ month, chosen, onChoose }: { month: Month; chosen: string | null; onChoose: (day: string) => void }) {
  const lead = (utc(month.cells[0].day).getUTCDay() + 6) % 7;
  const slots: Array<DayCell | null> = [...Array.from({ length: lead }, () => null), ...month.cells];
  const weeks = Array.from({ length: Math.ceil(slots.length / 7) }, (_, w) => slots.slice(w * 7, w * 7 + 7));
  return (
    <div className="[--h:3.4rem] sm:[--h:5.5rem]" data-testid="month">
      <div className="days pb-1.5 text-[0.8125rem] text-muted" aria-hidden>
        {[0, 1, 2, 3, 4, 5, 6].map((d) => (
          <span key={d}>{dayName(`2024-01-0${d + 1}`, "short")}</span>
        ))}
      </div>
      <ol className="grid gap-3">
        {weeks.map((week, w) => (
          <li key={w}>
            <ol className="days">
              {week.map((c, i) => {
                if (!c) return <li key={i} aria-hidden />;
                const first = i === 0 || !week[i - 1];
                const last = i === week.length - 1;
                const label = `${dateName(c.day)}: ${STATE[c.state]}${c.essay ? `, ${c.essay.title}` : ""}`;
                return (
                  <li key={c.day}>
                    <div data-state={c.state} className={`day ${first ? "day-first" : ""} ${last ? "day-last" : ""}`}>
                      {c.state === "kept" ? (
                        <button type="button" className="block h-full w-full focus-visible:outline-offset-[-3px]" aria-label={label} aria-pressed={chosen === c.day} onClick={() => onChoose(c.day)}>
                          {c.essay ? <CoverArt seed={c.essay} rules={DAY_RULES} /> : <span aria-hidden className="block h-full bg-ink" />}
                        </button>
                      ) : (
                        <span className="sr-only">{label}</span>
                      )}
                    </div>
                    <span aria-hidden className={`tnum mt-1 block text-[0.75rem] ${chosen === c.day ? "font-semibold text-ink" : "text-muted"}`}>
                      {Number(c.day.slice(8))}
                    </span>
                  </li>
                );
              })}
            </ol>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Line({ line, chosen }: { line: KeptLine; chosen: boolean }) {
  return (
    <li id={`day-${line.day}`} className={`scroll-mt-32 py-5 ${chosen ? "fade-in" : ""}`} data-testid="kept-line">
      <p className={`text-[0.875rem] ${chosen ? "font-semibold text-ink" : "text-muted"}`}>{dateName(line.day)}</p>
      <p className="serif mt-1.5 text-[1.125rem] leading-[1.55]">{line.text}</p>
      {line.note && <p className="mt-1.5 text-[0.9375rem] text-ink-2">{line.note}</p>}
      {line.essay && (
        <p className="mt-1.5 text-[0.875rem] text-muted">
          {line.essay.author ? `${line.essay.author}, ` : ""}
          <Link href={`/essays/${line.essay.id}`} className="link">
            {line.essay.title}
          </Link>
        </p>
      )}
    </li>
  );
}

export function YourLine() {
  const { data: session, isPending } = authClient.useSession();
  const signedIn = !!session?.user;
  const [month, setMonth] = useState<Month | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (which: string | null) => {
    setFailed(false);
    try {
      const m = await api<Month>(`/api/line${which ? `?month=${which}` : ""}`);
      setMonth(m);
      setChosen(null);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (signedIn) void load(null);
  }, [signedIn, load]);

  if (isPending) return <div className="min-h-dvh" />;
  if (!signedIn)
    return (
      <div className="mx-auto max-w-6xl px-5 pt-6 sm:pt-10">
        <h1 className="display text-[2.15rem] sm:text-[2.8rem]">A line for every day you read</h1>
        <p className="mb-7 mt-3 max-w-[56ch] text-ink-2">Keep one sentence from what you read and the day joins your line. Keep seven and you earn a rest day, which covers one you miss.</p>
        <ExampleWeek />
        <div className="mt-6 flex flex-wrap gap-2">
          <Link href="/" className="btn btn-primary">
            Read today’s essay
          </Link>
          <Link href="/signup?next=/line" className="btn btn-quiet">
            Create an account
          </Link>
          <Link href="/signin?next=/line" className="btn btn-plain">
            Sign in
          </Link>
        </div>
      </div>
    );

  const choose = (day: string) => {
    setChosen(day);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.requestAnimationFrame(() => document.getElementById(`day-${day}`)?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" }));
  };

  return (
    <div className="mx-auto max-w-6xl px-5 pt-6 sm:pt-10">
      {failed && (
        <p className="mb-6 text-ink-2" role="alert">
          Your line didn’t load.{" "}
          <button className="link" onClick={() => void load(month?.month ?? null)}>
            Try again
          </button>
        </p>
      )}
      {month && (
        <>
          <h1 className="display text-[2.4rem] sm:text-[3.4rem]">{month.run.current === 0 ? "Your line starts with today" : month.run.current === 1 ? "1 day so far" : `${month.run.current} days in a row`}</h1>
          <p className="tnum mt-2 flex flex-wrap gap-x-5 text-ink-2" data-testid="line-stats">
            <span>Longest run {month.run.longest}</span>
            <span>{month.kept === 1 ? "1 line kept" : `${month.kept.toLocaleString("en")} lines kept`}</span>
            <span>{month.run.rest === 0 ? "No rest days saved" : month.run.rest === 1 ? "1 rest day saved" : `${month.run.rest} rest days saved`}</span>
          </p>

          <div className="mt-7 flex items-center justify-between">
            <h2 className="font-semibold">{monthName(month.month)}</h2>
            <div className="-mr-2 flex">
              <button type="button" className="btn btn-plain !px-3" disabled={month.month <= month.first} onClick={() => void load(step(month.month, -1))} aria-label="Earlier month">
                Earlier
              </button>
              <button type="button" className="btn btn-plain !px-3" disabled={month.month >= month.today.slice(0, 7)} onClick={() => void load(step(month.month, 1))} aria-label="Later month">
                Later
              </button>
            </div>
          </div>
          <div className="mt-2">
            <Calendar month={month} chosen={chosen} onChoose={choose} />
          </div>

          {month.lines.length > 0 ? (
            <section className="mt-10 max-w-2xl" aria-labelledby="kept-title">
              <h2 id="kept-title" className="font-semibold">
                What you kept
              </h2>
              <ol className="mt-1 divide-y divide-rule">
                {month.lines.map((l) => (
                  <Line key={l.day} line={l} chosen={chosen === l.day} />
                ))}
              </ol>
            </section>
          ) : (
            <div className="mt-10" data-testid="line-empty">
              <p className="max-w-[52ch] text-ink-2">{month.kept === 0 ? "Open an essay, press Keep a line and tap the sentence worth holding on to. It shows up here." : "Nothing kept this month yet."}</p>
              <Link href="/" className="btn btn-primary btn-lg mt-5">
                Go to today’s essay
              </Link>
            </div>
          )}
        </>
      )}
    </div>
  );
}
