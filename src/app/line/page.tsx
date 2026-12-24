import type { Metadata } from "next";
import { YourLine } from "@/components/your-line";

export const metadata: Metadata = { title: "Your line" };

export default function Page() {
  return <YourLine />;
}
