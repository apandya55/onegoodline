import type { Metadata } from "next";
import { Observatory } from "@/components/observatory";

export const metadata: Metadata = { title: "Taste" };
export default function Page() {
  return <Observatory />;
}
