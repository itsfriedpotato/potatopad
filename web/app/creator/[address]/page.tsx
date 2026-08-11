import type { Metadata } from "next";
import { isAddress, getAddress } from "viem";
import { shortAddress } from "@/lib/format";
import { CreatorPageClient } from "./CreatorPageClient";
import { SITE_NAME, SITE_VERB_PAST } from "@/lib/siteBrand";

type Props = { params: Promise<{ address: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address: raw } = await params;
  if (!isAddress(raw)) {
    return { title: `Creator · ${SITE_NAME}` };
  }
  const address = getAddress(raw);
  const label = shortAddress(address);
  return {
    title: `Creator ${label} · ${SITE_NAME}`,
    description: `Coins ${SITE_VERB_PAST} on ${SITE_NAME} by ${label}. Existence metrics from on-chain TokenCreated events — not volume or holdings.`,
    openGraph: {
      title: `Creator ${label} · ${SITE_NAME}`,
      description: `${SITE_NAME} creator profile for ${label}.`,
    },
  };
}

export default async function CreatorPage({ params }: Props) {
  const { address } = await params;
  return <CreatorPageClient address={address} />;
}
