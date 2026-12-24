"use client";

import { createAuthClient } from "better-auth/react";
import { inferAdditionalFields } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  plugins: [inferAdditionalFields({ user: { handle: { type: "string", required: true }, bio: { type: "string", required: false } } })],
});

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(url: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(url, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: init.body === undefined ? undefined : { "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
    credentials: "same-origin",
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      message = ((await res.json()) as { error?: string }).error ?? message;
    } catch {
      // not JSON
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

/* Local state for guests (and instant UI for readers before the server answers). */
export const local = {
  get<T>(key: string, fallback: T): T {
    if (typeof window === "undefined") return fallback;
    try {
      const raw = window.localStorage.getItem(`onegoodline:${key}`);
      return raw === null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown): void {
    try {
      window.localStorage.setItem(`onegoodline:${key}`, JSON.stringify(value));
    } catch {
      // storage full or blocked: nothing to do
    }
  },
};

export type Theme = "light" | "paper" | "dark";
export interface ReaderPrefs {
  theme: Theme;
  font: "serif" | "sans";
  size: number;
}
/** Saved choice, or dark when the system is dark and nothing has been chosen yet. */
export function currentTheme(): Theme {
  const saved = local.get<ReaderPrefs | null>("prefs", null)?.theme;
  return saved ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}
export const DEFAULT_PREFS: ReaderPrefs = { theme: "light", font: "serif", size: 19 };

/** The browser's own bars, matched to --bg in globals.css. */
const THEME_COLOR: Record<Theme, string> = { light: "#ffffff", paper: "#f5f0e4", dark: "#131417" };
export const THEME_EVENT = "onegoodline:theme";

export function applyTheme(theme: Theme, suppressTransitions = false): void {
  const root = document.documentElement;
  if (suppressTransitions) {
    root.classList.add("theme-switching");
  }
  root.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute("content", THEME_COLOR[theme]);
  if (suppressTransitions) {
    void root.offsetHeight;
    requestAnimationFrame(() => root.classList.remove("theme-switching"));
  }
  window.dispatchEvent(new CustomEvent<Theme>(THEME_EVENT, { detail: theme }));
}

/** Guests: essays already opened, so the slate doesn't repeat itself. */
export function markGuestRead(id: number): void {
  const read = local.get<number[]>("guest-read", []);
  if (!read.includes(id)) local.set("guest-read", [id, ...read].slice(0, 300));
}

/* ── Guest sandbox: a visitor's reactions live in this browser and re-rank the slate live. ── */
export interface GuestSignal {
  essayId: number;
  reaction: "forgettable" | "worth" | "sparked" | null;
  bailed: boolean;
  maxScroll: number;
  saved: boolean;
  at: number;
}
export interface GuestLine {
  essay: { id: number; title: string; author: string | null; domain: string; readMinutes: number; shape: number[] };
  quote: string;
  note: string | null;
  startOffset: number;
  endOffset: number;
  prefix: string;
  suffix: string;
  keptAt?: number;
}
export type Discovery = "focused" | "balanced" | "wildcard";
export const GUEST_EVENT = "onegoodline:guest";

export const guest = {
  signals(): GuestSignal[] {
    return local.get<GuestSignal[]>("guest-signals", []);
  },
  get(essayId: number): GuestSignal | null {
    return guest.signals().find((g) => g.essayId === essayId) ?? null;
  },
  record(essayId: number, patch: Partial<Omit<GuestSignal, "essayId" | "at">>): GuestSignal {
    const all = guest.signals();
    const prev = all.find((g) => g.essayId === essayId) ?? { essayId, reaction: null, bailed: false, maxScroll: 0, saved: false, at: Date.now() };
    const next: GuestSignal = { ...prev, ...patch, maxScroll: Math.max(prev.maxScroll, patch.maxScroll ?? 0), at: Date.now() };
    local.set("guest-signals", [next, ...all.filter((g) => g.essayId !== essayId)].slice(0, 300));
    if (patch.reaction !== undefined || patch.bailed !== undefined) window.dispatchEvent(new Event(GUEST_EVENT));
    return next;
  },
  /** Deliberate signals (reactions, swaps), which is what the sign-up nudge counts. */
  actions(): number {
    return guest.signals().filter((g) => g.reaction || g.bailed).length;
  },
  /** The one line a visitor can keep before making an account. */
  line(): GuestLine | null {
    return local.get<GuestLine | null>("guest-line", null);
  },
  keepLine(line: GuestLine): boolean {
    local.set("guest-line", { ...line, keptAt: Date.now() });
    return guest.line()?.quote === line.quote;
  },
  clear(): void {
    local.set("guest-signals", []);
    local.set("guest-read", []);
  },
};

/** Fetch a slate. Guests POST their local signals so the engine can rank for them without an account. */
export async function fetchSlate<T>(opts: { window: string; exclude?: number[]; limit?: number; signedIn: boolean; readable?: boolean }): Promise<T> {
  const limit = opts.limit ?? 10;
  if (opts.signedIn) {
    const ex = opts.exclude ?? [];
    return ex.length
      ? api<T>("/api/recommendations", { body: { window: opts.window, limit, exclude: ex.slice(-1000), readable: opts.readable } })
      : api<T>(`/api/recommendations?window=${opts.window}&limit=${limit}${opts.readable ? "&readable=true" : ""}`);
  }
  const exclude = [...new Set([...(opts.exclude ?? []), ...local.get<number[]>("guest-read", [])])].slice(-1000);
  return api<T>("/api/recommendations", {
    body: { window: opts.window, limit, exclude, discovery: local.get<Discovery>("discovery", "balanced"), guest: guest.signals(), readable: opts.readable },
  });
}

/** After sign-up or sign-in: move this browser's guest history into the account. */
let merging: Promise<number> | undefined;
export function mergeGuestIntoAccount(): Promise<number> {
  // Both the session hook and the sign-in form may start this handoff.
  return merging ??= mergeGuest().finally(() => { merging = undefined; });
}

async function mergeGuest(): Promise<number> {
  const line = guest.line();
  if (line) {
    const { essay, ...rest } = line;
    try {
      await api("/api/highlights", { body: { essayId: essay.id, ...rest } });
      local.set("guest-line", null);
    } catch {
      // Keep the only copy until the server acknowledges it.
      return 0;
    }
  }
  const signals = guest.signals();
  if (!signals.length) return 0;
  try {
    const r = await api<{ merged: number }>("/api/guest/merge", { body: { signals } });
    guest.clear();
    return r.merged;
  } catch {
    return 0;
  }
}

/** On sign-out, drop offline copies of personal data so the next person on this device can't see them. */
export async function forgetPrivateCache(): Promise<void> {
  local.set("last-slate", null);
  guest.clear();
  local.set("guest-line", null);
  if (!("caches" in window)) return;
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const req of await cache.keys()) if (/^\/(api|essays)\//.test(new URL(req.url).pathname)) await cache.delete(req);
  }
}

/**
 * Save essays for offline reading by fetching them through the service worker. Opening one from Home is a
 * client-side navigation, which the worker never sees as a page. Waits out the very first visit's install.
 */
export async function keepOffline(ids: number[]): Promise<void> {
  const sw = navigator.serviceWorker;
  if (!sw || process.env.NODE_ENV !== "production") return;
  if (!sw.controller) await new Promise((resolve) => sw.addEventListener("controllerchange", resolve, { once: true }));
  await Promise.allSettled(ids.flatMap((id) => [fetch(`/api/essays/${id}`), fetch(`/essays/${id}`)]));
}
