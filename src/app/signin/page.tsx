import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";
import { signInProviders } from "@/lib/auth";
import { emailReady } from "@/lib/email";

export const metadata: Metadata = { title: "Sign in" };

async function SignIn() {
  await connection(); // whether email and Google are set up is known at request time
  return <AuthForm mode="signin" canReset={emailReady() || process.env.NODE_ENV !== "production"} providers={signInProviders()} />;
}

export default function Page() {
  return (
    <Suspense>
      <SignIn />
    </Suspense>
  );
}
