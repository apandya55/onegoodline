import { z } from "zod";
import { json, requireUser, route } from "@/lib/api";
import { setCalibration } from "@/lib/reading";
import { updateSettings } from "@/lib/settings";
import { getCalibrationChoices } from "@/lib/taste";

export const GET = route(async () => json({ choices: await getCalibrationChoices() }));

const Body = z.object({ essayIds: z.array(z.number().int().positive()).max(5).default([]), skipped: z.boolean().default(false) });

/** Store 2–3 picks as gentle positive signals, or record that the reader skipped. */
export const POST = route(async ({ req, user }) => {
  const me = requireUser(user);
  const body = Body.parse(await req.json());
  const picked = body.skipped ? 0 : await setCalibration(me.id, body.essayIds);
  await updateSettings(me.id, { calibration: body.skipped || picked === 0 ? "skipped" : "done" });
  return json({ picked });
});
