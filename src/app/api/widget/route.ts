import { HttpError, json, rateLimit, requireUser, route } from "@/lib/api";
import { removeWidgetKey, widgetData, widgetOwner } from "@/lib/widget";

/** What the phone widget shows. It has no session, only its own key, and can read nothing but this. */
export const GET = route(async ({ req }) => {
  const userId = await widgetOwner(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));
  if (!userId) throw new HttpError(401, "This widget key no longer works. Make a new one in One Good Line.");
  rateLimit(`widget:${userId}`, 240);
  return json(await widgetData(userId));
});

export const DELETE = route(async ({ user }) => {
  await removeWidgetKey(requireUser(user).id);
  return json({ ok: true });
});
