"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { LineMark } from "@/components/line-mark";
import { Segmented } from "@/components/segmented";
import { api, authClient } from "@/lib/client";
import type { Collision, EssayMatch } from "@/lib/collisions";
import type { VaultGroup, VaultItem } from "@/lib/ideas";

interface Connections {
  ideas: Collision[];
  essays: EssayMatch[];
}

/** An atomic thought with no essay attached, connected on save to past ideas and the whole corpus. */
function QuickSpark({ onSaved }: { onSaved: () => void }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ text: string; connections: Connections } | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    try {
      const r = await api<{ note: { body: string }; connections: Connections }>("/api/notes", { body: { essayId: null, body: body.trim(), kind: "note" } });
      setResult({ text: r.note.body, connections: r.connections });
      setBody("");
      setError(null);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save that");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-6" aria-label="Write a note">
      <form onSubmit={save}>
        <label htmlFor="quick-spark" className="font-medium">
          Write a note
        </label>
        <p className="text-[0.875rem] text-muted">It’s checked against your past notes and every essay in the library, so you see what it connects to.</p>
        <textarea
          id="quick-spark"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder="Cities are the original compounding machine"
          className="field mt-3 min-h-[4.5rem] resize-y py-2.5"
          data-testid="quick-spark"
        />
        {error && <p className="mt-2 text-sm text-accent" role="alert">{error}</p>}
        <div className="mt-2 flex justify-end">
          <button className="btn btn-primary" disabled={busy || !body.trim()} data-testid="quick-spark-save">
            {busy ? "Connecting" : "Save and connect"}
          </button>
        </div>
      </form>
      {result && (
        <div className="fade-in mt-4 border-t border-rule pt-4" data-testid="quick-spark-connections">
          <p className="text-[0.875rem] text-muted">Saved: {result.text.length > 80 ? `${result.text.slice(0, 80)}…` : result.text}</p>
          {result.connections.essays.length === 0 && result.connections.ideas.length === 0 ? (
            <p className="mt-2 text-[0.9375rem] text-ink-2">Nothing in the library sits close to this yet. That can be a good sign.</p>
          ) : (
            <>
              {result.connections.essays.length > 0 && (
                <>
                  <p className="mt-3 text-[0.875rem] font-medium text-ink-2">Essays it connects to</p>
                  <ul className="mt-1">
                    {result.connections.essays.map((e) => (
                      <li key={e.id}>
                        <Link href={`/essays/${e.id}`} className="flex min-h-11 items-baseline justify-between gap-3 py-1 hover:text-accent" data-testid="spark-essay-match">
                          <span className="serif min-w-0">{e.title}</span>
                          <span className="meta tnum shrink-0">
                            {Math.round(e.score * 100)}% overlap
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {result.connections.ideas.length > 0 && (
                <>
                  <p className="mt-3 text-[0.875rem] font-medium text-ink-2">Collides with your earlier thoughts</p>
                  <ul className="mt-1 space-y-1.5">
                    {result.connections.ideas.map((c) => (
                      <li key={`${c.kind}${c.id}`} className="text-[0.9375rem] text-ink-2">
                        “{c.text}” <span className="text-muted">{c.essayTitle}</span> <span className="meta tnum">{Math.round(c.score * 100)}% overlap</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function SignInWall({ what }: { what: string }) {
  return (
    <div className="mx-auto max-w-xl px-5 pt-16">
      <h1 className="display text-[2.4rem]">{what}</h1>
      <p className="mt-3 text-ink-2">Highlights and notes live here once you have an account. Reading stays open to everyone.</p>
      <div className="mt-6 flex gap-2">
        <Link href="/signup?next=/notes" className="btn btn-primary">
          Create an account
        </Link>
        <Link href="/signin?next=/notes" className="btn btn-quiet">
          Sign in
        </Link>
      </div>
    </div>
  );
}

export function Vault() {
  const { data: session, isPending } = authClient.useSession();
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<"recent" | "concept">("recent");
  const [data, setData] = useState<{ total: number; groups: VaultGroup[] } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async (query: string, g: "recent" | "concept", signal?: AbortSignal) => {
    const r = await api<{ total: number; groups: VaultGroup[] }>(`/api/notes?group=${g}${query ? `&q=${encodeURIComponent(query)}` : ""}`, { signal });
    setData(r);
  }, []);

  useEffect(() => {
    if (!session?.user) return;
    const ctrl = new AbortController();
    const t = window.setTimeout(() => void load(q.trim(), group, ctrl.signal).catch(() => undefined), q ? 300 : 0);
    return () => {
      ctrl.abort();
      window.clearTimeout(t);
    };
  }, [q, group, session?.user, load]);

  if (isPending) return <div className="min-h-dvh" />;
  if (!session?.user) return <SignInWall what="Your notes" />;

  const togglePublic = async (item: VaultItem) => {
    await api(`/api/notes/${item.id}`, { method: "PATCH", body: { isPublic: !item.isPublic } });
    await load(q.trim(), group);
  };
  const remove = async (item: VaultItem) => {
    if (!window.confirm(`Delete this ${item.kind}? This can’t be undone.`)) return;
    await api(`/api/${item.kind === "note" ? "notes" : "highlights"}/${item.id}`, { method: "DELETE" });
    await load(q.trim(), group);
  };
  const copy = async (item: VaultItem) => {
    if (!item.essay) return;
    const url = `${window.location.origin}/essays/${item.essay.id}${item.kind === "note" && item.isPublic ? `?note=${item.id}` : ""}`;
    await navigator.clipboard.writeText(url).catch(() => undefined);
    setToast(item.kind === "note" && !item.isPublic ? "Link copied (the note stays private)" : "Link copied");
    window.setTimeout(() => setToast(null), 2600);
  };

  return (
    <div className="mx-auto max-w-3xl px-5 pt-6 sm:pt-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="display text-[2.15rem] sm:text-[2.8rem]">Notes</h1>
          <p className="tnum mt-1 min-h-6 text-ink-2">{data && data.total > 0 ? `${data.total} kept` : ""}</p>
        </div>
        <div className="flex gap-2">
          <a href="/api/export?format=md" className="btn btn-quiet !min-h-10 !text-sm" data-testid="export-md" download>
            Export Markdown
          </a>
          <a href="/api/export?format=zip" className="btn btn-quiet !min-h-10 !text-sm" download>
            Obsidian ZIP
          </a>
        </div>
      </div>

      <QuickSpark onSaved={() => void load(q.trim(), group)} />

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by meaning or words" className="field flex-1" aria-label="Search the vault" data-testid="vault-search" />
        <Segmented label="Group by" options={[{ key: "recent", label: "Recent" }, { key: "concept", label: "By field" }]} value={group} onChange={setGroup} />
      </div>

      {data && data.total === 0 && (
        <div className="mt-14 max-w-md" data-testid="vault-empty">
          <p className="serif text-[1.3rem]">Nothing kept yet</p>
          <p className="mt-2 text-ink-2">Select any sentence while reading to highlight it, or answer “What did this spark?” at the end of an essay. Everything lands here, linked to related thoughts from other essays.</p>
          <Link href="/" className="btn btn-primary mt-6">
            Find something to read
          </Link>
        </div>
      )}
      {data && data.total > 0 && data.groups.length === 0 && <p className="mt-10 text-ink-2">Nothing matches “{q}”.</p>}

      {data?.groups.map((g) => (
        <section key={g.key} className="mt-10">
          <h2 className="border-b border-ink pb-2 text-[0.9375rem] font-medium">{g.label}</h2>
          <ul className="divide-y divide-rule">
            {g.items.map((item) => (
              <li key={`${item.kind}${item.id}`} className="py-5" data-testid="vault-item">
                {item.kind === "highlight" ? (
                  <blockquote className="serif text-[1.08rem] leading-relaxed"><mark className="bg-[var(--mark)] text-inherit [box-decoration-break:clone]">{item.text}</mark></blockquote>
                ) : (
                  <p className="serif text-[1.08rem] leading-relaxed">{item.text}</p>
                )}
                {item.note && <p className="mt-2 text-[0.9375rem] text-ink-2">{item.note}</p>}
                <p className="meta mt-2">
                  {item.kind === "highlight" ? "Highlight" : "Note"}
                  {item.essay && (
                    <>
                      {" from "}
                      <Link href={`/essays/${item.essay.id}`} className="underline decoration-rule-strong underline-offset-4 hover:text-ink">
                        {item.essay.title}
                      </Link>
                    </>
                  )}
                  {", "}
                  <span className="tnum">{new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(item.createdAt)}</span>
                  {item.isPublic && ", public"}
                </p>
                {item.links.length > 0 && (
                  <div className="mt-3 space-y-1">
                    {item.links.map((l) => (
                      <p key={`${l.kind}${l.id}`} className="flex items-start gap-2 text-[0.875rem] text-ink-2">
                        <LineMark className="mt-1.5 h-2.5 w-auto shrink-0 text-wild" />
                        <span>
                          {l.text} {l.essayTitle && <span className="text-muted">{l.essayTitle}</span>}
                        </span>
                      </p>
                    ))}
                  </div>
                )}
                <div className="mt-2 flex flex-wrap gap-x-1 text-[0.8125rem]">
                  {item.essay && (
                    <button className="min-h-11 px-2 text-muted hover:text-ink" onClick={() => copy(item)}>
                      Copy link
                    </button>
                  )}
                  {item.kind === "note" && (
                    <button className="min-h-11 px-2 text-muted hover:text-ink" onClick={() => togglePublic(item)} data-testid="toggle-public">
                      {item.isPublic ? "Make private" : "Make public"}
                    </button>
                  )}
                  <button className="min-h-11 px-2 text-muted hover:text-accent" onClick={() => remove(item)}>
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {toast && (
        <p className="fade-in fixed inset-x-0 bottom-20 z-50 mx-auto w-fit rounded-lg bg-ink px-4 py-2.5 text-sm text-bg" role="status">
          {toast}
        </p>
      )}
    </div>
  );
}
