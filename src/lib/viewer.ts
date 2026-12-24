import { headers } from "next/headers";
import { connection } from "next/server";
import { cache } from "react";
import { getSessionUser, type SessionUser } from "@/lib/auth";

/** The signed-in reader for this request, or null. Looked up once per request, however many components ask. */
export const getViewer = cache(async (): Promise<SessionUser | null> => {
  await connection();
  return getSessionUser(await headers());
});
