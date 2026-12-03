import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GuideView, LinksView } from "@/components/interno/GuidesView";
import { GUIDE_INDEX, INTERNO_GUIDES } from "@/lib/interno/guides";

export const dynamicParams = false;

export function generateStaticParams() {
  return GUIDE_INDEX.map((entry) => ({ id: entry.id }));
}

export async function generateMetadata({
  params,
}: {
  readonly params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const entry = GUIDE_INDEX.find((item) => item.id === id);
  return { title: entry ? entry.titulo : "Guías" };
}

export default async function InternalGuidePage({
  params,
}: {
  readonly params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (id === "enlaces") return <LinksView />;
  const guide = INTERNO_GUIDES.find((item) => item.id === id);
  if (!guide) notFound();
  return <GuideView guide={guide} />;
}
