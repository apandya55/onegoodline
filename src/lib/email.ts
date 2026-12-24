import { Resend } from "resend";
import { config } from "@/lib/config";
import { APP_NAME } from "@/lib/brand";

export const emailReady = () => !!config.email.resendKey && !!config.email.from;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export async function sendPasswordReset(to: string, name: string, url: string): Promise<void> {
  if (!emailReady()) {
    if (process.env.NODE_ENV !== "production" || process.env.PRINT_RESET_LINKS === "1") console.log(`[email] password reset link: ${url}`);
    return;
  }
  const { error } = await new Resend(config.email.resendKey).emails.send({
    from: config.email.from!,
    to,
    subject: `Reset your ${APP_NAME} password`,
    text: `Hi ${name},\n\nSet a new password here: ${url}\n\nThe link works for one hour. If you didn’t ask for it, ignore this email and nothing changes.`,
    html: `<p>Hi ${esc(name)},</p><p><a href="${esc(url)}">Set a new password</a></p><p>The link works for one hour. If you didn’t ask for it, ignore this email and nothing changes.</p>`,
  });
  if (error) console.error("[email] password reset failed:", error.message);
}
