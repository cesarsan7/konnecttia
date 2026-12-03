import type { Metadata } from "next";
import { GuidesView } from "@/components/interno/GuidesView";

export const metadata: Metadata = { title: "Guías" };

export default function InternalGuidesPage() {
  return <GuidesView />;
}
