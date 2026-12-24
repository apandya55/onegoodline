"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useChrome } from "@/components/app-chrome";
import { Section, Switch } from "@/components/form";
import { Segmented } from "@/components/segmented";
import { api, applyTheme, authClient, currentTheme, DEFAULT_PREFS, local, type ReaderPrefs, type Theme } from "@/lib/client";
import { pushState, turnOffPush, turnOnPush, type PushState } from "@/lib/push-client";
import type { NudgePrefs } from "@/lib/settings";

const THEMES: Array<{ key: Theme; label: string }> = [
  { key: "light", label: "Light" },
  { key: "paper", label: "Paper" },
  { key: "dark", label: "Dark" },
];

function Appearance({ signedIn }: { signedIn: boolean }) {
  const [theme, setTheme] = useState<Theme | null>(null);
  useEffect(() => setTheme(currentTheme()), []);
  const choose = (t: Theme) => {
    setTheme(t);
    const prefs = { ...DEFAULT_PREFS, ...local.get<Partial<ReaderPrefs>>("prefs", {}), theme: t };
    local.set("prefs", prefs);
    applyTheme(t, true);
    if (signedIn) void api("/api/settings", { method: "PUT", body: { reader: prefs } }).catch(() => undefined);
  };
  return (
    <Section title="Appearance">
      <Segmented label="Colours" options={THEMES} value={theme} onChange={choose} data="theme-choice" />
    </Section>
  );
}

function TimeRow({ label, hint, fallback, value, onChange, testId }: { label: string; hint: string; fallback: string; value: string | null; onChange: (v: string | null) => void; testId: string }) {
  return (
    <div>
      <Switch checked={value !== null} onChange={(on) => onChange(on ? fallback : null)} label={label} hint={hint} testId={testId} />
      {value !== null && <input type="time" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} aria-label={`${label}, time`} className="field tnum mt-3 !w-36" data-testid={`${testId}-time`} />}
    </div>
  );
}

function Nudges() {
  const { me } = useChrome();
  const [push, setPush] = useState<{ state: PushState; publicKey: string | null }>({ state: "loading", publicKey: null });
  const [prefs, setPrefs] = useState<NudgePrefs | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void pushState()
      .then(setPush)
      .catch(() => setPush({ state: "unavailable", publicKey: null }));
    void api<{ settings: { nudges: NudgePrefs } }>("/api/settings").then((r) => setPrefs(r.settings.nudges)).catch(() => undefined);
  }, []);

  const save = (patch: Partial<NudgePrefs>) => {
    if (!prefs) return;
    const next = { ...prefs, ...patch };
    setPrefs(next);
    void api("/api/settings", { method: "PUT", body: { nudges: next } }).catch(() => {
      setPrefs(prefs);
      setMessage({ ok: false, text: "That didn’t save. Check your connection and try again." });
    });
  };
  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await work();
      if (text) setMessage({ ok: true, text });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "That didn’t work. Try again." });
    } finally {
      setBusy(false);
    }
  };
  const turnOn = () =>
    run(async () => {
      const state = await turnOnPush(push.publicKey!);
      setPush((p) => ({ ...p, state }));
      return state === "on" ? "On for this device" : null;
    });
  const turnOff = () =>
    run(async () => {
      await turnOffPush();
      setPush((p) => ({ ...p, state: "off" }));
      return "Off for this device";
    });
  const test = () =>
    run(async () => {
      const { sent } = await api<{ sent: number }>("/api/push/test", { method: "POST" });
      if (!sent) throw new Error("Nothing was accepted. Turn notifications off and on again on this device.");
      return "Sent. It should arrive in a few seconds.";
    });

  return (
    <Section title="Notifications">
      <div data-testid="nudges" data-push={push.state}>
        {push.state === "loading" && <p className="min-h-11 text-ink-2">Checking this device</p>}
        {push.state === "unavailable" && <p className="text-ink-2">Reminders aren’t set up on this site yet.{me?.owner && " To turn them on, add the two keys from “npm run push-keys” to the server."}</p>}
        {push.state === "unsupported" && <p className="text-ink-2">This browser can’t show notifications from websites.</p>}
        {push.state === "blocked" && <p className="text-ink-2">Notifications are blocked for One Good Line on this device. Allow them in your phone’s or browser’s settings, then come back here.</p>}
        {push.state === "install" && (
          <div>
            <p>First, put One Good Line on your Home Screen. iPhones only send notifications to apps that live there.</p>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-ink-2">
              <li>In Safari, tap the Share button</li>
              <li>Choose Add to Home Screen</li>
              <li>Open One Good Line from its new icon and come back to this page</li>
            </ol>
          </div>
        )}
        {push.state === "off" && (
          <button type="button" className="btn btn-primary btn-lg" onClick={turnOn} disabled={busy} data-testid="push-on">
            Turn on for this device
          </button>
        )}
        {push.state === "on" && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-quiet" onClick={test} disabled={busy} data-testid="push-test">
              Send me one now
            </button>
            <button type="button" className="btn btn-plain" onClick={turnOff} disabled={busy} data-testid="push-off">
              Turn off on this device
            </button>
          </div>
        )}
        {message && (
          <p className={`mt-3 text-[0.9375rem] ${message.ok ? "text-ink-2" : "text-accent"}`} role={message.ok ? "status" : "alert"}>
            {message.text}
          </p>
        )}
        {prefs && push.state !== "unavailable" && push.state !== "loading" && (
          <div className="mt-7 grid gap-6">
            <TimeRow label="Morning" hint="Today’s essay and how long it takes" fallback="08:10" value={prefs.morning} onChange={(morning) => save({ morning })} testId="nudge-morning" />
            <TimeRow label="Evening" hint="Only if you haven’t kept a line, with one of your older ones" fallback="20:30" value={prefs.evening} onChange={(evening) => save({ evening })} testId="nudge-evening" />
            <Switch checked={prefs.sunday} disabled={!prefs.morning} onChange={(sunday) => save({ sunday })} label="Sunday look back" hint="Replaces Sunday’s morning message with the lines you kept that week" testId="nudge-sunday" />
            <p className="text-[0.875rem] text-muted">Two a day at most, and none once you have kept a line. If you ignore three in a row, they drop to one a week until you’re back.</p>
          </div>
        )}
      </div>
    </Section>
  );
}

