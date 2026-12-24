import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME, TAGLINE } from "@/lib/brand";

export const metadata: Metadata = { title: "About and privacy", description: TAGLINE };

function Part({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-28 border-t border-rule py-8">
      <h2 className="display text-[1.5rem]">{title}</h2>
      <div className="mt-3 max-w-[62ch] space-y-3 text-ink-2">{children}</div>
    </section>
  );
}

export default function Page() {
  return (
    <div className="mx-auto max-w-3xl px-5 pt-6 sm:pt-10">
      <h1 className="display text-[2.15rem] sm:text-[2.8rem]">About {APP_NAME}</h1>
      <p className="serif mb-8 mt-4 max-w-[52ch] text-[1.2rem] leading-[1.5]">Most of what we read is gone by the next morning. This is a small site for reading one essay a day and holding on to a sentence of it.</p>

      <Part title="How it works">
        <p>Say how long you have and you get an essay that fits. When a sentence stays with you, tap it to keep it, and your day is done.</p>
        <p>Every essay has its own cover, a page of ruled lines with one that stands out. The days you read join up, so that line runs on through your week. Sentences you kept come back later with a few words missing, to see whether you still have them.</p>
        <p>Your picks follow what you finish and what you drop, with something from an unfamiliar field mixed in.</p>
      </Part>

      <Part title="Where the essays come from">
        <p>Some can be read here in full: older essays in the public domain in the United States, and newer ones whose authors allow anyone to republish them. Those name their license at the end.</p>
        <p>Everything else belongs to its author. You see a short preview here and read the essay on their site. If something of yours is here and shouldn’t be, <Link href="/you#feedback" className="link">write to us</Link> and it will come down.</p>
      </Part>

      <Part title="Privacy" id="privacy">
        <p>Without an account, your line and what you’ve opened stay in your browser. What you’ve opened is sent along when you ask for new picks, and it isn’t saved.</p>
        <p>With an account, the site stores your name, handle, email, a scrambled form of your password, what you read, and the lines and notes you keep. It also stores your time zone, so your day ends at the right hour, and the network address and browser of each device you’re signed in on.</p>
        <p>If you sign in with Google or GitHub, the site gets your name, your email address and your account number there. It can’t see anything else in that account. They can see that you signed in here.</p>
        <p>There are no ads and no visitor tracking. Your notes are private unless you publish them. Pictures inside an essay load from the site it came from, which can see that your browser asked for them.</p>
        <p>The site and its database run on rented servers, so those companies store the data on our behalf. If you turn on book briefs, the book and the goal you type go to an AI service to write one. If you turn on reminders, they travel through your browser maker’s notification service.</p>
        <p>
          You can download your notes or delete your account from <Link href="/account" className="link">your account page</Link>. Deleting erases your history, lines and notes. Feedback you sent stays, without your name on it.
        </p>
      </Part>

      <Part title="Say something">
        <p>This is a small project and what you tell us changes it.</p>
        <p>
          <Link href="/you#feedback" className="btn btn-quiet">
            Send feedback
          </Link>
        </p>
      </Part>
    </div>
  );
}
