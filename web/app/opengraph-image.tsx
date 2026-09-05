import { readFileSync } from "fs";
import { join } from "path";
import { ImageResponse } from "next/og";
import { SITE_NAME, SITE_TITLE } from "@/lib/siteBrand";

// The ROOT social card for ARGUS: the preview shown when the homepage is
// shared. No network fetch: the logo is read once from the local public/ asset
// (a trusted bundled file, not a remote URL, so there's no SSRF surface) and
// everything else is drawn with CSS, so the card renders identically offline.
// Palette mirrors the per-token card (token/[address]/opengraph-image.tsx) so
// both previews read as one family.
export const runtime = "nodejs";
export const alt = SITE_TITLE;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BG = "#FFFFFF";
const CARD = "#F4F6F8";
const BORDER = "#D5E0E7";
const ACCENT = "#664C88";
const TEXT = "#1B3158";
const MUTED = "#41464C";

// The real site logo (public/argus/logo.png), read once at module load and inlined as
// a data URI so Satori never has to fetch it. If the read ever fails we fall back
// to the drawn ARGUS eye so the card can't 500.
const ARGUS_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5.5" fill="#F4F6F8"/><path d="M1.5 12C1.5 12 6 5.5 12 5.5C18 5.5 22.5 12 22.5 12C22.5 12 18 18.5 12 18.5C6 18.5 1.5 12 1.5 12Z" stroke="#1B3158" stroke-width="1.6" stroke-linejoin="round" fill="none"/><circle cx="12" cy="12" r="4.5" fill="#664C88"/><circle cx="12" cy="12" r="2.1" fill="#1B3158"/><circle cx="13.5" cy="10.4" r="1.15" fill="#FFFFFF"/></svg>';
const ARGUS_DATA_URI = `data:image/svg+xml;base64,${Buffer.from(ARGUS_SVG).toString("base64")}`;

const LOGO_DATA_URI = (() => {
  try {
    const bytes = readFileSync(join(process.cwd(), "public", "argus", "logo.png"));
    return `data:image/png;base64,${bytes.toString("base64")}`;
  } catch {
    return ARGUS_DATA_URI;
  }
})();

const PILLS = ["Locked LP forever", "Give to the poor"];

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: `radial-gradient(1200px 600px at 80% -10%, #F4F6F8 0%, ${BG} 55%)`,
          padding: "64px 72px",
          fontFamily: "sans-serif",
        }}
      >
        {/* Header: wordmark */}
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          {/* logo.png is portrait (456x712 ~ 0.64); height-fit to preserve ratio */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO_DATA_URI} width={61} height={96} alt="" />
          <div style={{ display: "flex", fontSize: 46, fontWeight: 800, color: TEXT }}>
            {SITE_NAME}
          </div>
        </div>

        {/* Middle: the pitch */}
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 1000 }}>
          <div
            style={{
              display: "flex",
              fontSize: 68,
              fontWeight: 800,
              color: TEXT,
              lineHeight: 1.08,
            }}
          >
            Plant a coin. It lands in a locked Uniswap V3 position.
          </div>
          <div style={{ display: "flex", fontSize: 34, color: "#41464C", marginTop: 24 }}>
            Live and tradable from the first block.
          </div>

          {/* Feature pills */}
          <div style={{ display: "flex", alignItems: "center", gap: 16, marginTop: 40 }}>
            {PILLS.map((label) => (
              <div
                key={label}
                style={{
                  display: "flex",
                  fontSize: 28,
                  color: "#41464C",
                  background: CARD,
                  border: `1px solid ${BORDER}`,
                  borderRadius: 14,
                  padding: "10px 22px",
                }}
              >
                {label}
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: ACCENT }}>
            argus
          </div>
          <div style={{ display: "flex", fontSize: 26, color: MUTED }}>
            single-sided liquidity · locked forever
          </div>
        </div>
      </div>
    ),
    { ...size },
  );
}
