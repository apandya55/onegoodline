"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useChrome, type Me } from "@/components/app-chrome";
import { Section, Switch } from "@/components/form";
import { ProviderLogo } from "@/components/provider-buttons";
import { api, authClient, forgetPrivateCache } from "@/lib/client";
import { isStandIn } from "@/lib/handle";
import { PROVIDERS, signInProblem, type ProviderId } from "@/lib/providers";
import { turnOffPush } from "@/lib/push-client";

export function Account() {
  const { data: session, isPending } = authClient.useSession();
  const { me, briefs } = useChrome();
  if (isPending || (session?.user && !me)) return <div className="min-h-dvh" />;
  if (!me)
    return (
      <div className="mx-auto max-w-xl px-5 pt-16">
        <h1 className="display text-[2.4rem]">Sign in to see your account</h1>
        <Link href="/signin?next=/account" className="btn btn-primary mt-6">
          Sign in
        </Link>
        <Link href="/signup?next=/account" className="btn btn-quiet ml-2 mt-6">
          Create an account
        </Link>
      </div>
    );
  return <Settings key={me.email} me={me} briefs={briefs} />;
}

function Settings({ me, briefs }: { me: Me; briefs: boolean }) {
  const { reloadMe } = useChrome();
  const [name, setName] = useState(me.name);
  const [bio, setBio] = useState(me.bio ?? "");
  const [shelf, setShelf] = useState(me.isPublicShelf);
  const [books, setBooks] = useState(me.aiBooks);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [current, setCurrent] = useState("");
  const [fresh, setFresh] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [handle, setHandle] = useState("");
  const others = me.providers.filter((p) => p.connected);

  // Google and GitHub send a reader back here with the reason when connecting didn't work.
  useEffect(() => {
    const failed = new URLSearchParams(window.location.search).get("error");
    if (!failed) return;
    setMessage({ ok: false, text: signInProblem(failed) });
    window.history.replaceState(null, "", "/account");
  }, []);

  useEffect(() => {
    if (!message?.ok) return;
    const t = window.setTimeout(() => setMessage(null), 2500);
    return () => window.clearTimeout(t);
  }, [message]);

  const run = async (work: () => Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(true);
    try {
      await work();
      setMessage({ ok: true, text: done });
      return true;
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "That didn’t save. Try again." });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const auth = async (call: Promise<{ error: { message?: string; code?: string } | null }>) => {
    const { error } = await call;
    if (error?.code === "SESSION_EXPIRED" || error?.code === "SESSION_NOT_FRESH") throw new Error("To be sure it’s you, sign out and in again first, then do this within a day.");
    if (error) throw new Error(error.message ?? "That didn’t work. Check the password and try again.");
  };

  const connect = (id: ProviderId) => run(() => auth(authClient.linkSocial({ provider: id, callbackURL: "/account", errorCallbackURL: "/account" })), `Opening ${PROVIDERS[id]}`);
  const disconnect = (id: ProviderId) =>
    run(async () => {
      const { data } = await authClient.listAccounts();
      const account = data?.find((a) => a.providerId === id);
      if (account) await auth(authClient.unlinkAccount({ accountId: account.id }));
      await reloadMe();
    }, `${PROVIDERS[id]} is disconnected`);

  const leave = async () => {
    await forgetPrivateCache();
    window.location.replace("/"); // discard the previous account’s client-side route cache
  };

  return (
    <div className="mx-auto max-w-3xl px-5 pt-6 sm:pt-10">
      <h1 className="display text-[2.15rem] sm:text-[2.8rem]">Account</h1>
      <p className="mb-8 mt-2 text-ink-2">{me.email}</p>

      <Section title="Profile">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api("/api/me", { method: "PATCH", body: { name: name.trim() || me.handle, bio: bio.trim() || null } });
              await reloadMe();
            }, "Profile saved");
          }}
        >
          <label className="text-[0.875rem] text-ink-2">
            Name
            <input className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
          </label>
          <label className="text-[0.875rem] text-ink-2">
            About you
            <input className="field mt-1" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={160} placeholder="One line about what you read" data-testid="bio" />
          </label>
          <button className="btn btn-primary justify-self-start" disabled={busy} data-testid="save-profile">
            Save profile
          </button>
        </form>
      </Section>

      <Section title="Public shelf">
        <Switch
          checked={shelf}
          onChange={(on) => {
            setShelf(on);
            void run(async () => {
              await api("/api/me", { method: "PATCH", body: { isPublicShelf: on } });
              await reloadMe();
            }, on ? "Your shelf is public" : "Your shelf is private").then((ok) => !ok && setShelf(!on));
          }}
          label="Publish my shelf"
          hint="Shows your name, your line and only the essays and notes you marked public. Your history and everything else stay private. With this off, a note you marked public can still be opened by anyone who has its link."
          testId="public-shelf-toggle"
        />
        {isStandIn(me.handle) && (
          <form
            className="mt-6"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await api("/api/me", { method: "PATCH", body: { handle } });
                await reloadMe();
              }, "Handle saved");
            }}
          >
            <label className="text-[0.875rem] text-ink-2">
              Choose a handle
              <input className="field mt-1" value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} required minLength={3} maxLength={24} placeholder={me.handle} autoCapitalize="none" spellCheck={false} autoComplete="off" aria-describedby="handle-hint" data-testid="new-handle" />
            </label>
            <p id="handle-hint" className="mt-2 text-[0.875rem] text-ink-2">
              It goes in your shelf’s address, /u/{handle || me.handle}. You can choose it once.
            </p>
            <button className="btn btn-quiet mt-3" disabled={busy} data-testid="save-handle">
              Save handle
            </button>
          </form>
        )}
        <Link href={`/u/${me.handle}`} className="link mt-4 inline-block text-[0.9375rem]" data-testid="view-shelf">
          {shelf ? "View your shelf" : "Preview your shelf"}
        </Link>
      </Section>

      {(briefs || me.owner) && (
        <Section title="Book briefs">
          <Switch
            checked={books}
            disabled={!briefs}
            onChange={(on) => {
              setBooks(on);
              void run(async () => {
                await api("/api/settings", { method: "PUT", body: { aiBooks: on } });
                await reloadMe();
              }, on ? "Book briefs are on" : "Book briefs are off").then((ok) => !ok && setBooks(!on));
            }}
            label="Let AI brief me on books"
            hint={
              briefs
                ? "Say what you want from a book and get its argument, key ideas and critics. Written by AI and always labelled, so check anything you plan to rely on."
                : "Not set up yet. Add ANTHROPIC_API_KEY to the server to offer this. Only you, the owner, see this message."
            }
            testId="ai-books-toggle"
          />
          {books && (
            <Link href="/books" className="link mt-4 inline-block text-[0.9375rem]">
              Choose a book
            </Link>
          )}
        </Section>
      )}

      {me.providers.length > 0 && (
        <Section title="Signing in">
          <ul className="divide-y divide-rule">
            {me.providers.map(({ id, connected }) => (
              <li key={id} className="flex min-h-14 items-center gap-3 py-2 first:pt-0">
                <ProviderLogo id={id} />
                <span className="flex-1">{PROVIDERS[id]}</span>
                {!connected ? (
                  <button className="btn btn-quiet" disabled={busy} onClick={() => void connect(id)} data-testid={`connect-${id}`}>
                    Connect
                  </button>
                ) : me.hasPassword || others.length > 1 ? (
                  <button className="btn btn-plain" disabled={busy} onClick={() => void disconnect(id)} data-testid={`disconnect-${id}`}>
                    Disconnect
                  </button>
                ) : (
                  <span className="text-[0.875rem] text-ink-2">Connected</span>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[0.875rem] text-ink-2">{me.hasPassword ? "Connect one to sign in without your password." : "You sign in without a password here."}</p>
        </Section>
      )}

      {me.hasPassword && (
        <Section title="Password">
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => auth(authClient.changePassword({ currentPassword: current, newPassword: fresh, revokeOtherSessions: true })), "Password changed. Other devices are signed out.").then((ok) => {
                if (!ok) return;
                setCurrent("");
                setFresh("");
              });
            }}
          >
            <label className="text-[0.875rem] text-ink-2">
              Current password
              <input className="field mt-1" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} required autoComplete="current-password" data-testid="current-password" />
            </label>
            <label className="text-[0.875rem] text-ink-2">
              New password, 8 characters or more
              <input className="field mt-1" type="password" value={fresh} onChange={(e) => setFresh(e.target.value)} required minLength={8} autoComplete="new-password" data-testid="new-password" />
            </label>
            <button className="btn btn-quiet justify-self-start" disabled={busy} data-testid="change-password">
              Change password
            </button>
          </form>
        </Section>
      )}

      <Section title="Your data">
        <p className="text-[0.9375rem] text-ink-2">Download every highlight and note you have kept.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href="/api/export?format=md" className="btn btn-quiet" download>
            Markdown file
          </a>
          <a href="/api/export?format=zip" className="btn btn-quiet" download>
            Obsidian folder
          </a>
        </div>
      </Section>

      <Section title="Leave">
        <button
          className="btn btn-quiet"
          data-testid="sign-out"
          onClick={async () => {
            await turnOffPush().catch(() => undefined); // the next person on this device shouldn't get their nudges
            await authClient.signOut();
            await leave();
          }}
        >
          Sign out
        </button>
        <details className="mt-6">
          <summary className="min-h-11 cursor-pointer content-center text-[0.9375rem] text-accent">Delete my account</summary>
          <form
            className="mt-2 grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => auth(authClient.deleteUser(me.hasPassword ? { password: confirm } : {})), "Account deleted").then((ok) => {
                if (ok) void leave();
              });
            }}
          >
            <p className="text-[0.9375rem] text-ink-2">This erases your history, highlights, notes and shelf for good. There is no undo, so download your data first if you want it.</p>
            <label className="text-[0.875rem] text-ink-2">
              {me.hasPassword ? "Your password, to confirm" : "Type delete to confirm"}
              {me.hasPassword ? (
                <input className="field mt-1" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required autoComplete="current-password" data-testid="delete-password" />
              ) : (
                <input className="field mt-1" value={confirm} onChange={(e) => setConfirm(e.target.value)} required pattern="\s*[Dd][Ee][Ll][Ee][Tt][Ee]\s*" title="The word delete" autoCapitalize="none" autoComplete="off" data-testid="delete-word" />
              )}
            </label>
            <button className="btn btn-quiet justify-self-start !text-accent" disabled={busy} data-testid="delete-account">
              Delete account for good
            </button>
          </form>
        </details>
      </Section>

      {message && (
        <p role={message.ok ? "status" : "alert"} className={`fade-in fixed inset-x-5 bottom-20 z-50 mx-auto w-fit max-w-md rounded-lg px-4 py-3 text-[0.9375rem] sm:bottom-6 ${message.ok ? "bg-ink text-bg" : "bg-accent text-accent-ink"}`} data-testid="toast">
          {message.text}
        </p>
      )}
    </div>
  );
}