function Widget() {
  const [script, setScript] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const make = async () => {
    setFailed(false);
    try {
      setScript((await api<{ script: string }>("/api/widget/script", { method: "POST" })).script);
      setMessage(null);
    } catch {
      setFailed(true);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(script!);
      setMessage("Copied");
    } catch {
      setMessage("Couldn’t copy. Select the text below and copy it yourself.");
    }
  };
  return (
    <Section title="iPhone widget">
      <p className="text-ink-2">Your run and today’s essay on the Lock Screen or Home Screen. iPhones don’t let web apps make widgets, so this one runs inside Scriptable, a free app.</p>
      <ol className="mt-4 list-decimal space-y-2 pl-5">
        <li>
          Install{" "}
          <a href="https://apps.apple.com/app/scriptable/id1405459188" target="_blank" rel="noopener noreferrer" className="link">
            Scriptable from the App Store
          </a>
        </li>
        <li>
          Make your script here and copy it
          <span className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className={`btn ${script ? "btn-quiet" : "btn-primary"}`} onClick={make} data-testid="widget-make">
              {script ? "Make a new one" : "Make my script"}
            </button>
            {script && (
              <button type="button" className="btn btn-primary" onClick={copy} data-testid="widget-copy">
                Copy it
              </button>
            )}
            {message && (
              <span className="text-[0.9375rem] text-ink-2" role="status">
                {message}
              </span>
            )}
          </span>
        </li>
        <li>In Scriptable, tap the plus, paste it, and name the script One Good Line</li>
        <li>Hold your Lock Screen or Home Screen, add a Scriptable widget, then tap it and choose One Good Line</li>
      </ol>
      {failed && (
        <p className="mt-3 text-[0.9375rem] text-accent" role="alert">
          That didn’t work. Check your connection and try again.
        </p>
      )}
      {script && <textarea readOnly value={script} rows={5} aria-label="Widget script" className="field mt-4 resize-none font-mono !text-[0.75rem]" onFocus={(e) => e.currentTarget.select()} data-testid="widget-script" />}
      <p className="mt-4 text-[0.875rem] text-muted">The script holds a key that can read your run and today’s essay, and nothing else. Making a new one switches the old one off.</p>
    </Section>
  );
}

interface FeedbackRow {
  id: number;
  body: string;
  createdAt: number;
  handle: string | null;
}

