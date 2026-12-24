import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";
import { signInProviders } from "@/lib/auth";
import { emailReady } from "@/lib/email";

export const metadata: Metadata = { title: "Join" };

async function SignUp() {
  await connection(); // INVITE_CODE is read at request time, not baked in at build
  const inviteRequired = !!process.env.INVITE_CODE?.trim(); // there is no way to send a code along to Google
  return <AuthForm mode="signup" inviteRequired={inviteRequired} canReset={emailReady()} providers={inviteRequired ? [] : signInProviders()} />;
}

export default function Page() {
  return (
    <Suspense>
      <SignUp />
    </Suspense>
  );
}
