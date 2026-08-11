import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SITE_NAME } from "@/lib/siteBrand";

export const metadata: Metadata = {
  title: `Feedback · ${SITE_NAME}`,
  description:
    `Post and upvote feedback on ${SITE_NAME}. Token-holder governance, gasless voting, and a weekly reward pot for the best ideas.`,
  alternates: { canonical: "/feedback" },
};

export default function FeedbackLayout({ children }: { children: ReactNode }) {
  return children;
}
