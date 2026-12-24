/** Other sites a reader can sign in with. Each is offered once its two keys are set. Safe to import in the browser. */
export const PROVIDERS = { google: "Google", github: "GitHub" } as const;
export type ProviderId = keyof typeof PROVIDERS;
export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

/** What to say when someone comes back from Google or GitHub without being signed in. The code is in the address. */
export function signInProblem(code: string): string {
  switch (code.toLowerCase()) {
    case "access_denied":
      return "You weren’t signed in, because it was cancelled on the other site.";
    case "account_not_linked":
      return "That email already has an account here. Sign in the way you did before, then connect the other one on your account page.";
    case "account_already_linked_to_different_user":
      return "That one is already connected to a different account here.";
    case "email_not_found":
      return "That site didn’t share an email address, which an account here needs. Sign up with your email instead.";
    case "invite_needed":
      return "New accounts here need an invite code. Create one with your email and the code, then connect this on your account page.";
    case "too_many_accounts":
      return "Too many new accounts right now. Try again in a few minutes.";
    default:
      return "That didn’t work. Try again, or use your email and password.";
  }
}
