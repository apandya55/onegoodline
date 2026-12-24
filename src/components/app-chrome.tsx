"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AddUrlDialog } from "@/components/add-url";
import { Logo } from "@/components/line-mark";
import { SearchDialog } from "@/components/search-dialog";
import { api, applyTheme, authClient, currentTheme, local, mergeGuestIntoAccount, type ReaderPrefs } from "@/lib/client";
import type { Today } from "@/lib/day";
import type { DomainKey } from "@/lib/domains";
import type { ProviderId } from "@/lib/providers";

export interface Me {
  name: string;
  email: string;
  handle: string;
  bio: string | null;
  isPublicShelf: boolean;
  owner: boolean;
  hasPassword: boolean;
  /** Google and GitHub, where this site offers them or this reader already uses them. */
  providers: Array<{ id: ProviderId; connected: boolean }>;
  /** This reader turned book briefs on, and the site can write them. */
  aiBooks: boolean;
}

interface ChromeCtx {
  /** Ask a guest to join before doing `why`. Returns true if already signed in. */
  requireAccount: (why: string) => boolean;
  openSearch: (domain?: DomainKey | null) => void;
  me: Me | null;
  /** Whether this site can write book briefs at all. */
  briefs: boolean;
  /** Whether this reader can add essays and sources here. */
  canAdd: boolean;
  reloadMe: () => Promise<void>;
  /** The run, the week and today's line. Null for guests and until it loads. */
  today: Today | null;
  setToday: (t: Today) => void;
  /** False until the server has said who this is and what they can do. */
  known: boolean;
  /** For an address with nothing behind it: brings back the header and tabs that essays go without. */
  setMissing: (missing: boolean) => void;
}
const Ctx = createContext<ChromeCtx>({ requireAccount: () => false, openSearch: () => undefined, me: null, briefs: false, canAdd: false, reloadMe: async () => undefined, today: null, setToday: () => undefined, known: false, setMissing: () => undefined });
export const useChrome = () => useContext(Ctx);
export const useAccountPrompt = useChrome;

type IconName = "today" | "line" | "library" | "you" | "search" | "add";
const ICONS: Record<IconName, React.ReactNode> = {
  today: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
      <path d="M3.5 12c3.500 0 3.500-3 7-3s3 6 6 6 2-3 4-3" />
    </>
  ),
  line: <path d="M2.500 12c3.200 0 3.200-6 6.300-6s3.100 12 6.300 12 3.100-6 6.400-6" />,
  library: <path d="M5 4.500v15M9.500 4.500v15M14 5l5 14" />,
  you: (
    <>
      <circle cx="12" cy="8.500" r="4" />
      <path d="M4.500 20c1-3.700 4-5.500 7.500-5.500s6.500 1.800 7.500 5.500" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.500" />
      <path d="m16 16 4.500 4.500" />
    </>
  ),
  add: <path d="M12 5v14M5 12h14" />,
};
function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

export function Wordmark() {
  return (
    <Link href="/" className="inline-flex min-h-11 items-center gap-2 text-ink" aria-label="One Good Line, home">
      <Logo className="h-7 w-7" />
      <span className="wordmark text-[1.3rem]">One Good Line</span>
    </Link>
  );
}

