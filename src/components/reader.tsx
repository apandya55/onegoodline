"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccountPrompt } from "@/components/app-chrome";
import { Cover, CoverArt } from "@/components/cover-art";
import { DayDone, type Closed } from "@/components/day-done";
import { GuestNudge } from "@/components/guest-nudge";
import { LineMark } from "@/components/line-mark";
import { api, applyTheme, authClient, currentTheme, DEFAULT_PREFS, fetchSlate, guest, keepOffline, local, markGuestRead, type ReaderPrefs, type Theme } from "@/lib/client";
import type { Collision } from "@/lib/collisions";
import { coverStyle, inksOf } from "@/lib/cover";
import { byline, isClassic } from "@/lib/slate-client";
import { addDays, readerDay } from "@/lib/streak";
import type { EssayView } from "@/lib/essay-page";
import { applyMarks, offsetOf, paint, sentenceAt, sentenceBeside, sentenceInView, type Span } from "@/lib/highlight-dom";
import type { Card, Slate } from "@/lib/taste";

type Reaction = "forgettable" | "worth" | "sparked";
interface HighlightRow {
  id: number;
  quote: string;
  note: string | null;
  startOffset: number;
  endOffset: number;
}
interface NoteRow {
  id: number;
  body: string;
  kind: string;
  isPublic: boolean;
}
interface State {
  reaction: Reaction | null;
  bailed: boolean;
  saved: boolean;
  isPublic: boolean;
  maxScroll: number;
  anchorBlock: number | null;
  anchorOffset: number | null;
}
const EMPTY_STATE: State = { reaction: null, bailed: false, saved: false, isPublic: false, maxScroll: 0, anchorBlock: null, anchorOffset: null };

interface Pending {
  quote: string;
  startOffset: number;
  endOffset: number;
  prefix: string;
  suffix: string;
  x: number;
  y: number;
}

const REACTIONS: Array<{ key: Reaction; label: string; hint: string }> = [
  { key: "forgettable", label: "Forgettable", hint: "Fine, but it won't stay with me" },
  { key: "worth", label: "Worth reading", hint: "Glad I read it" },
  { key: "sparked", label: "Sparked an idea", hint: "It changed how I think about something" },
];

