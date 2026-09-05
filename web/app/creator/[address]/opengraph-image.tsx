import { readFileSync } from "fs";
import { join } from "path";
import { ImageResponse } from "next/og";
import { isAddress, getAddress } from "viem";
import { SITE_NAME, SITE_VERB_PAST } from "@/lib/siteBrand";

// The per-creator social card. Same family as the root card
// (app/opengraph-image.tsx): flat white ground, Arc's palette, the ARGUS mark
// read once from the local public/ asset. Deliberately NOT the root card's
// radial gradient, because depth here is a 1px rule and a panel tint, nothing
// else.
//
// `nodejs`, not `edge`: readFileSync needs a filesystem, and the logo is a
// bundled local file rather than a remote URL so there is no fetch to fail and
// no SSRF surface.
export const runtime = "nodejs";
export const alt = `${SITE_NAME} creator profile`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BG = "#FFFFFF";
const RULE = "#D5E0E7";
const INK = "#1B3158";
const BODY = "#41464C";
const ACCENT = "#664C88";

// The drawn ARGUS eye, used only if the real logo cannot be read, so a missing
// asset degrades to a plain card instead of a 500.
const ARGUS_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5.5" fill="#F4F6F8"/><path d="M1.5 12C1.5 12 6 5.5 12 5.5C18 5.5 22.5 12 22.5 12C22.5 12 18 18.5 12 18.5C6 18.5 1.5 12 1.5 12Z" stroke="#1B3158" stroke-width="1.6" stroke-linejoin="round" fill="none"/><circle cx="12" cy="12" r="4.5" fill="#664C88"/><circle cx="12" cy="12" r="2.1" fill="#1B3158"/><circle cx="13.5" cy="10.4" r="1.15" fill="#FFFFFF"/></svg>';

const LOGO_DATA_URI = (() => {
  try {
    const bytes = readFileSync(join(process.cwd(), "public", "argus", "logo.png"));
    return `data:image/png;base64,${bytes.toString("base64")}`;
  } catch {
    return `data:image/svg+xml;base64,${Buffer.from(ARGUS_SVG).toString("base64")}`;
  }
})();

type Props = { params: Promise<{ address: string }> };

export default async function Image({ params }: Props) {
  const { address: raw } = await params;
  const valid = isAddress(raw);
  const label = valid
    ? `${getAddress(raw).slice(0, 6)}…${getAddress(raw).slice(-4)}`
    : "Invalid address";

  return new ImageResponse(
    (
      <div
        style={{
          height: "100%",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: BG,
          color: INK,
          padding: 64,
          fontFamily: "sans-serif",
        }}
      >
        {/* Wordmark, matching the root card */}
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          {/* logo.png is portrait (456x712 ~ 0.64); height-fit to preserve ratio */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO_DATA_URI} width={41} height={64} alt="" />
          <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: INK, letterSpacing: 2 }}>
            {SITE_NAME}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", fontSize: 56, fontWeight: 700 }}>Creator profile</div>
          <div
            style={{
              display: "flex",
              fontSize: 40,
              fontFamily: "ui-monospace, monospace",
              color: ACCENT,
            }}
          >
            {label}
          </div>
        </div>

        <div style={{ display: "flex", borderTop: `1px solid ${RULE}`, paddingTop: 24, fontSize: 24, color: BODY }}>
          Coins {SITE_VERB_PAST} on {SITE_NAME} · existence metrics only
        </div>
      </div>
    ),
    { ...size },
  );
}
