import { findEssayCollisions } from "@/lib/collisions";
import { intParam, json, route } from "@/lib/api";

/** Past highlights and notes (the reader's own, from other essays) that this essay collides with. */
export const GET = route<{ id: string }>(async ({ params, user }) => {
  const id = intParam(params.id);
  return json({ collisions: user ? await findEssayCollisions(user.id, id) : [] });
});
