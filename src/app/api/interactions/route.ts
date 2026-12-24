import { z } from "zod";
import { json, requireUser, route } from "@/lib/api";
import { recordBail, recordOpen, recordProgress, recordReaction, setSaved, setShelfVisibility } from "@/lib/reading";

const id = z.number().int().positive();
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open"), essayId: id }),
  z.object({
    action: z.literal("progress"),
    essayId: id,
    activeSecondsDelta: z.number().min(0).max(600).default(0),
    maxScroll: z.number().min(0).max(1).default(0),
    anchorBlock: z.number().int().min(0).nullable().optional(),
    anchorOffset: z.number().min(0).max(1).nullable().optional(),
  }),
  z.object({ action: z.literal("react"), essayId: id, reaction: z.enum(["forgettable", "worth", "sparked"]) }),
  z.object({ action: z.literal("bail"), essayId: id, window: z.enum(["5", "10", "20", "any"]).default("any") }),
  z.object({ action: z.literal("save"), essayId: id, saved: z.boolean() }),
  z.object({ action: z.literal("shelf"), essayId: id, isPublic: z.boolean() }),
]);

/** Every reading signal, scoped to the signed-in reader. */
export const POST = route(async ({ req, user }) => {
  const me = requireUser(user);
  const b = Body.parse(await req.json());
  switch (b.action) {
    case "open":
      return json({ state: await recordOpen(me.id, b.essayId) });
    case "progress":
      return json({ state: await recordProgress(me.id, b.essayId, b) });
    case "react":
      return json({ state: await recordReaction(me.id, b.essayId, b.reaction) });
    case "bail": {
      const { interaction, next } = await recordBail(me.id, b.essayId, b.window);
      return json({ state: interaction, next });
    }
    case "save":
      return json({ state: await setSaved(me.id, b.essayId, b.saved) });
    case "shelf":
      return json({ state: await setShelfVisibility(me.id, b.essayId, b.isPublic) });
  }
});
