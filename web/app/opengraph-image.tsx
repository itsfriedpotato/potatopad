import { readFileSync } from "fs";
import { join } from "path";
import { ImageResponse } from "next/og";
import { SITE_NAME, SITE_TITLE } from "@/lib/siteBrand";

// The ROOT social card for potato.fm — the preview shown when the homepage is
// shared. No network fetch: the logo is read once from the local public/ asset
// (a trusted bundled file, not a remote URL, so there's no SSRF surface) and
// everything else is drawn with CSS, so the card renders identically offline.
// Palette mirrors the per-token card (token/[address]/opengraph-image.tsx) so
// both previews read as one family.
export const runtime = "nodejs";
export const alt = SITE_TITLE;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BG = "#0c0a09";
const CARD = "#1c1917";
const BORDER = "#44403c";
const AMBER = "#f59e0b";
const TEXT = "#fafafa";
const MUTED = "#a3a3a3";

// The real site logo (public/logo.png), read once at module load and inlined as
// a data URI so Satori never has to fetch it. If the read ever fails we fall back
// to the drawn potato mark (app/icon.svg) so the card can't 500.
const POTATO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5.5" fill="#1c1917"/><path d="M15.5 4C19.5 4.5 22 8 21.5 13C21 18 17.5 21 12 20.5C6.5 20 2 16.5 2.5 11.5C3 6.5 7.5 3.5 15.5 4Z" fill="#f59e0b"/><circle cx="8" cy="10" r="1" fill="#171717" opacity="0.6"/><circle cx="15" cy="14" r="1.5" fill="#171717" opacity="0.6"/><circle cx="12" cy="7" r="0.75" fill="#171717" opacity="0.6"/><circle cx="18" cy="9" r="1" fill="#171717" opacity="0.6"/><circle cx="9" cy="15" r="1.25" fill="#171717" opacity="0.6"/></svg>';
const POTATO_DATA_URI = `data:image/svg+xml;base64,${Buffer.from(POTATO_SVG).toString("base64")}`;

const LOGO_DATA_URI = (() => {
  try {
    const bytes = readFileSync(join(process.cwd(), "public", "logo.png"));
    return `data:image/png;base64,${bytes.toString("base64")}`;
  } catch {
    return POTATO_DATA_URI;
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
          background: `radial-gradient(1200px 600px at 80% -10%, #292524 0%, ${BG} 55%)`,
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
          <div style={{ display: "flex", fontSize: 34, color: "#d6d3d1", marginTop: 24 }}>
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
                  color: "#e7e5e4",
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
          <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: AMBER }}>
            potato.fm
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
