import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForgotForm } from "@/components/auth-form";
import { emailReady } from "@/lib/email";

export const metadata: Metadata = { title: "Reset your password", robots: { index: false } };

async function Forgot() {
  await connection();
  if (!emailReady()) notFound(); // it could only promise an email that never arrives
  return <ForgotForm />;
}

export default function Page() {
  return (
    <Suspense>
      <Forgot />
    </Suspense>
  );
}
