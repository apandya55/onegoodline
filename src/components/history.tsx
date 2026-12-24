"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { CoverArt } from "@/components/cover-art";
import { Segmented } from "@/components/segmented";
import { api, authClient, guest } from "@/lib/client";
import { byline } from "@/lib/slate-client";
import type { History as Data, HistoryItem } from "@/lib/history";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "unfinished", label: "Unfinished" },
  { key: "finished", label: "Finished" },
  { key: "sparked", label: "Sparked" },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

const keep: Record<Filter, (i: HistoryItem) => boolean> = {
  all: () => true,
  unfinished: (i) => i.status === "reading" || i.status === "opened",
  finished: (i) => i.status === "finished",
  sparked: (i) => i.reaction === "sparked",
};

function outcome(i: HistoryItem): string {
  if (i.status === "dropped") return "Swapped out";
  if (i.reaction === "sparked") return "Sparked an idea";
  if (i.reaction === "worth") return "Worth reading";
  if (i.reaction === "forgettable") return "Forgettable";
  if (i.status === "finished") return "Finished";
  return i.status === "reading" ? `${Math.round(i.progress * 100)}% read` : "Opened";
}

function dayLabel(at: number): string {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (at >= start.getTime()) return "Today";
  if (at >= start.getTime() - 86_400_000) return "Yesterday";
  const sameYear = new Date(at).getFullYear() === start.getFullYear();
  return new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(at);
}

const hours = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

export function History() {
  const { data: session, isPending } = authClient.useSession();
  const signedIn = !!session?.user;
  const savedOnly = useSearchParams().get("show") === "saved";
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");

  useEffect(() => {
    if (isPending) return;
    const load = signedIn ? api<Data>("/api/history") : api<Data>("/api/history", { body: { guest: guest.signals() } });
    load.then(setData).catch(() => setFailed(true));
  }, [isPending, signedIn]);

  const days = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const groups = new Map<string, HistoryItem[]>();
    for (const i of data?.items ?? []) {
      if (!keep[filter](i) || (savedOnly && !i.saved)) continue;
      if (needle && !`${i.title} ${i.author ?? ""} ${i.sourceName}`.toLowerCase().includes(needle)) continue;
      const label = dayLabel(i.at);
      const group = groups.get(label);
      if (group) group.push(i);
      else groups.set(label, [i]);
    }
    return [...groups];
  }, [data, filter, q, savedOnly]);

  return (
    <div className="mx-auto max-w-3xl px-5 pt-6 sm:pt-10">
      <h1 className="display text-[2.15rem] sm:text-[2.8rem]">History</h1>
      <p className="tnum mt-2 min-h-6 text-ink-2">
        {data && data.items.length > 0 && `${data.week.finished} finished of ${data.week.opened} opened in the last 7 days${data.week.minutes ? `, ${hours(data.week.minutes)} of reading` : ""}`}
        {data && !signedIn && data.items.length > 0 && (
          <>
            . Kept on this device only:{" "}
            <Link href="/signup?next=/history" className="link">
              make an account
            </Link>{" "}
            to keep it
          </>
        )}
      </p>

      {data && data.items.length > 0 && (
        <div className="mt-6 grid gap-3 sm:grid-cols-[1fr_auto]">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles and authors" aria-label="Search history" className="field" data-testid="history-search" />
          <Segmented label="Show" options={FILTERS} value={filter} onChange={setFilter} className="[&_label]:px-3" />
        </div>
      )}

      {failed && <p className="mt-10 text-ink-2">Your history didn’t load. Reload the page to try again.</p>}
      {data && data.items.length === 0 && (
        <div className="mt-10" data-testid="history-empty">
          <p className="serif text-[1.2rem] text-ink-2">Essays you open will be listed here, with how far you got.</p>
          <Link href="/" className="btn btn-primary mt-5">
            Find something to read
          </Link>
        </div>
      )}
      {data && data.items.length > 0 && days.length === 0 && <p className="mt-10 text-ink-2">Nothing matches.</p>}

      {days.map(([label, items]) => (
        <section key={label} className="mt-10">
          <h2 className="border-b border-ink pb-2 text-[0.9375rem] font-medium">{label}</h2>
          <ul className="divide-y divide-rule">
            {items.map((i) => (
              <li key={i.id} data-testid="history-item" data-essay-id={i.id}>
                <Link href={`/essays/${i.id}`} className={`group grid min-h-16 grid-cols-[3rem_minmax(0,1fr)] gap-x-5 gap-y-1 py-4 sm:grid-cols-[3rem_minmax(0,1fr)_9rem] sm:items-center ${i.status === "dropped" ? "text-muted" : ""}`}>
                  <span aria-hidden className={`row-span-2 overflow-hidden rounded-[2px_4px_4px_2px] [--h:4.25rem] sm:row-span-1 ${i.status === "dropped" ? "opacity-50" : ""}`}>
                    <CoverArt seed={i} rules={9} />
                  </span>
                  <span className="min-w-0">
                    <span className="serif block text-[1.1rem] leading-snug group-hover:text-accent">{i.title}</span>
                    <span className="mt-1 block text-[0.8125rem] text-muted">
                      {byline(i)}, <span className="tnum">{i.readMinutes} min</span>
                    </span>
                  </span>
                  <span className={`tnum text-[0.875rem] sm:pt-0.5 sm:text-right ${i.reaction === "sparked" ? "text-accent" : "text-ink-2"}`}>{outcome(i)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