export function Reader({ essay, sharedNote, windowHint }: { essay: EssayView; sharedNote: { id: number; body: string; authorName: string; shelf: string | null } | null; windowHint: string | null }) {
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const signedIn = !!session?.user;
  const { requireAccount, me, setToday } = useAccountPrompt();
  const articleRef = useRef<HTMLDivElement>(null);
  const [prefs, setPrefs] = useState<ReaderPrefs>(DEFAULT_PREFS);
  const [showType, setShowType] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [highlights, setHighlights] = useState<HighlightRow[]>([]);
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [collisions, setCollisions] = useState<Collision[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [composer, setComposer] = useState<Pending | null>(null);
  const [keeping, setKeeping] = useState(false);
  const [span, setSpan] = useState<Span | null>(null);
  const [closed, setClosed] = useState<Closed | null>(null);
  const [draft, setDraft] = useState("");
  const [live, setLive] = useState<Collision[]>([]);
  const [progress, setProgress] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [spark, setSpark] = useState("");
  const [sparkPublic, setSparkPublic] = useState(false);
  const [next, setNext] = useState<Card | null>(null);
  const [busy, setBusy] = useState(false);
  const [pasted, setPasted] = useState("");
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const maxRef = useRef(0);
  const activeRef = useRef(0);
  const lastActivity = useRef(0);
  const anchorRef = useRef<{ block: number; offset: number } | null>(null);
  const restored = useRef(false);
  const win = windowHint ?? local.get<string>("window", "any");

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 3200);
  }, []);

  /* ── preferences ── */
  useEffect(() => void keepOffline([essay.id]), [essay.id]);

  useEffect(() => {
    setPrefs({ ...local.get<ReaderPrefs>("prefs", DEFAULT_PREFS), theme: currentTheme() });
  }, []);
  const updatePrefs = (patch: Partial<ReaderPrefs>) => {
    const p = { ...prefs, ...patch };
    setPrefs(p);
    local.set("prefs", p);
    applyTheme(p.theme);
    if (signedIn) void api("/api/settings", { method: "PUT", body: { reader: p } }).catch(() => undefined);
  };

  /* ── images that fail to load become a link to the original instead of a broken glyph ── */
  useEffect(() => {
    const root = articleRef.current;
    if (!root) return;
    const replace = (img: HTMLImageElement) => {
      if (!img.isConnected || img.dataset.failed) return;
      img.dataset.failed = "1";
      const a = document.createElement("a");
      a.className = "img-missing";
      a.href = img.currentSrc || img.src;
      a.target = "_blank";
      a.rel = "noopener noreferrer nofollow";
      a.dataset.label = `Image didn’t load${img.alt ? `: ${img.alt.slice(0, 120)}` : ""}. Open the original`;
      a.setAttribute("aria-label", a.dataset.label); // drawn by CSS: real text would shift highlight offsets
      img.replaceWith(a);
    };
    const onError = (e: Event) => {
      if (e.target instanceof HTMLImageElement) replace(e.target);
    };
    root.addEventListener("error", onError, true);
    root.querySelectorAll("img").forEach((img) => {
      if (img.complete && img.naturalWidth === 0 && img.src) replace(img);
    });
    return () => root.removeEventListener("error", onError, true);
  }, [essay.id]);

  /* ── load personal state ── */
  const loadState = useCallback(async () => {
    const r = await api<{ state: State | null; highlights: HighlightRow[]; notes: NoteRow[] }>(`/api/essays/${essay.id}`);
    setState(r.state);
    setHighlights(r.highlights);
    setNotes(r.notes);
    return r.state;
  }, [essay.id]);

  const loadCollisions = useCallback(async () => {
    if (!signedIn) return;
    const r = await api<{ collisions: Collision[] }>(`/api/essays/${essay.id}/collisions`);
    setCollisions(r.collisions);
  }, [essay.id, signedIn]);

  useEffect(() => {
    if (isPending) return;
    let cancelled = false;
    void (async () => {
      let saved: { block: number; offset: number } | null = local.get(`pos:${essay.id}`, null);
      if (signedIn) {
        await api("/api/interactions", { body: { action: "open", essayId: essay.id } }).catch(() => undefined);
        const s = await loadState().catch(() => null);
        if (s?.anchorBlock !== null && s?.anchorBlock !== undefined) saved = { block: s.anchorBlock, offset: s.anchorOffset ?? 0 };
        maxRef.current = Math.max(maxRef.current, s?.maxScroll ?? 0);
        void loadCollisions().catch(() => undefined);
      } else {
        markGuestRead(essay.id);
        const g = guest.record(essay.id, {});
        maxRef.current = Math.max(local.get(`max:${essay.id}`, 0), g.maxScroll);
        setState({ ...EMPTY_STATE, reaction: g.reaction, bailed: g.bailed, saved: g.saved, maxScroll: g.maxScroll });
      }
      if (cancelled || restored.current) return;
      restored.current = true;
      if (saved && saved.block > 0) {
        const el = articleRef.current?.querySelector<HTMLElement>(`[data-b="${saved.block}"]`);
        if (el) {
          const top = el.getBoundingClientRect().top + window.scrollY + el.offsetHeight * saved.offset - 96;
          window.scrollTo({ top, behavior: "instant" as ScrollBehavior });
          flash("Back where you left off");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [essay.id, isPending, signedIn, loadState, loadCollisions, flash]);

  /* ── highlights into the DOM ── */
  useEffect(() => {
    if (!articleRef.current || !essay.full) return;
    applyMarks(
      articleRef.current,
      highlights.map((h) => ({ id: h.id, startOffset: h.startOffset, endOffset: h.endOffset, quote: h.quote, noted: !!h.note })),
    );
  }, [highlights, essay.full]);

  /* ── progress, continuous depth, resume anchor ── */
  useEffect(() => {
    if (!essay.full) return; // scrolling past a preview isn't reading the essay
    let frame = 0;
    let lastSave = 0;
    const measure = (scrolled: boolean) => {
      frame = 0;
      const el = articleRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const depth = Math.max(0, Math.min(1, (window.innerHeight - rect.top) / Math.max(1, rect.height)));
      // "Continuous" depth: a jump to the end (End key, scrollbar drag) doesn't count as reading it.
      // Measured in screens, not percent, so short essays (mostly visible at once) still register.
      if (scrolled && (depth - maxRef.current) * rect.height <= window.innerHeight * 1.5) maxRef.current = Math.max(maxRef.current, depth);
      setProgress(depth);
      const blocks = el.querySelectorAll<HTMLElement>("[data-b]");
      for (const b of Array.from(blocks)) {
        const r = b.getBoundingClientRect();
        if (r.bottom > 96) {
          anchorRef.current = { block: Number(b.dataset.b), offset: Math.max(0, Math.min(1, (96 - r.top) / Math.max(1, r.height))) };
          break;
        }
      }
      const now = Date.now();
      if (now - lastSave > 600 && anchorRef.current) {
        lastSave = now;
        local.set(`pos:${essay.id}`, anchorRef.current);
        local.set(`max:${essay.id}`, maxRef.current);
      }
    };
    const onScroll = () => {
      lastActivity.current = Date.now();
      if (!frame) frame = requestAnimationFrame(() => measure(true));
    };
    measure(false);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [essay.id, essay.full]);

  /* ── active reading time: visible tab and activity within 30 s ── */
  useEffect(() => {
    const bump = () => (lastActivity.current = Date.now());
    const events = ["pointermove", "pointerdown", "keydown", "touchstart", "wheel"] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - lastActivity.current < 30_000) activeRef.current += 1;
    }, 1000);
    const flush = (beacon = false) => {
      if (!signedIn) {
        if (maxRef.current > 0) guest.record(essay.id, { maxScroll: Math.round(maxRef.current * 1000) / 1000 });
        return;
      }
      const payload = {
        action: "progress",
        essayId: essay.id,
        activeSecondsDelta: activeRef.current,
        maxScroll: Math.round(maxRef.current * 1000) / 1000,
        anchorBlock: anchorRef.current?.block ?? null,
        anchorOffset: anchorRef.current ? Math.round(anchorRef.current.offset * 1000) / 1000 : null,
      };
      activeRef.current = 0;
      if (beacon && navigator.sendBeacon) {
        navigator.sendBeacon("/api/interactions", new Blob([JSON.stringify(payload)], { type: "application/json" }));
      } else {
        void fetch("/api/interactions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), keepalive: true }).catch(() => undefined);
      }
    };
    const beat = window.setInterval(() => flush(), 15_000);
    const onHide = () => {
      if (document.visibilityState === "hidden") flush(true);
    };
    const onPageHide = () => flush(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      flush(true);
      events.forEach((e) => window.removeEventListener(e, bump));
      window.clearInterval(tick);
      window.clearInterval(beat);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [essay.id, signedIn]);

  /* ── selection toolbar ── */
  useEffect(() => {
    let timer = 0;
    const check = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const sel = window.getSelection();
        const root = articleRef.current;
        if (!sel || sel.isCollapsed || !root || sel.rangeCount === 0) return setPending(null);
        const range = sel.getRangeAt(0);
        if (!root.contains(range.commonAncestorContainer)) return setPending(null);
        const quote = sel.toString().replace(/\s+/g, " ").trim();
        if (quote.length < 3) return setPending(null);
        const start = offsetOf(root, range.startContainer, range.startOffset);
        const end = offsetOf(root, range.endContainer, range.endOffset);
        const full = root.textContent ?? "";
        const rect = range.getBoundingClientRect();
        setPending({
          quote: full.slice(start, end).trim() || quote,
          startOffset: start,
          endOffset: end,
          prefix: full.slice(Math.max(0, start - 32), start),
          suffix: full.slice(end, end + 32),
          x: Math.min(window.innerWidth - 120, Math.max(120, rect.left + rect.width / 2)),
          y: rect.top,
        });
      }, 120);
    };
    document.addEventListener("selectionchange", check);
    return () => {
      document.removeEventListener("selectionchange", check);
      window.clearTimeout(timer);
    };
  }, []);

  /* ── keep a line: tap a sentence, or move with the arrow keys ── */
  const toPending = (s: Span): Pending => {
    const full = articleRef.current?.textContent ?? "";
    return { quote: s.quote, startOffset: s.start, endOffset: s.end, prefix: full.slice(Math.max(0, s.start - 32), s.start), suffix: full.slice(s.end, s.end + 32), x: 0, y: 0 };
  };
  /** Visitors can keep one line before they need an account. */
  const mayKeep = () => !isPending && (signedIn || !guest.line() || requireAccount("keep more lines"));
  const startKeeping = () => {
    if (!mayKeep()) return;
    if (!essay.full) {
      pasteRef.current?.focus();
      return;
    }
    window.getSelection()?.removeAllRanges();
    setPending(null);
    setSpan(articleRef.current && sentenceInView(articleRef.current));
    setKeeping(true);
  };
  const stopKeeping = useCallback(() => {
    setKeeping(false);
    setSpan(null);
  }, []);
  useEffect(() => {
    if (articleRef.current) paint(articleRef.current, keeping ? span : null);
    return () => paint(null, null);
  }, [keeping, span, highlights]);

  const finish = (c: Closed | null, otherwise: string) => {
    if (c) {
      setToday(c.today);
      setClosed(c);
    } else flash(otherwise);
  };

  const saveHighlight = async (p: Pending, note: string | null) => {
    if (!mayKeep()) return;
    if (p.quote.length > 4000) return flash("Choose a shorter passage, up to 4,000 characters.");
    if (!signedIn) {
      const { id, title, author, domain, readMinutes, shape } = essay;
      const stored = guest.keepLine({ essay: { id, title, author, domain, readMinutes, shape }, quote: p.quote, note, startOffset: p.startOffset, endOffset: p.endOffset, prefix: p.prefix, suffix: p.suffix });
      if (!stored) return flash("Couldn’t keep this line. Allow storage in your browser and try again.");
      window.getSelection()?.removeAllRanges();
      setPending(null);
      setComposer(null);
      setDraft("");
      setPasted("");
      stopKeeping();
      const day = readerDay(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone);
      const seed = { id, title, domain, readMinutes, shape };
      setClosed({
        guest: true,
        touch: null,
        today: {
          day,
          kept: 1,
          run: { current: 1, longest: 1, rest: 0, nextRestIn: 6 },
          week: Array.from({ length: 7 }, (_, i) => ({ day: addDays(day, i - 6), state: i === 6 ? ("kept" as const) : ("missed" as const), essay: i === 6 ? seed : null })),
          line: { day, text: p.quote, note, essay: { id, title, author, domain } },
        },
      });
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ highlight: HighlightRow; closed: Closed | null }>("/api/highlights", {
        body: { essayId: essay.id, quote: p.quote, note, startOffset: p.startOffset, endOffset: p.endOffset, prefix: p.prefix, suffix: p.suffix },
      });
      setHighlights((h) => [...h, r.highlight].sort((a, b) => a.startOffset - b.startOffset));
      window.getSelection()?.removeAllRanges();
      setPending(null);
      setComposer(null);
      setDraft("");
      setPasted("");
      setLive([]);
      stopKeeping();
      finish(r.closed, note ? "Kept, with your note" : "Kept");
      void loadCollisions();
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  /* live collisions while writing a note */
  useEffect(() => {
    if (!composer || !signedIn || draft.trim().length < 12) {
      setLive([]);
      return;
    }
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      api<{ collisions: Collision[] }>("/api/collisions", { body: { text: `${composer.quote}\n${draft}`, essayId: essay.id }, signal: ctrl.signal })
        .then((r) => setLive(r.collisions))
        .catch(() => undefined);
    }, 600);
    return () => {
      ctrl.abort();
      window.clearTimeout(t);
    };
  }, [draft, composer, signedIn, essay.id]);

  /* ── actions ── */
  const swap = async () => {
    setBusy(true);
    try {
      let nextCard: Card | null = null;
      if (signedIn) {
        const r = await api<{ next: Card | null }>("/api/interactions", { body: { action: "bail", essayId: essay.id, window: win } });
        nextCard = r.next;
      } else {
        // Guests: the bailout is a real negative signal, kept on this device and sent with the next request.
        markGuestRead(essay.id);
        guest.record(essay.id, { bailed: true, reaction: null });
        const s = await fetchSlate<Slate>({ window: win, exclude: [essay.id], limit: 1, signedIn: false, readable: true });
        nextCard = s.items[0] ?? null;
      }
      if (nextCard) {
        local.set("swap-toast", "Swapped. Essays like that one will rank lower now.");
        router.replace(`/essays/${nextCard.id}?w=${win}`);
      } else {
        flash("Nothing else fits this window. Try another length.");
      }
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not swap");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const msg = local.get<string | null>("swap-toast", null);
    if (msg) {
      local.set("swap-toast", null);
      flash(msg);
    }
  }, [flash]);

  const react = async (reaction: Reaction) => {
    if (signedIn) {
      const r = await api<{ state: State }>("/api/interactions", { body: { action: "react", essayId: essay.id, reaction } });
      setState(r.state);
    } else {
      // Guests teach the engine too: the reaction stays in this browser and re-ranks the next pick now.
      const g = guest.record(essay.id, { reaction, bailed: false });
      setState((s) => ({ ...(s ?? EMPTY_STATE), reaction: g.reaction, bailed: false }));
    }
    flash(reaction === "sparked" ? "Noted. More like this is on its way." : reaction === "worth" ? "Noted as worth reading" : "Noted. Fewer like this.");
    const s = await fetchSlate<Slate>({ window: win, exclude: [essay.id], limit: 1, signedIn, readable: true }).catch(() => null);
    setNext(s?.items[0] ?? null);
  };

  const saveSpark = async () => {
    if (busy || !spark.trim() || !requireAccount("save ideas to your notes")) return;
    setBusy(true);
    try {
      const r = await api<{ note: NoteRow; closed: Closed | null }>("/api/notes", { body: { essayId: essay.id, body: spark.trim(), kind: "spark", isPublic: sparkPublic } });
      setNotes((n) => [r.note, ...n]);
      setSpark("");
      finish(r.closed, sparkPublic ? "Saved to your notes and your shelf" : "Saved to your notes");
      void loadCollisions().catch(() => undefined);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const attempt = (work: () => Promise<void>) => () => work().catch((e) => flash(e instanceof Error ? e.message : "That didn’t work. Try again."));

  const toggleShelf = attempt(async () => {
    const r = await api<{ state: State }>("/api/interactions", { body: { action: "shelf", essayId: essay.id, isPublic: !state?.isPublic } });
    setState(r.state);
    flash(!r.state.isPublic ? "Removed from your shelf" : me?.isPublicShelf ? "On your public shelf" : "Added. Publish your shelf in Account for others to see it.");
  });

  const toggleSaved = attempt(async () => {
    if (!requireAccount("save essays for later")) return;
    const r = await api<{ state: State }>("/api/interactions", { body: { action: "save", essayId: essay.id, saved: !state?.saved } });
    setState(r.state);
    flash(r.state.saved ? "Saved for later" : "Removed from saved");
  });

  const copyLink = async () => {
    const publicNote = notes.find((n) => n.isPublic);
    const url = `${window.location.origin}/essays/${essay.id}${publicNote ? `?note=${publicNote.id}` : ""}`;
    try {
      await navigator.clipboard.writeText(url);
      flash(publicNote ? "Link copied, with your public note" : "Link copied");
    } catch {
      flash(url);
    }
  };

  const jumpTo = (block: number) => {
    const el = articleRef.current?.querySelector<HTMLElement>(`[data-b="${block}"]`);
    if (!el) return;
    setDrawer(false);
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
  };

  /* ── keys ── */
  useEffect(() => {
    if (!showType) return;
    const close = (e: PointerEvent) => !(e.target as HTMLElement).closest("[data-type-menu]") && setShowType(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [showType]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open],[aria-modal="true"]')) return;
      if ((e.target as HTMLElement)?.closest("input,textarea")) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        if (composer) setComposer(null);
        else if (keeping) stopKeeping();
        else if (drawer) setDrawer(false);
        else if (showType) setShowType(false);
        else if (pending) {
          window.getSelection()?.removeAllRanges();
          setPending(null);
        } else router.push("/");
      } else if (keeping && span && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        const beside = articleRef.current && sentenceBeside(articleRef.current, span, e.key === "ArrowDown" ? 1 : -1);
        if (beside) setSpan(beside);
      } else if (keeping && span && e.key === "Enter" && !(e.target as HTMLElement)?.closest("button,a")) void saveHighlight(toPending(span), null);
      else if (e.key === "l" && !keeping) startKeeping();
      else if (e.key === "s") void toggleSaved();
      else if (e.key === "h" && pending) void saveHighlight(pending, null);
      else if (e.key === "n" && pending) setComposer(pending);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const minutesLeft = Math.max(0, Math.round(essay.readMinutes * (1 - progress)));
  const by = essay.author && essay.author !== essay.sourceName ? essay.author : null;
  const published = essay.publishedAt ? new Intl.DateTimeFormat("en", { ...(isClassic(essay) ? {} : { month: "long" as const }), year: "numeric", timeZone: "UTC" }).format(essay.publishedAt) : null;

  return (
    <div className="min-h-dvh">
      {/* top bar */}
      <div className="fixed inset-x-0 top-0 z-40 h-[3px] bg-transparent" aria-hidden>
        <div className="h-full origin-left bg-accent" style={{ transform: `scaleX(${progress})` }} />
      </div>
      <header data-type-menu className="sticky top-0 z-30 border-b border-rule bg-bg pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-2 px-3 sm:px-5">
          <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-2 hover:text-ink" aria-label="Back to today’s picks">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
              <path d="M12.5 4.5 7 10l5.5 5.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
          <p className={`min-w-0 flex-1 truncate text-[0.9375rem] font-medium transition-opacity ${progress > 0.04 ? "opacity-100" : "opacity-0"}`}>{essay.title}</p>
          <span className="meta tnum hidden shrink-0 sm:inline" data-testid="minutes-left">
            {!essay.full ? "Preview" : minutesLeft > 0 ? `${minutesLeft} min left` : "Finished"}
          </span>
          {signedIn && collisions.length > 0 && (
            <button onClick={() => setDrawer((d) => !d)} className="tnum min-h-11 shrink-0 rounded-lg px-3 text-sm text-ink-2 hover:text-ink" aria-expanded={drawer} data-testid="collisions-toggle">
              {collisions.length} {collisions.length === 1 ? "connection" : "connections"}
            </button>
          )}
          <button onClick={() => setShowType((s) => !s)} className="serif min-h-11 min-w-11 shrink-0 rounded-lg text-lg text-ink-2 hover:text-ink" aria-label="Text settings" aria-expanded={showType}>
            Aa
          </button>
        </div>
        {showType && (
          <div className="fade-in absolute right-3 top-14 z-40 w-[min(320px,calc(100vw-24px))] rounded-xl border border-rule-strong bg-raised p-4 sm:right-5">
            <p className="meta mb-2">Colours</p>
            <div className="grid grid-cols-3 gap-1.5">
              {(["light", "paper", "dark"] as Theme[]).map((t) => (
                <button key={t} onClick={() => updatePrefs({ theme: t })} className={`min-h-11 rounded-lg border text-sm capitalize ${prefs.theme === t ? "border-ink text-ink" : "border-rule text-ink-2"}`} aria-pressed={prefs.theme === t}>
                  {t === "paper" ? "Paper" : t === "dark" ? "Dark" : "Light"}
                </button>
              ))}
            </div>
            <p className="meta mb-2 mt-4">Type</p>
            <div className="grid grid-cols-2 gap-1.5">
              {(["serif", "sans"] as const).map((f) => (
                <button key={f} onClick={() => updatePrefs({ font: f })} className={`min-h-11 rounded-lg border ${f === "serif" ? "serif" : ""} ${prefs.font === f ? "border-ink text-ink" : "border-rule text-ink-2"}`} aria-pressed={prefs.font === f}>
                  {f === "serif" ? "Serif" : "Sans"}
                </button>
              ))}
            </div>
            <label className="meta mb-1 mt-4 flex justify-between">
              <span>Size</span>
              <span className="tnum">{prefs.size}px</span>
            </label>
            <input type="range" min={15} max={26} step={1} value={prefs.size} onChange={(e) => updatePrefs({ size: Number(e.target.value) })} className="h-11 w-full accent-[var(--accent)]" aria-label="Text size" />
          </div>
        )}
      </header>

      <div className="cover overflow-hidden" style={coverStyle(essay.domain)}>
        <div className="mx-auto max-w-[calc(65ch+2.5rem)] px-5 pb-3 pt-8 sm:pt-14">
          <p className="flex flex-wrap items-center gap-x-4 text-[0.9375rem] text-white/85">
            <span>{essay.domainLabel}</span>
            <span className="tnum">{essay.readMinutes} min</span>
            {published && <span>{published}</span>}
          </p>
          <h1 className="display mt-2 text-[2.4rem] sm:text-[3.5rem]" data-testid="essay-title">
            {essay.title}
          </h1>
          <p className="mt-3 text-[0.9375rem] text-white/85">
            {by ? `${by}, ` : ""}
            <a href={essay.url} target="_blank" rel="noopener noreferrer" className="underline decoration-white/40 underline-offset-4">
              {isClassic(essay) ? "from this edition" : essay.sourceName}
            </a>
          </p>
        </div>
        <div className={essay.full ? "[--h:170px] sm:[--h:260px]" : "[--h:110px] sm:[--h:200px]"}>
          <CoverArt seed={essay} />
        </div>
      </div>

      <div className="mx-auto max-w-[calc(65ch+2.5rem)] px-5 pb-40 pt-8 sm:pt-12">
        {sharedNote && (
          <aside data-testid="shared-note" className="mb-10 border-y border-rule py-5">
            <p className="meta">
              A note from {sharedNote.shelf ? <Link href={`/u/${sharedNote.shelf}`} className="underline decoration-rule-strong underline-offset-4">{sharedNote.authorName}</Link> : sharedNote.authorName}
            </p>
            <p className="serif mt-2 flex items-start gap-3 text-[1.15rem] leading-relaxed"><LineMark className="mt-2 h-3.5 w-auto shrink-0 text-accent" />{sharedNote.body}</p>
          </aside>
        )}

        {!essay.full && (
          <div data-testid="preview">
            <p className="serif text-[1.2rem] leading-[1.5] sm:text-[1.5rem] sm:leading-[1.55]">{essay.excerpt}</p>
            <a href={essay.url} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-lg mt-5 max-sm:w-full sm:mt-7" data-testid="read-original">
              Read the full essay
            </a>
            <p className="mt-3 text-[0.9375rem] text-ink-2">It opens in a new tab, on {new URL(essay.url).hostname.replace(/^www\./, "")}. Come back here to keep a line from it.</p>
            <form
              className="mt-10"
              onSubmit={(e) => {
                e.preventDefault();
                const quote = pasted.replace(/\s+/g, " ").trim();
                if (quote.length > 2) void saveHighlight({ quote, startOffset: 0, endOffset: quote.length, prefix: "", suffix: "", x: 0, y: 0 }, null);
              }}
            >
              <label htmlFor="paste" className="font-medium">
                Your line from it
              </label>
              <textarea id="paste" ref={pasteRef} value={pasted} onChange={(e) => setPasted(e.target.value)} rows={3} maxLength={600} placeholder="Paste or type the sentence" className="field serif mt-3 resize-none" data-testid="paste-input" />
              <button type="submit" className="btn btn-quiet mt-2" disabled={isPending || busy || pasted.trim().length < 3} data-testid="paste-save">
                Keep it
              </button>
            </form>
            {highlights.length > 0 && (
              <ul className="mt-6 space-y-3" data-testid="pasted-lines">
                {highlights.map((h) => (
                  <li key={h.id} className="serif border-l-2 border-accent py-1 pl-4 text-[1.0625rem]">
                    {h.quote}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {essay.full && essay.license?.terms && (
          <p className="mb-8 text-[0.875rem] text-muted" data-testid="terms">
            First published by{" "}
            <a href={essay.url} target="_blank" rel="noopener" className="link">
              {essay.sourceName}
            </a>{" "}
            under {essay.license.name}. To reuse it, see{" "}
            <a href={essay.license.terms} target="_blank" rel="noopener" className="link">
              their terms
            </a>
            .
          </p>
        )}

        <div
          ref={articleRef}
          hidden={!essay.full}
          className={`prose-reader ${keeping ? "keeping" : ""}`}
          data-font={prefs.font}
          style={{ ["--reader-size" as string]: `${prefs.size}px` }}
          dangerouslySetInnerHTML={{ __html: essay.contentHtml }}
          data-testid="article"
          onClick={(e) => {
            if (keeping) {
              e.preventDefault(); // links wait while a line is being chosen
              const s = sentenceAt(e.currentTarget, e.clientX, e.clientY);
              if (s) setSpan(s);
              return;
            }
            const m = (e.target as HTMLElement).closest("mark[data-hid]") as HTMLElement | null;
            const h = m && highlights.find((x) => x.id === Number(m.dataset.hid));
            if (h) flash(h.note ? `Your note: ${h.note}` : "You kept this");
          }}
        />

        {essay.full && essay.license && (
          <p className="mt-12 text-[0.875rem] text-muted" data-testid="license">
            {by ?? essay.sourceName},{" "}
            <a href={essay.url} target="_blank" rel="noopener" className="link">
              {essay.title}
            </a>
            .{" "}
            <a href={essay.license.url} target="_blank" rel="license noopener" className="link">
              {essay.license.name}
            </a>
            . Layout changed for reading here.
          </p>
        )}

        {/* end of essay */}
        <section className="mt-16 border-t border-rule pt-10" aria-label="After reading" data-testid="end">
          <h2 className="display text-[2rem]">How was it?</h2>
          <div className="mt-5 grid gap-2 sm:grid-cols-3">
            {REACTIONS.map((r) => (
              <button
                key={r.key}
                onClick={attempt(() => react(r.key))}
                aria-pressed={state?.reaction === r.key}
                data-testid={`react-${r.key}`}
                className={`min-h-[64px] rounded-lg border px-4 py-3 text-left transition-colors ${state?.reaction === r.key ? (r.key === "sparked" ? "border-accent bg-accent text-accent-ink" : "border-ink bg-ink text-bg") : "border-rule bg-raised hover:border-rule-strong"}`}
              >
                <span className="block font-medium">{r.label}</span>
                <span className={`block text-[0.8125rem] ${state?.reaction === r.key ? "opacity-80" : "text-muted"}`}>{r.hint}</span>
              </button>
            ))}
          </div>

          <form
            className="mt-8"
            onSubmit={(e) => {
              e.preventDefault();
              void saveSpark();
            }}
          >
            <label htmlFor="spark" className="font-medium">
              Or keep it in your own words
            </label>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input id="spark" value={spark} onChange={(e) => setSpark(e.target.value)} maxLength={400} placeholder="What did this make you think?" className="field flex-1" data-testid="spark-input" />
              <button type="submit" className="btn btn-primary" disabled={!spark.trim()} data-testid="spark-save">
                Save
              </button>
            </div>
            {signedIn && (
              <label className="mt-3 flex min-h-11 items-center gap-2 text-sm text-ink-2">
                <input type="checkbox" checked={sparkPublic} onChange={(e) => setSparkPublic(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" data-testid="spark-public" />
                Make this note public on my shelf
              </label>
            )}
          </form>

          {notes.length > 0 && (
            <ul className="mt-6 space-y-2">
              {notes.map((n) => (
                <li key={n.id} className="serif border-l-2 border-accent py-1 pl-4 text-[1rem]">
                  {n.body}
                  {n.isPublic && <span className="meta ml-2 font-sans">Public</span>}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-8 flex flex-wrap items-center gap-2">
            {signedIn && state?.reaction === "sparked" && (
              <button onClick={toggleShelf} className="btn btn-quiet" data-testid="shelf-toggle" aria-pressed={state.isPublic}>
                {state.isPublic ? "On your public shelf" : "Add to my public shelf"}
              </button>
            )}
            <button onClick={copyLink} className="btn btn-quiet" data-testid="copy-link">
              Copy link
            </button>
          </div>

          <GuestNudge className="mt-8" />

          {next && (
            <Link href={`/essays/${next.id}?w=${win}`} className="shelf-item mt-12 grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-5 border-t border-rule pt-8 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-8" data-testid="next-up">
              <Cover essay={next} />
              <span>
                <span className="block font-medium">{next.wildcard ? `Next, ${next.wildcard.toLowerCase()} for a change` : "Read this next"}</span>
                <span className="mt-1 block text-[0.9375rem] text-ink-2">
                  {byline(next)}, <span className="tnum">{next.readMinutes} min</span>
                </span>
                <span className="mt-3 flex items-start gap-2 text-[0.875rem] text-muted"><LineMark className="mt-[0.2rem] h-2.5 w-auto shrink-0 text-accent" />{next.reason}</span>
              </span>
            </Link>
          )}
        </section>
      </div>

      {/* bottom bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-bg pb-[env(safe-area-inset-bottom)]">
        {keeping ? (
          <div className="mx-auto max-w-[calc(65ch+2.5rem)] px-5 py-3" data-testid="keep-bar">
            <p className="text-[0.9375rem] text-ink-2" aria-live="polite">
              {span ? <span className="sr-only">Chosen: {span.quote}</span> : null}
              Tap the sentence worth keeping
              <span className="hidden sm:inline">, or move with the arrow keys</span>
            </p>
            <div className="mt-2.5 flex gap-2">
              <button className="btn btn-primary btn-lg flex-1" disabled={busy || !span} onClick={() => span && void saveHighlight(toPending(span), null)} data-testid="keep-save">
                Keep it
              </button>
              <button className="btn btn-quiet btn-lg !px-4" disabled={busy || !span} onClick={() => span && setComposer(toPending(span))} data-testid="keep-note">
                Add why
              </button>
              <button className="btn btn-plain btn-lg !px-3" onClick={stopKeeping} data-testid="keep-cancel">
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-[calc(65ch+2.5rem)] items-center gap-2 px-5 py-2.5">
            <button onClick={startKeeping} disabled={isPending} className={`btn btn-lg flex-1 ${essay.full ? "btn-primary" : "btn-quiet"}`} data-testid="keep-line">
              {essay.full ? "Keep a line" : "Paste a line"}
            </button>
            <button onClick={toggleSaved} className="btn btn-plain !px-3" aria-pressed={state?.saved ?? false}>
              {state?.saved ? "Saved" : "Save"}
            </button>
            <button onClick={swap} disabled={busy} className="btn btn-plain !px-3" data-testid="bailout" aria-label="Not for me, swap it">
              Swap
            </button>
          </div>
        )}
      </div>

      {/* selection toolbar */}
      {pending && !composer && !keeping && (
        <div
          className="fade-in fixed z-50 flex items-center gap-0.5 rounded-xl bg-ink p-1 text-bg pointer-coarse:!bottom-[calc(5.5rem+env(safe-area-inset-bottom))] pointer-coarse:!left-1/2 pointer-coarse:!top-auto pointer-coarse:-translate-x-1/2 pointer-fine:-translate-x-1/2 pointer-fine:-translate-y-full"
          style={{ left: pending.x, top: Math.max(64, pending.y - 10) }}
          role="toolbar"
          aria-label="Keep this line"
          data-testid="selection-toolbar"
          onMouseDown={(e) => e.preventDefault()}
        >
          <button className="min-h-11 rounded-lg px-4 text-sm font-medium hover:opacity-75" onClick={() => saveHighlight(pending, null)} data-testid="highlight">
            Keep
          </button>
          <button
            className="min-h-11 rounded-lg px-4 text-sm font-medium hover:opacity-75"
            onClick={() => {
              if (mayKeep()) setComposer(pending);
            }}
            data-testid="highlight-note"
          >
            Keep and add why
          </button>
        </div>
      )}

      {/* note composer */}
      {composer && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/25 sm:items-center" onClick={() => setComposer(null)}>
          <form
            role="dialog"
            aria-label="Add why it stuck"
            className="sheet-enter w-full max-w-lg rounded-t-[20px] border border-rule bg-raised p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-[20px]"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void saveHighlight(composer, draft.trim() || null);
            }}
          >
            <blockquote className="serif max-h-40 overflow-y-auto overscroll-contain border-l-[3px] pl-4 text-[1.0625rem] leading-relaxed" style={{ borderColor: inksOf(essay.domain).dot }}>{composer.quote}</blockquote>
            <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} aria-label="Why it stuck" placeholder="Why did it stick?" className="field mt-4 resize-none" data-testid="note-input" />
            {live.length > 0 && (
              <div className="mt-3 rounded-lg bg-surface p-3" data-testid="live-collisions">
                <p className="meta">Runs into</p>
                <ul className="mt-1 space-y-1.5">
                  {live.slice(0, 3).map((c) => (
                    <li key={`${c.kind}${c.id}`} className="text-[0.875rem] text-ink-2">
                      “{c.text.slice(0, 110)}{c.text.length > 110 ? "…" : ""}” <span className="text-muted">from {c.essayTitle ?? "a note"}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn text-muted" onClick={() => setComposer(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy} data-testid="note-save">
                Keep it
              </button>
            </div>
          </form>
        </div>
      )}

      {/* collisions drawer */}
      {drawer && (
        <div className="fixed inset-0 z-40 bg-black/20" onClick={() => setDrawer(false)}>
          <aside
            className="sheet-enter absolute inset-x-0 bottom-0 max-h-[75dvh] overflow-y-auto overscroll-contain rounded-t-xl border border-rule bg-raised p-5 sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[400px] sm:rounded-none sm:border-y-0 sm:border-r-0"
            onClick={(e) => e.stopPropagation()}
            aria-label="Connections"
            data-testid="collisions-drawer"
          >
            <div className="flex items-baseline justify-between">
              <h2 className="display text-[1.8rem]">Connections</h2>
              <button className="min-h-11 px-2 text-sm text-muted hover:text-ink" onClick={() => setDrawer(false)}>
                Close
              </button>
            </div>
            <p className="mt-1 text-[0.875rem] text-ink-2">Things you kept from other essays that this one runs into.</p>
            {collisions.length === 0 ? (
              <p className="mt-8 text-[0.9375rem] text-muted">Nothing connects yet. Your thoughts show up here once you have highlights or notes from a few other essays.</p>
            ) : (
              <ul className="mt-5 divide-y divide-rule">
                {collisions.map((c) => (
                  <li key={`${c.kind}${c.id}`} className="py-4">
                    <p className="serif text-[1.02rem] leading-relaxed">“{c.text.slice(0, 240)}{c.text.length > 240 ? "…" : ""}”</p>
                    {c.note && <p className="mt-1 text-[0.875rem] text-ink-2">{c.note}</p>}
                    <p className="meta mt-2">
                      {c.kind === "highlight" ? "Your highlight" : "Your note"} from{" "}
                      {c.essayId ? (
                        <Link href={`/essays/${c.essayId}`} className="underline decoration-rule-strong underline-offset-4">
                          {c.essayTitle}
                        </Link>
                      ) : (
                        "a loose note"
                      )}, <span className="tnum">{Math.round(c.score * 100)}% overlap</span>
                    </p>
                    {c.passage && (
                      <button className="mt-2 min-h-11 text-left text-[0.8125rem] text-accent hover:underline" onClick={() => jumpTo(c.passage!.blockStart)}>
                        Show where it lands in this essay
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </div>
      )}

      <DayDone closed={closed} onClose={() => setClosed(null)} />

      {toast && (
        <div className="fade-in fixed inset-x-0 bottom-28 z-50 flex justify-center px-4" role="status" aria-live="polite">
          <p className="max-w-md rounded-lg bg-ink px-4 py-2.5 text-center text-sm text-bg" data-testid="toast">
            {toast}
          </p>
        </div>
      )}
    </div>
  );
}
