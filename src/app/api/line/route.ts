import { z } from "zod";
import { json, requireUser, route } from "@/lib/api";
import { getMonth } from "@/lib/day";

const Query = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable() });

/** One month of days, with the lines kept in it. */
export const GET = route(async ({ req, user, tz }) => {
  const me = requireUser(user);
  const { month } = Query.parse({ month: new URL(req.url).searchParams.get("month") });
  return json(await getMonth(me.id, tz, month));
});
