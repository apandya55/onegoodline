"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccountPrompt } from "@/components/app-chrome";
import { Segmented } from "@/components/segmented";
import { api, authClient, guest, local, type Discovery } from "@/lib/client";
import type { Observatory as Data, SourceRow } from "@/lib/observatory";

const ago = (ms: number | null) => {
  if (!ms) return "never";
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

const DIAL: Array<{ key: Discovery; label: string; split: string; hint: string }> = [
  { key: "focused", label: "Focused", split: "85/15", hint: "Mostly close to what you already love" },
  { key: "balanced", label: "Balanced", split: "70/30", hint: "Three in ten picks come from elsewhere" },
  { key: "wildcard", label: "Wildcard", split: "50/50", hint: "Every other pick is from a field you don’t read" },
];

/** Exploit/explore ratio for the slate. Readers save it to their settings; guests keep it on this device. */
function DiscoveryDial({ signedIn }: { signedIn: boolean }) {
  const [value, setValue] = useState<Discovery | null>(null);
  useEffect(() => {
    if (signedIn) void api<{ settings: { discovery: Discovery } }>("/api/settings").then((r) => setValue((chosen) => chosen ?? r.settings.discovery)); // a choice made while this loads stands
    else setValue(local.get<Discovery>("discovery", "balanced"));
  }, [signedIn]);

  const choose = async (d: Discovery) => {
    setValue(d);
    local.set("discovery", d);
    if (signedIn) await api("/api/settings", { method: "PUT", body: { discovery: d } });
  };

  return (
    <section className="mt-8" aria-labelledby="dial-title">
      <h2 id="dial-title" className="border-b border-ink pb-2 text-[0.9375rem] font-medium">
        How far to wander
      </h2>
      <Segmented label="How far to wander" options={DIAL.map((d) => ({ key: d.key, label: d.label, note: d.split }))} value={value} onChange={(d) => void choose(d)} data="discovery" testId="discovery-dial" className="mt-3 [&_label]:min-h-14" />
      <p className="mt-2 text-[0.875rem] text-muted">{DIAL.find((d) => d.key === value)?.hint ?? " "}</p>
    </section>
  );
}

export function Observatory() {
  const { data: session } = authClient.useSession();
  const [find, setFind] = useState("");
  const [allSources, setAllSources] = useState(false);
  const { requireAccount, canAdd } = useAccountPrompt();
  const [data, setData] = useState<Data | null>(null);
  const [url, setUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const poll = useRef(0);

  const userId = session?.user?.id;
  const load = useCallback(async () => {
    const r = await (userId ? api<Data>("/api/taste") : api<Data>("/api/taste", { body: { guest: guest.signals() } })).catch(() => null);
    if (r) setData(r);
  }, [userId]);
  useEffect(() => {
    void load();
  }, [load]);

  // Live sync progress
  useEffect(() => {
    if (!data?.sync.running) return;
    poll.current = window.setInterval(async () => {
      const r = await api<{ sync: Data["sync"] }>("/api/ingest").catch(() => null);
      if (!r) return;
      setData((d) => (d ? { ...d, sync: r.sync } : d));
      if (!r.sync.running) {
        window.clearInterval(poll.current);
        void load();
      }
    }, 1000);
    return () => window.clearInterval(poll.current);
  }, [data?.sync.running, load]);

  const sync = async () => {
    if (!requireAccount("sync feeds")) return;
    const r = await api<{ sync: Data["sync"] }>("/api/ingest", { body: { action: "sync" } });
    setData((d) => (d ? { ...d, sync: { ...r.sync, running: true } } : d));
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() || !requireAccount("add feeds and articles")) return;
    setAdding(true);
    setResult(null);
    try {
      const r = await api<{ kind: string; status?: string; essayId?: number; title?: string; reason?: string; created?: boolean; source?: { name: string } }>("/api/ingest", { body: { url: url.trim() } });
      if (r.kind === "feed") setResult({ ok: true, text: r.created ? `Added the feed “${r.source?.name}”. Pulling its essays now.` : `“${r.source?.name}” is already a source.` });
      else if (r.status === "added") setResult({ ok: true, text: `Added “${r.title}”: parsed, cleaned and embedded.`, href: `/essays/${r.essayId}` });
      else if (r.status === "exists") setResult({ ok: true, text: `Already in the library: “${r.title}”.`, href: `/essays/${r.essayId}` });
      setUrl("");
      void load();
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : "Could not add that" });
    } finally {
      setAdding(false);
    }
  };

  const setPref = async (s: SourceRow, preference: "boost" | "mute" | "neutral") => {
    if (!requireAccount("tune sources")) return;
    await api(`/api/sources/${s.id}`, { method: "PATCH", body: { preference: s.preference === preference ? "neutral" : preference } });
    void load();
  };

  const removeSource = async (s: SourceRow) => {
    if (!window.confirm(`Remove ${s.name} from the library for everyone? Saved notes are kept.`)) return;
    await api(`/api/sources/${s.id}`, { method: "DELETE" }).catch(() => undefined);
    void load();
  };

  if (!data) return <div className="min-h-dvh" />;
  const active = data.domains.filter((d) => d.finished + d.bailed > 0);
  const maxDomain = Math.max(1, ...active.flatMap((d) => [d.finished, d.bailed]));
  const needle = find.trim().toLowerCase();
  const sources = data.sources.filter((s) => !needle || `${s.name} ${s.domainLabel}`.toLowerCase().includes(needle));

  return (
    <div className="mx-auto max-w-4xl px-5 pt-6 sm:pt-10">
      <h1 className="display text-[2.15rem] sm:text-[2.8rem]">Taste</h1>
      {data.signedIn ? (
        <p className="tnum mt-2 text-ink-2">
          {data.totals.finished} finished of {data.totals.opened} opened, {data.totals.sparked} sparked an idea, {data.totals.bailed} dropped
        </p>
      ) : (
        <p className="mt-2 text-ink-2">Read a few essays and this page shows what you finish, what you drop, and how that changes your picks.</p>
      )}

      <DiscoveryDial signedIn={data.signedIn} />

      {(data.near.length > 0 || data.far.length > 0) && (
        <section className="mt-10 grid gap-8 sm:grid-cols-2">
          <div>
            <h2 className="border-b border-ink pb-2 text-[0.9375rem] font-medium">Closest to what you finish</h2>
            <ul className="mt-2">
              {data.near.map((e) => (
                <li key={e.id}>
                  <Link href={`/essays/${e.id}`} className="flex min-h-11 items-baseline justify-between gap-3 py-1.5 hover:text-accent">
                    <span className="serif">{e.title}</span>
                    <span className="meta tnum shrink-0">{Math.round(e.score * 100)}%</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          {data.far.length > 0 && (
            <div>
              <h2 className="border-b border-ink pb-2 text-[0.9375rem] font-medium">Closest to what you drop</h2>
              <ul className="mt-2">
                {data.far.map((e) => (
                  <li key={e.id} className="flex min-h-11 items-baseline justify-between gap-3 py-1.5 text-ink-2">
                    <span className="serif">{e.title}</span>
                    <span className="meta tnum shrink-0">{Math.round(e.score * 100)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="mt-12">
        <h2 className="border-b border-ink pb-2 text-[0.9375rem] font-medium">What you finish and what you drop</h2>
        {active.length === 0 ? (
          <p className="mt-3 text-ink-2">Nothing yet. Finish or swap a few essays first.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {active.map((d) => (
              <li key={d.key} className="grid grid-cols-[1fr_6.5rem_1fr] items-center gap-3 text-[0.9375rem]">
                <span className="flex items-center justify-end gap-2">
                  <span className="tnum text-[0.8125rem] text-muted">{d.bailed || ""}</span>
                  <span aria-hidden className="h-4 rounded-l-[3px] bg-rule-strong" style={{ width: `${(d.bailed / maxDomain) * 80}%` }} />
                </span>
                <span className="text-center">{d.label}</span>
                <span className="flex items-center gap-2">
                  <span aria-hidden className="h-4 rounded-r-[3px]" style={{ width: `${(d.finished / maxDomain) * 80}%`, background: "var(--ink)" }} />
                  <span className="tnum text-[0.8125rem] text-muted">{d.finished || ""}</span>
                </span>
              </li>
            ))}
            <li aria-hidden className="grid grid-cols-[1fr_6.5rem_1fr] gap-3 text-[0.8125rem] text-muted">
              <span className="text-right">Dropped</span>
              <span />
              <span>Finished</span>
            </li>
          </ul>
        )}
      </section>

      <section className="mt-12">
        <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-rule pb-2">
          <h2 className="text-[0.9375rem] font-medium">Sources</h2>
          <div className="flex items-center gap-3">
            <span className="meta tnum" data-testid="sync-status">
              {data.sync.running
                ? `${data.sync.sourcesDone} of ${data.sync.sourcesTotal} checked, ${data.sync.added} new`
                : data.lastRun
                  ? `${data.corpus.essays} essays from ${data.corpus.sources} sources, checked ${ago(data.lastRun.finishedAt ?? data.lastRun.startedAt)}`
                  : `${data.corpus.essays} essays from ${data.corpus.sources} sources`}
            </span>
            {canAdd && <button onClick={sync} disabled={data.sync.running} className="btn btn-quiet !min-h-10 !text-sm" data-testid="sync-now">
              {data.sync.running ? "Checking" : "Check for new essays"}
            </button>}
          </div>
        </div>
        {data.sync.running && data.sync.sourcesTotal > 0 && (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-rule">
            <div className="h-full bg-accent " style={{ width: `${(data.sync.sourcesDone / data.sync.sourcesTotal) * 100}%` }} />
          </div>
        )}

        {canAdd && <form onSubmit={add} className="mt-5 flex flex-col gap-2 sm:flex-row">
          <input value={url} onChange={(e) => setUrl(e.target.value)} type="url" inputMode="url" placeholder="Paste an article or RSS feed URL" className="field flex-1" aria-label="Article or feed URL" data-testid="add-url" />
          <button className="btn btn-primary" disabled={adding || !url.trim()} data-testid="add-submit">
            {adding ? "Reading it" : "Add to library"}
          </button>
        </form>}
        {result && (
          <p className={`mt-3 text-[0.9375rem] ${result.ok ? "text-ink-2" : "text-accent"}`} role="status" data-testid="add-result">
            {result.text}{" "}
            {result.href && (
              <Link href={result.href} className="underline underline-offset-4">
                Open it
              </Link>
            )}
          </p>
        )}

        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Search ${data.sources.length} sources`} aria-label="Search sources" className="field mt-8" />
        <ul className="mt-2 divide-y divide-rule">
          {sources.slice(0, needle || allSources ? undefined : 12).map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2" data-testid="source-row">
              <span className={`min-w-0 flex-1 basis-52 ${s.preference === "mute" ? "opacity-55" : ""}`}>
                <span className="block">{s.name}</span>
                <span className="tnum block text-[0.8125rem] text-muted">
                  {s.domainLabel}, {s.essays} essays
                  {s.opened > 0 && `, you finished ${s.finished} of ${s.opened}`}
                  {s.status === "error" && ", not answering"}
                </span>
              </span>
              <span className="flex gap-1 text-[0.875rem]">
                {(["boost", "mute"] as const).map((p) => (
                  <button key={p} onClick={() => setPref(s, p)} aria-pressed={s.preference === p} className="min-h-11 rounded-lg px-3 text-ink-2 hover:bg-surface aria-pressed:bg-ink aria-pressed:text-bg">
                    {p === "boost" ? "More" : "Mute"}
                  </button>
                ))}
                {s.removable && (
                  <button onClick={() => removeSource(s)} className="min-h-11 rounded-lg px-3 text-muted hover:text-accent">
                    Remove
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
        {!needle && !allSources && sources.length > 12 && (
          <button className="btn btn-quiet mt-4" onClick={() => setAllSources(true)}>
            Show all {sources.length} sources
          </button>
        )}
      </section>
    </div>
  );
}
