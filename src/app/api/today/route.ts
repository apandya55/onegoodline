import { json, route } from "@/lib/api";
import { getToday, markSeen } from "@/lib/day";

/** Today's state, the run and the last seven days. Null for guests, who have nothing to keep a run in. */
export const GET = route(async ({ user, tz }) => {
  if (!user) return json({ today: null });
  await markSeen(user.id, tz);
  return json({ today: await getToday(user.id, tz) });
});
