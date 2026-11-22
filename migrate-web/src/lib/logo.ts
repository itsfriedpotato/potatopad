/**
 * A token's logo, looked up for one token by that token's own address. The new token's logo and ticker are read from the new token,
 * never copied from the old one (design, build notes): `logoFor` takes one address and uses nothing else.
 *
 * The ladder, first that applies:
 *   1. the token's own on-chain logo() (lib/reads.ts tokenLogo): an inline data: image, or an ipfs:// address drawn through the one image
 *      gateway named by VITE_IMAGE_GATEWAY_URL. With that key unset no remote image is ever drawn.
 *   2. a file bundled with the page for that address (BUNDLED_LOGOS).
 *   3. the Argus site's monogram: the first two letters of the symbol on one of five colours picked by the site's hash of the address.
 * The monogram is always returned too: it is drawn first and the image over it once it has pixels, so a refused image costs nothing.
 * What a token returns from logo() is untrusted text: only the two forms below are ever turned into an image address.
 */
import type { Address } from "viem";

/** The site's five avatar colours (white ink), in its order. */
export const MONOGRAM_COLOURS = ["#773cd6", "#975800", "#ad248c", "#007e78", "#ad4400"] as const;

export interface Monogram {
  letters: string;
  colour: (typeof MONOGRAM_COLOURS)[number];
  index: number;
}

/** The site's rule: hash = (hash * 31 + charCode) % 997 over the lower-cased address, then hash % 5. */
export function monogram(symbol: string, address: Address): Monogram {
  let hash = 0;
  for (const ch of address.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
  const index = hash % MONOGRAM_COLOURS.length;
  return { letters: symbol.slice(0, 2), colour: MONOGRAM_COLOURS[index], index };
}

/** Largest inline image accepted from logo(), in characters of the whole data: address. */
export const MAX_DATA_LOGO = 64 * 1024;
const DATA_IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
/** ipfs://<cid>, optionally with a plain path (no segment made only of dots). CIDv0 (Qm...) or CIDv1 in base32 or base36: letters and digits only. */
const IPFS = /^ipfs:\/\/([A-Za-z0-9]{46,128})((?:\/(?!\.+(?:\/|$))[A-Za-z0-9._-]{1,128}){0,8})$/;

/**
 * VITE_IMAGE_GATEWAY_URL, or null. The site's rule for a remote image host: https only, a real dotted host name, no credentials, not
 * localhost and not a bare numeric host. Anything else is treated as unset, so the page falls back to monograms rather than draw from
 * somewhere odd.
 */
export function imageGateway(env: Record<string, string | undefined>): string | null {
  const v = env.VITE_IMAGE_GATEWAY_URL?.trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return null;
    if (!u.hostname.includes(".") || u.hostname === "localhost" || /^[0-9.]+$/.test(u.hostname) || u.hostname.includes(":")) return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** The image address for what a token's logo() returned, or null when it is not one of the accepted forms. */
export function logoImage(onChain: string | null | undefined, gateway: string | null): { kind: "data" | "ipfs"; src: string } | null {
  if (typeof onChain !== "string") return null;
  const v = onChain.trim();
  if (v.length <= MAX_DATA_LOGO && DATA_IMAGE.test(v)) return { kind: "data", src: v };
  const ipfs = IPFS.exec(v);
  if (ipfs && gateway) return { kind: "ipfs", src: `${gateway}/ipfs/${ipfs[1]}${ipfs[2]}` };
  return null;
}

/** Files bundled with the page, by lower-cased token address (src/theme/tokens/). Empty until the owner sends a logo file. */
export const BUNDLED_LOGOS: Readonly<Record<string, string>> = {};

export interface TokenLogo {
  /** The token this logo is for: the only address the lookup used. */
  token: Address;
  /** The image to draw over the monogram, or null. */
  src: string | null;
  source: "data" | "ipfs" | "bundled" | "monogram";
  monogram: Monogram;
}

export interface LogoFacts {
  /** The token's own symbol, already filtered for display. */
  symbol: string;
  /** What this token's own logo() returned; null when it has none or it couldn't be read. */
  onChain: string | null;
  gateway: string | null;
  bundled?: Readonly<Record<string, string>>;
}

export function logoFor(token: Address, f: LogoFacts): TokenLogo {
  const mono = monogram(f.symbol, token);
  const image = logoImage(f.onChain, f.gateway);
  if (image) return { token, src: image.src, source: image.kind, monogram: mono };
  const file = (f.bundled ?? BUNDLED_LOGOS)[token.toLowerCase()];
  if (file) return { token, src: file, source: "bundled", monogram: mono };
  return { token, src: null, source: "monogram", monogram: mono };
}
