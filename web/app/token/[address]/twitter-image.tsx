import Image from "./opengraph-image";
import { SITE_NAME } from "@/lib/siteBrand";

// Twitter/X uses the same branded card as OpenGraph. Config is declared locally
// (Next can't statically read a re-exported `runtime`); only the renderer is shared.
export const runtime = "nodejs";
export const alt = `${SITE_NAME} token`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default Image;
