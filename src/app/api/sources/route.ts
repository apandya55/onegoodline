import { json, route } from "@/lib/api";
import { observatory } from "@/lib/observatory";

export const GET = route(async ({ user }) => json({ sources: (await observatory({ userId: user?.id ?? null })).sources }));
