import type { Metadata } from "next";
import { DemoDirector } from "@/features/demo-director/DemoDirector";

export const metadata: Metadata = {
  title: "Demo Director · Murmur",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function DemoDirectorPage() {
  return <DemoDirector />;
}
