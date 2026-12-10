import type { Metadata } from "next";
import { CashView } from "@/components/panel/cash/CashView";

export const metadata: Metadata = { title: "Caja" };

export default function CashPage() {
  return <CashView />;
}
