import { getAuth } from "@/lib/auth";
import type { SessionUser } from "@/lib/auth";

export async function signUp(handle: string): Promise<{ cookie: string; user: SessionUser }> {
  const res = await getAuth().api.signUpEmail({
    body: { email: `${handle}@example.com`, password: "correct-horse-battery", name: handle, handle },
    returnHeaders: true,
  });
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const u = res.response.user as typeof res.response.user & { handle: string; bio?: string | null };
  return { cookie, user: { id: u.id, name: u.name, email: u.email, handle: u.handle, bio: u.bio ?? null } };
}

export function req(url: string, init: { method?: string; body?: unknown; cookie?: string } = {}): Request {
  return new Request(`http://localhost:3000${url}`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

export const params = <T>(p: T) => ({ params: Promise.resolve(p) });
