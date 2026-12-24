import { json, rateLimit, requireUser, route } from "@/lib/api";
import { pushTo } from "@/lib/push";

/** Sends one now, so a reader can see that it works. */
export const POST = route(async ({ user }) => {
  const me = requireUser(user);
  rateLimit(`push-test:${me.id}`, 10);
  const sent = await pushTo(me.id, { title: "Notifications are on", body: "This is what a nudge looks like. Tap it to open today’s essay.", url: "/", tag: "onegoodline-test" });
  return json({ sent });
});
