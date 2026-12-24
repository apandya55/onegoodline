"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Wordmark } from "@/components/app-chrome";
import { ProviderButtons } from "@/components/provider-buttons";
import { authClient, mergeGuestIntoAccount } from "@/lib/client";
import { safeNext } from "@/lib/next-path";
import { signInProblem, type ProviderId } from "@/lib/providers";

export function AuthForm({ mode, inviteRequired = false, canReset = false, providers = [] }: { mode: "signin" | "signup"; inviteRequired?: boolean; canReset?: boolean; providers?: ProviderId[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [ownHandle, setOwnHandle] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [invite, setInvite] = useState("");
  const failed = params.get("error");
  const [error, setError] = useState(failed && signInProblem(failed));
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res =
      mode === "signup"
        ? await authClient.signUp.email({
            email,
            password,
            name: name || handle,
            handle: handle.toLowerCase(),
            fetchOptions: inviteRequired ? { headers: { "x-invite-code": invite.trim() } } : undefined,
          })
        : await authClient.signIn.email({ email, password });
    if (res.error) {
      setBusy(false);
      setError(res.error.status >= 500 ? "The server had a problem. Nothing you typed is wrong: try again in a minute." : (res.error.message ?? "That didn’t work. Check the details and try again."));
      return;
    }
    // Reactions made as a guest become the start of this account's taste profile.
    await mergeGuestIntoAccount();
    setBusy(false);
    router.replace(next);
    router.refresh();
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-12">
      <Wordmark />
      <h1 className="display mt-8 text-[2.4rem]">{mode === "signup" ? "Make an account" : "Sign in"}</h1>
      <p className="mt-2 text-ink-2">{mode === "signup" ? "It keeps your history, highlights and notes, and learns from what you finish. Everything is private unless you publish it." : "Your history and notes are where you left them."}</p>
      {failed && error && (
        <p className="mt-6 text-sm text-accent" role="alert" data-testid="auth-problem">
          {error}
        </p>
      )}
      <ProviderButtons ids={providers} next={next} back={`/${mode}?next=${encodeURIComponent(next)}`} onError={setError} />
      <form onSubmit={submit} className={`flex flex-col gap-3 ${providers.length ? "mt-5" : "mt-8"}`}>
        {mode === "signup" && (
          <>
            <label className="text-sm text-ink-2">
              Name
              <input className="field mt-1" value={name} onChange={(e) => {
                  setName(e.target.value);
                  if (!ownHandle) setHandle(e.target.value.normalize("NFD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 24).replace(/-+$/, ""));
                }} autoComplete="name" maxLength={80} data-testid="name" />
            </label>
            <label className="text-sm text-ink-2">
              Handle <span className="text-muted">(for your profile’s address, if you publish one)</span>
              <input
                className="field mt-1"
                value={handle}
                onChange={(e) => {
                  setOwnHandle(e.target.value !== "");
                  setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
                }}
                required
                minLength={3}
                maxLength={24}
                pattern={"[a-z0-9][a-z0-9\\-]{1,22}[a-z0-9]"}
                title="3 to 24 letters, numbers or hyphens"
                autoCapitalize="none"
                spellCheck={false}
                autoComplete="off"
                data-testid="handle"
              />
            </label>
          </>
        )}
        {mode === "signup" && inviteRequired && (
          <label className="text-sm text-ink-2">
            Invite code <span className="text-muted">(this site is invite-only)</span>
            <input className="field mt-1" value={invite} onChange={(e) => setInvite(e.target.value)} required autoComplete="off" data-testid="invite" />
          </label>
        )}
        <label className="text-sm text-ink-2">
          Email
          <input className="field mt-1" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete={mode === "signup" ? "email" : "username"} data-testid="email" />
        </label>
        <label className="text-sm text-ink-2">
          Password <span className="text-muted">{mode === "signup" ? "(8+ characters)" : ""}</span>
          <input className="field mt-1" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete={mode === "signup" ? "new-password" : "current-password"} data-testid="password" />
        </label>
        {mode === "signup" && !canReset && <p className="text-sm text-ink-2">Save this password somewhere. There’s no reset by email yet.</p>}
        {!failed && error && (
          <p className="text-sm text-accent" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary mt-2" disabled={busy} data-testid="auth-submit">
          {busy ? "One moment" : mode === "signup" ? "Create account" : "Sign in"}
        </button>
      </form>
      {mode === "signin" && canReset && (
        <Link href="/forgot" className="link mt-5 self-start text-sm text-ink-2">
          Forgot your password?
        </Link>
      )}
      <p className="mt-5 text-sm text-ink-2">
        {mode === "signup" ? "Already have an account? " : "New here? "}
        <Link href={`/${mode === "signup" ? "signin" : "signup"}?next=${encodeURIComponent(next)}`} className="underline underline-offset-4">
          {mode === "signup" ? "Sign in" : "Create one"}
        </Link>
      </p>
      {mode === "signup" && (
        <Link href="/about#privacy" className="link mt-3 self-start text-sm text-ink-2">
          What the site stores about you
        </Link>
      )}
    </div>
  );
}

/** Asks for a reset link. The answer is the same whether or not the address has an account. */
export function ForgotForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-12">
      <Wordmark />
      <h1 className="display mt-8 text-[2.4rem]">Reset your password</h1>
      {sent ? (
        <p className="mt-3 text-ink-2" role="status" data-testid="reset-sent">
          If {email} has an account, a link is on its way. It works for one hour. Check your spam folder if you don’t see it.
        </p>
      ) : (
        <form
          className="mt-6 grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await authClient.requestPasswordReset({ email, redirectTo: "/reset" });
            if (r.error) setError(r.error.message ?? "That didn’t send. Try again in a minute.");
            else setSent(true);
          }}
        >
          <label className="text-sm text-ink-2">
            Email
            <input className="field mt-1" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" data-testid="email" />
          </label>
          {error && (
            <p className="text-sm text-accent" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-primary mt-2" data-testid="auth-submit">
            Email me a link
          </button>
        </form>
      )}
      <Link href="/signin" className="link mt-6 self-start text-sm text-ink-2">
        Back to sign in
      </Link>
    </div>
  );
}

export function ResetForm() {
  const router = useRouter();
  const token = useSearchParams().get("token");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const stale = !token || error?.toLowerCase().includes("token");
  return (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-12">
      <Wordmark />
      <h1 className="display mt-8 text-[2.4rem]">{stale ? "That link has expired" : "Choose a new password"}</h1>
      {stale ? (
        <>
          <p className="mt-3 text-ink-2">Reset links work once, for one hour.</p>
          <Link href="/forgot" className="btn btn-primary mt-6">
            Send a new link
          </Link>
        </>
      ) : (
        <form
          className="mt-6 grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await authClient.resetPassword({ newPassword: password, token });
            if (r.error) setError(r.error.message ?? "That didn’t save. Try again.");
            else router.replace("/signin");
          }}
        >
          <label className="text-sm text-ink-2">
            New password, 8 characters or more
            <input className="field mt-1" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" data-testid="password" />
          </label>
          {error && (
            <p className="text-sm text-accent" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-primary mt-2" data-testid="auth-submit">
            Save password
          </button>
        </form>
      )}
    </div>
  );
}
