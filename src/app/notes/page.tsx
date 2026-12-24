import type { Metadata } from "next";
import { Vault } from "@/components/vault";

export const metadata: Metadata = { title: "Notes" };
export default function Page() {
  return <Vault />;
}
