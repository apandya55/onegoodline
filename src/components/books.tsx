"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useChrome } from "@/components/app-chrome";
import { BookCover } from "@/components/book-cover";
import type { Brief } from "@/db/schema";
import { STARTER_BOOKS } from "@/lib/book-shelf";
import type { Book } from "@/lib/books";
import { api } from "@/lib/client";

const GOALS = ["The main ideas, and whether to read it all", "Things I can use this week", "How it holds up, and what critics say", "Enough to argue about it well"];

function Ask({ book, onBack }: { book: Book; onBack: () => void }) {
  const router = useRouter();
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ brief: Brief }>("/api/briefs", { body: { bookKey: book.key, goal: goal.trim() } });
      router.push(`/books/${r.brief.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn’t start. Try again.");
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="grid gap-8 sm:grid-cols-[11rem_1fr]">
      <BookCover {...book} className="h-64 w-44" />
      <div>
        <h1 className="display text-[2.2rem] sm:text-[2.8rem]">{book.title}</h1>
        <p className="mt-2 text-ink-2">
          {book.author}
          {book.year ? `, ${book.year}` : ""}
        </p>
        <label className="mt-8 block">
          <span className="font-medium">What do you want from this book?</span>
          <textarea value={goal} onChange={(e) => setGoal(e.target.value)} rows={3} maxLength={600} autoFocus className="field mt-2 resize-y" placeholder="I’m starting a project with two friends and want to plan it better" data-testid="goal" />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          {GOALS.map((g) => (
            <button key={g} type="button" onClick={() => setGoal(g)} className="min-h-11 rounded-lg border border-rule px-3 text-left text-[0.875rem] text-ink-2 hover:border-rule-strong hover:text-ink">
              {g}
            </button>
          ))}
        </div>
        {error && (
          <p className="mt-4 text-[0.9375rem] text-accent" role="alert">
            {error}
          </p>
        )}
        <div className="mt-6 flex gap-2">
          <button className="btn btn-primary" disabled={busy} data-testid="write-brief">
            {busy ? "Starting" : "Write my brief"}
          </button>
          <button type="button" className="btn btn-plain" onClick={onBack}>
            Pick another book
          </button>
        </div>
      </div>
    </form>
  );
}

export function Books() {
  const { me, briefs } = useChrome();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [found, setFound] = useState<Book[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [book, setBook] = useState<Book | null>(null);
  const [mine, setMine] = useState<Brief[]>([]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (me) void api<{ briefs: Brief[] }>("/api/briefs").then((r) => setMine(r.briefs)).catch(() => undefined);
  }, [me]);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 3 || !me) return setFound(null);
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      setError(null);
      api<{ books: Book[] }>(`/api/books?q=${encodeURIComponent(query)}`, { signal: ctrl.signal })
        .then((r) => setFound(r.books))
        .catch((e) => !ctrl.signal.aborted && setError(e instanceof Error ? e.message : "Search didn’t work. Try again."));
    }, 450);
    return () => {
      ctrl.abort();
      window.clearTimeout(t);
    };
  }, [q, me]);

  if (!me?.aiBooks)
    return (
      <div className="mx-auto max-w-xl px-5 pt-14">
        <h1 className="display text-[2.4rem]">Book briefs are off</h1>
        <p className="mt-3 text-ink-2">{briefs ? "Turn them on in your account. They are written by AI, and everything else in One Good Line is written by people, so it’s your choice." : me ? "This site isn’t set up to write them." : "Sign in to use them."}</p>
        <Link href={me ? "/account" : "/signin?next=/books"} className="btn btn-primary mt-6">
          {me ? "Open account" : "Sign in"}
        </Link>
      </div>
    );
  if (book)
    return (
      <div className="mx-auto max-w-4xl px-5 pt-6 sm:pt-10">
        <Ask book={book} onBack={() => setBook(null)} />
      </div>
    );

  return (
    <div className="mx-auto max-w-4xl px-5 pt-6 sm:pt-10">
      <h1 className="display text-[2.15rem] sm:text-[2.8rem]">Books</h1>
      <p className="mt-2 max-w-prose text-ink-2">Choose a book and say what you want from it. AI writes you a brief; it can be wrong, so treat it as a guide to the book and not the book.</p>
      <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Title or author" aria-label="Find a book" className="field mt-6" data-testid="book-search" />
      {error && (
        <p className="mt-3 text-[0.9375rem] text-accent" role="alert">
          {error}
        </p>
      )}
      {found && (
        <ul className="mt-4 divide-y divide-rule border-y border-rule">
          {found.length === 0 && <li className="py-4 text-ink-2">No book by that name. Check the spelling, or add the author.</li>}
          {found.map((b) => (
            <li key={b.key}>
              <button onClick={() => setBook(b)} className="flex w-full items-center gap-4 py-3 text-left hover:text-accent" data-testid="book-result">
                <BookCover {...b} className="h-16 w-11 [&>*]:hidden" />
                <span className="min-w-0">
                  <span className="serif block text-[1.05rem] leading-snug">{b.title}</span>
                  <span className="tnum block text-[0.875rem] text-muted">
                    {b.author}
                    {b.year ? `, ${b.year}` : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {mine.length > 0 && !found && (
        <section className="mt-10">
          <h2 className="border-b border-ink pb-2 text-[0.9375rem] font-medium">Your briefs</h2>
          <ul className="divide-y divide-rule">
            {mine.map((b) => (
              <li key={b.id}>
                <Link href={`/books/${b.id}`} className="flex items-center gap-4 py-4 hover:text-accent" data-testid="brief-item">
                  <BookCover title={b.title} author={b.author} coverId={b.coverId} className="h-16 w-11 [&>*]:hidden" />
                  <span className="min-w-0">
                    <span className="serif block text-[1.1rem] leading-snug">{b.title}</span>
                    <span className="block truncate text-[0.875rem] text-muted">{b.status === "failed" ? "Didn’t finish" : b.status === "writing" ? "Being written" : b.goal || b.author}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!found && (
        <section className="mt-10">
          <h2 className="border-b border-ink pb-2 text-[0.9375rem] font-medium">Widely read places to start</h2>
          <ul className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-5 gap-y-8">
            {STARTER_BOOKS.map(([title, author, domain]) => (
              <li key={title}>
                <button
                  onClick={() => {
                    setQ(`${title} ${author}`);
                    window.scrollTo({ top: 0 });
                    input.current?.focus();
                  }}
                  className="block w-full text-left"
                  aria-label={`${title}, ${author}`}
                >
                  <BookCover title={title} author={author} domain={domain} className="aspect-[2/3] w-full [&>.display]:text-[1.2rem] [&>:last-child]:text-[0.75rem]" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function BriefView({ id }: { id: number }) {
  const router = useRouter();
  const [brief, setBrief] = useState<Brief | null>(null);
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState("");
  const [kept, setKept] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    let timer = 0;
    const poll = async () => {
      const r = await api<{ brief: Brief }>(`/api/briefs/${id}`).catch(() => null);
      if (stop) return;
      if (!r) return setMissing(true);
      setBrief(r.brief);
      if (r.brief.status === "writing") timer = window.setTimeout(() => void poll(), 2500);
    };
    void poll();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [id]);

  if (missing)
    return (
      <div className="mx-auto max-w-xl px-5 pt-14">
        <h1 className="display text-[2.4rem]">That brief isn’t here</h1>
        <Link href="/books" className="btn btn-primary mt-6">
          Back to books
        </Link>
      </div>
    );
  if (!brief) return <div className="min-h-dvh" />;
  const c = brief.content;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/api/notes", { body: { essayId: null, briefId: brief.id, body: note.trim(), kind: "note" } });
      setKept("Saved to your notes. It will come back to you in a few days.");
      setNote("");
    } catch (err) {
      setKept(err instanceof Error ? err.message : "That didn’t save. Try again.");
    }
  };

  return (
    <article className="mx-auto max-w-[44rem] px-5 pt-6 sm:pt-10" data-testid="brief" data-status={brief.status}>
      <header className="flex gap-6">
        <BookCover title={brief.title} author={brief.author} coverId={brief.coverId} className="h-40 w-28" />
        <div className="min-w-0">
          <h1 className="display text-[2.1rem] sm:text-[2.8rem]">{brief.title}</h1>
          <p className="mt-2 text-ink-2">
            {brief.author}
            {brief.year ? `, ${brief.year}` : ""}
          </p>
        </div>
      </header>
      <p className="mt-6 border-y border-rule py-3 text-[0.875rem] text-ink-2" data-testid="ai-label">
        Written by AI ({brief.model}), not by the author.
        {c && (c.confidence === "high" ? " It can still be wrong: check anything you plan to rely on." : c.confidence === "medium" ? " The AI knows this book only partly, so check the details." : " The AI says it does not know this book well. Treat this as a rough sketch.")}
        {brief.goal && <span className="mt-1 block">You asked for: {brief.goal}</span>}
      </p>

      {brief.status === "writing" && (
        <p className="serif py-16 text-[1.2rem] text-ink-2" role="status">
          Writing your brief. It usually takes under a minute, and you can leave this page.
        </p>
      )}
      {brief.status === "failed" && (
        <div className="py-12">
          <p className="serif text-[1.2rem] text-ink-2">This one didn’t get written. It doesn’t count towards your daily limit.</p>
          <Link href={`/books?q=${encodeURIComponent(`${brief.title} ${brief.author}`)}`} className="btn btn-primary mt-5">
            Try again
          </Link>
        </div>
      )}

      {c && brief.status === "ready" && (
        <div className="serif text-[1.08rem] leading-[1.7]">
          <p className="mt-8 text-[1.35rem] leading-snug">{c.oneLine}</p>
          <p className="mt-6 whitespace-pre-line">{c.argument}</p>
          <h2 className="display mt-12 text-[1.8rem]">The ideas that matter for you</h2>
          {c.ideas.map((i) => (
            <section key={i.title} className="mt-7">
              <h3 className="font-semibold">{i.title}</h3>
              <p className="mt-1.5">{i.body}</p>
              {i.example && <p className="mt-2 text-ink-2">For example: {i.example}</p>}
            </section>
          ))}
          {c.forYou.length > 0 && (
            <>
              <h2 className="display mt-12 text-[1.8rem]">What to do with it</h2>
              <ul className="mt-4 list-disc space-y-2 pl-5 marker:text-accent">
                {c.forYou.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
          <h2 className="display mt-12 text-[1.8rem]">Where critics push back</h2>
          <p className="mt-4 whitespace-pre-line">{c.critics}</p>
          <h2 className="display mt-12 text-[1.8rem]">Should you read the book?</h2>
          <p className="mt-4 whitespace-pre-line">{c.readInstead}</p>
          <h2 className="display mt-12 text-[1.8rem]">Check yourself</h2>
          <ol className="mt-4 list-decimal space-y-2 pl-5 marker:text-muted">
            {c.questions.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ol>
          <form onSubmit={save} className="mt-12 border-t border-rule pt-8 font-sans">
            <label htmlFor="takeaway" className="font-medium">
              What will you keep from this?
            </label>
            <textarea id="takeaway" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} className="field mt-2 resize-y" placeholder="One line, in your own words" data-testid="takeaway" />
            <div className="mt-2 flex items-center justify-between gap-4">
              <p className="text-[0.875rem] text-ink-2" role="status">
                {kept}
              </p>
              <button className="btn btn-primary shrink-0" disabled={!note.trim()}>
                Save note
              </button>
            </div>
          </form>
        </div>
      )}
      {brief.status !== "writing" && (
        <button
          className="btn btn-plain -ml-2 mt-10"
          onClick={async () => {
            if (!window.confirm("Delete this brief? Notes you saved from it are kept.")) return;
            await api(`/api/briefs/${brief.id}`, { method: "DELETE" }).catch(() => undefined);
            router.replace("/books");
          }}
        >
          Delete brief
        </button>
      )}
    </article>
  );
}