export function AppChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { data: session, isPending } = authClient.useSession();
  const userId = session?.user?.id;
  const [prompt, setPrompt] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchDomain, setSearchDomain] = useState<DomainKey | null>(null);
  const [today, setToday] = useState<Today | null>(null);
  const [account, setAccount] = useState<{ user: Me | null; briefs: boolean; canAdd: boolean }>({ user: null, briefs: false, canAdd: false });
  const [known, setKnown] = useState(false);
  const [missing, setMissing] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const bare = !missing && (pathname.startsWith("/essays/") || ["/signin", "/signup", "/forgot", "/reset"].includes(pathname));

  useEffect(() => {
    applyTheme(currentTheme());
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
  }, []);

  const openSearch = useCallback((domain: DomainKey | null = null) => {
    setSearchDomain(domain);
    setSearchOpen(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (document.querySelector('dialog[open]:not([data-testid="search-dialog"])')) return;
        e.preventDefault();
        setSearchDomain(null);
        setSearchOpen((o) => !o);
        return;
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if ((e.target as HTMLElement)?.closest("input,textarea,select,[contenteditable]")) return;
        if (document.querySelector('dialog[open],[aria-modal="true"]')) return;
        e.preventDefault();
        setSearchDomain(null);
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const reloadMe = useCallback(async () => {
    const r = await api<{ user: Me | null; briefs?: boolean; canAdd: boolean }>("/api/me").catch(() => null);
    if (r) setAccount({ user: r.user, briefs: r.briefs ?? false, canAdd: r.canAdd });
    setKnown(true);
  }, []);

  useEffect(() => {
    if (isPending) return;
    void reloadMe();
    if (!userId) return;
    // A new device picks up the reading settings saved to the account.
    if (!local.get<ReaderPrefs | null>("prefs", null)) {
      void api<{ settings: { reader: ReaderPrefs }; readerSaved: boolean }>("/api/settings")
        .then(({ settings, readerSaved }) => {
          if (!readerSaved) return;
          local.set("prefs", settings.reader);
          applyTheme(settings.reader.theme);
        })
        .catch(() => undefined);
    }
  }, [userId, reloadMe, isPending]);

  // Also tells the server they were here, which is what keeps nudges from piling up.
  useEffect(() => {
    if (!userId) {
      setToday(null);
      return;
    }
    let cancelled = false;
    const merged = mergeGuestIntoAccount();
    let last = 0;
    const load = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 60_000) return;
      last = Date.now();
      void navigator.clearAppBadge?.().catch(() => undefined);
      void merged.then(() => api<{ today: Today | null }>("/api/today"))
        .then((r) => { if (!cancelled) setToday(r.today); })
        .catch(() => undefined);
    };
    load();
    document.addEventListener("visibilitychange", load);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", load);
    };
  }, [userId]);

  const requireAccount = useCallback(
    (why: string) => {
      if (userId) return true;
      setPrompt(why);
      dialog.current?.showModal();
      return false;
    },
    [userId],
  );

  const ctx = useMemo(() => ({ requireAccount, openSearch, me: account.user, briefs: account.briefs, canAdd: account.canAdd, reloadMe, today, setToday, known, setMissing }), [requireAccount, openSearch, account, reloadMe, today, known]);
  const nav: Array<{ href: string; label: string; icon: IconName; pages: Array<{ href: string; label: string }> }> = [
    { href: "/", label: "Today", icon: "today", pages: [] },
    { href: "/line", label: "Your line", icon: "line", pages: [{ href: "/line", label: "Days" }, { href: "/notes", label: "Notes" }] },
    { href: "/library", label: "Library", icon: "library", pages: [{ href: "/library", label: "Browse" }, { href: "/history", label: "History" }, ...(account.user?.aiBooks ? [{ href: "/books", label: "Books" }] : [])] },
    { href: "/you", label: "You", icon: "you", pages: [{ href: "/you", label: "Reminders" }, { href: "/taste", label: "Taste" }, { href: "/account", label: "Account" }] },
  ];
  const section = nav.find((n) => n.href === pathname || n.pages.some((p) => p.href === pathname));
  const next = encodeURIComponent(pathname);
  const closePrompt = () => dialog.current?.close();

  return (
    <Ctx.Provider value={ctx}>
      <a href="#main" className="btn btn-primary sr-only focus:not-sr-only focus:!fixed focus:left-3 focus:top-3 focus:z-50">
        Skip to content
      </a>
      {!bare && (
        <header className="sticky top-0 z-30 bg-bg pt-[env(safe-area-inset-top)]">
          <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:gap-8 sm:px-5">
            <Wordmark />
            <nav className="hidden h-full flex-1 items-stretch gap-6 sm:flex" aria-label="Main">
              {nav.map((n) => (
                <Link key={n.href} href={n.href} aria-current={section === n ? "page" : undefined} className="flex items-center text-[0.9375rem] text-muted hover:text-ink aria-[current]:font-semibold aria-[current]:text-ink">
                  {n.label}
                </Link>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
              <button type="button" onClick={() => openSearch(null)} className="btn btn-plain !px-2.5" aria-label="Search library" aria-haspopup="dialog" data-testid="open-search">
                <Icon name="search" size={20} />
                <kbd className="max-lg:!hidden">/</kbd>
              </button>
              {account.canAdd && <button onClick={() => requireAccount("add essays and feeds") && setAdding(true)} className="btn btn-plain !px-2.5" aria-label="Add an essay or feed" data-testid="open-add" aria-haspopup="dialog">
                <Icon name="add" size={20} />
              </button>}
              {!isPending && !session?.user && (
                <>
                  <Link href={`/signin?next=${next}`} className="btn btn-plain">
                    Sign in
                  </Link>
                  <Link href={`/signup?next=${next}`} className="btn btn-primary ml-1 !min-h-10 max-sm:!hidden">
                    Join
                  </Link>
                </>
              )}
            </div>
          </div>
          {section && section.pages.length > 0 && (
            <nav className="border-b border-rule" aria-label={section.label}>
              <div className="mx-auto flex max-w-6xl gap-5 px-4 sm:px-5">
                {section.pages.map((p) => (
                  <Link key={p.href} href={p.href} aria-current={pathname === p.href ? "page" : undefined} className="-mb-px flex min-h-11 items-center border-b-2 border-transparent text-[0.9375rem] text-muted hover:text-ink aria-[current]:border-ink aria-[current]:font-medium aria-[current]:text-ink">
                    {p.label}
                  </Link>
                ))}
              </div>
            </nav>
          )}
        </header>
      )}

      <main id="main" tabIndex={-1} className={`outline-none ${bare ? "" : "pb-[calc(6rem+env(safe-area-inset-bottom))] sm:pb-20"}`}>
        {children}
      </main>
      <AddUrlDialog open={adding} onClose={() => setAdding(false)} />
      <SearchDialog open={searchOpen} initialDomain={searchDomain} onClose={() => setSearchOpen(false)} />

      {!bare && (
        <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-rule bg-bg pb-[env(safe-area-inset-bottom)] sm:hidden" aria-label="Main">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} aria-current={section === n ? "page" : undefined} className="flex h-16 flex-1 flex-col items-center justify-center gap-1 text-[0.75rem] text-muted [-webkit-tap-highlight-color:transparent] aria-[current]:font-semibold aria-[current]:text-ink">
              <Icon name={n.icon} />
              {n.label}
            </Link>
          ))}
        </nav>
      )}

      <dialog ref={dialog} className="sheet" aria-labelledby="join-title" onClick={(e) => e.target === e.currentTarget && closePrompt()}>
        <h2 id="join-title" className="display text-[1.8rem]">
          Make a free account
        </h2>
        <p className="mt-2 text-[0.9375rem] text-ink-2">Reading is open to everyone. To {prompt}, you need an account: it takes an email and a password, nothing else.</p>
        <div className="mt-5 grid gap-2">
          <Link href={`/signup?next=${next}`} className="btn btn-primary" onClick={closePrompt}>
            Create an account
          </Link>
          <Link href={`/signin?next=${next}`} className="btn btn-quiet" onClick={closePrompt}>
            I have one
          </Link>
          <button className="btn btn-plain" onClick={closePrompt}>
            Keep reading
          </button>
        </div>
      </dialog>
    </Ctx.Provider>
  );
}
