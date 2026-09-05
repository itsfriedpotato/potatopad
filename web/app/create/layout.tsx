import type { Metadata } from "next";
import { SITE_NAME, SITE_VENUE_LABEL, SITE_VERB_TITLE } from "@/lib/siteBrand";

export const metadata: Metadata = {
  title: `${SITE_VERB_TITLE} a token · ${SITE_NAME}`,
  description:
    `Launch a fixed-supply token straight into a permanently locked ${SITE_VENUE_LABEL} position, live and tradable from the first block.`,
  alternates: { canonical: "/create" },
};

export default function CreateLayout({ children }: { children: React.ReactNode }) {
  return children;
}
