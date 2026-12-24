import { connection } from "next/server";
import { errorResponse, limitBody } from "@/lib/api";
import { getAuth } from "@/lib/auth";

// better-auth owns /api/auth/*: sign-up, sign-in, sign-out, session.
async function handler(req: Request): Promise<Response> {
  await connection();
  try {
    return await getAuth().handler(await limitBody(req));
  } catch (err) {
    return errorResponse(err);
  }
}

export { handler as GET, handler as POST };