function Feedback({ owner }: { owner: boolean }) {
  const [body, setBody] = useState("");
  const [state, setState] = useState("idle");
  const [rows, setRows] = useState<FeedbackRow[] | null>(null);
  useEffect(() => {
    if (owner) void api<{ feedback: FeedbackRow[] }>("/api/feedback").then((r) => setRows(r.feedback)).catch(() => undefined);
  }, [owner]);
  if (owner)
    return (
      <Section title="What visitors said">
        {!rows?.length ? (
          <p className="text-ink-2">Nothing yet. Visitors can write to you from this page.</p>
        ) : (
          <ul className="divide-y divide-rule" data-testid="feedback-list">
            {rows.map((r) => (
              <li key={r.id} className="py-3 first:pt-0">
                <p className="whitespace-pre-wrap break-words">{r.body}</p>
                <p className="mt-1 text-[0.875rem] text-muted">
                  {r.handle ? `@${r.handle}` : "A visitor"}, {new Date(r.createdAt).toLocaleDateString("en", { month: "long", day: "numeric" })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>
    );
  return (
    <Section title="Feedback">
      {state === "sent" ? (
        <p role="status">Sent. Thank you.</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setState("busy");
            api("/api/feedback", { body: { body } })
              .then(() => setState("sent"))
              .catch((err: unknown) => setState(err instanceof Error ? err.message : "Couldn’t send it. Try again."));
          }}
        >
          <label htmlFor="message">What would you change about One Good Line?</label>
          <textarea id="message" value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={2000} className="field mt-3 resize-none" data-testid="feedback-input" />
          <button type="submit" className="btn btn-quiet mt-2" disabled={state === "busy" || body.trim().length < 3} data-testid="feedback-send">
            Send
          </button>
          {state !== "idle" && state !== "busy" && (
            <p className="mt-2 text-[0.9375rem] text-accent" role="alert">
              {state}
            </p>
          )}
        </form>
      )}
    </Section>
  );
}

export function You() {
  const { data: session, isPending } = authClient.useSession();
  const { today, me } = useChrome();
  if (isPending) return <div className="min-h-dvh" />;
  const signedIn = !!session?.user;
  return (
    <div className="mx-auto max-w-3xl px-5 pt-6 sm:pt-10">
      <h1 className="display text-[2.15rem] sm:text-[2.8rem]">{signedIn ? session.user.name : "You"}</h1>
      {signedIn ? (
        <p className="tnum mb-7 mt-1.5 min-h-6 text-ink-2">
          {today && today.kept === 0 && "Nothing kept yet"}
          {today && today.kept > 0 && `${today.run.current === 0 ? "" : `${today.run.current === 1 ? "1 day" : `${today.run.current} days`} in a row, `}${today.kept === 1 ? "1 line" : `${today.kept.toLocaleString("en")} lines`} kept`}
        </p>
      ) : (
        <div className="mb-8 mt-3">
          <p className="max-w-[52ch] text-ink-2">Try your first line without an account. Sign up to keep a history, turn on reminders or add the iPhone widget.</p>
          <div className="mt-5 flex gap-2">
            <Link href="/signup?next=/you" className="btn btn-primary">
              Create an account
            </Link>
            <Link href="/signin?next=/you" className="btn btn-quiet">
              Sign in
            </Link>
          </div>
        </div>
      )}
      {signedIn && <Nudges />}
      {signedIn && (
        <Section title="Rest days">
          <p data-testid="rest-days">
            {!today ? "" : today.run.rest === 0 ? "None saved right now" : today.run.rest === 1 ? "1 saved" : `${today.run.rest} saved`}
            {today && today.run.nextRestIn !== null && `, next one after ${today.run.nextRestIn} more ${today.run.nextRestIn === 1 ? "day" : "days"}`}
          </p>
          <p className="mt-1.5 text-[0.875rem] text-ink-2">Seven days kept earn one, and you can hold two. If you miss a day it is spent for you and your run carries on. Days end at 3 in the morning.</p>
        </Section>
      )}
      {signedIn && <Widget />}
      <Appearance signedIn={signedIn} />
      <div id="feedback" className="scroll-mt-28">
        <Feedback key={String(me?.owner)} owner={me?.owner ?? false} />
      </div>
      <p className="border-t border-rule py-4 text-[0.9375rem] text-ink-2">
        <Link href="/about" className="link">
          About and privacy
        </Link>
      </p>
    </div>
  );
}
