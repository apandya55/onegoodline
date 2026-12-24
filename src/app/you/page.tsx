import type { Metadata } from "next";
import { You } from "@/components/you";

export const metadata: Metadata = { title: "Reminders" };

export default function Page() {
  return <You />;
}
