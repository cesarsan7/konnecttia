import type { Metadata } from "next";
import { GuidesIndex } from "@/components/interno/GuidesView";

export const metadata: Metadata = { title: "Guías" };

export default function InternalGuidesPage() {
  return <GuidesIndex />;
}
