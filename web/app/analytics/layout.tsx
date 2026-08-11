import type { Metadata } from "next";
import { SITE_NAME } from "@/lib/siteBrand";

export const metadata: Metadata = {
  title: `Analytics · ${SITE_NAME}`,
  description:
    `Live stats across every token launched on ${SITE_NAME} — all-time volume and trades, 24h activity, market cap, and permanently locked liquidity.`,
  alternates: { canonical: "/analytics" },
};

export default function AnalyticsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
