import type { MetadataRoute } from "next";
import { SITE_NAME, SITE_VENUE_LABEL } from "@/lib/siteBrand";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${SITE_NAME}: token intelligence and launches`,
    short_name: SITE_NAME,
    description:
      `Launch a fixed-supply token straight into a permanently locked ${SITE_VENUE_LABEL} position.`,
    start_url: "/",
    display: "standalone",
    // The page is white now, so the PWA splash and the browser chrome have to be
    // white too. A dark theme_color here paints a black bar above a white app.
    background_color: "#FFFFFF",
    theme_color: "#FFFFFF",
    // /logo.png is the old potato mark. The ARGUS mark lives at /argus/logo.png,
    // which is also what app/icon.png and app/apple-icon.png were cut from.
    icons: [{ src: "/argus/logo.png", sizes: "any", type: "image/png" }],
  };
}
