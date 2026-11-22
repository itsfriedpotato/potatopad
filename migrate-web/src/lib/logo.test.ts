import { expect, test } from "vitest";
import type { Address } from "viem";
import { imageGateway, logoFor, logoImage, MAX_DATA_LOGO, monogram, MONOGRAM_COLOURS } from "./logo";

const OLD = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as Address;
const NEW = "0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD" as Address;
const GATEWAY = "https://images.example.org";
const CID = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** The Argus site's rule, written out again: (hash * 31 + charCode) % 997 over the lower-cased address, then % 5. */
function siteIndex(address: string): number {
  let h = 0;
  for (let i = 0; i < address.length; i++) h = (h * 31 + address.toLowerCase().charCodeAt(i)) % 997;
  return h % 5;
}

test("the monogram: the symbol's first two letters on the site's colour for that address", () => {
  for (const a of [OLD, NEW]) {
    const m = monogram("KAIRO", a);
    expect(m.letters).toBe("KA");
    expect(m.index).toBe(siteIndex(a));
    expect(m.colour).toBe(MONOGRAM_COLOURS[siteIndex(a)]);
  }
  expect(monogram("KAIRO", OLD.toLowerCase() as Address)).toEqual(monogram("KAIRO", OLD));
  expect(monogram("X", OLD).letters).toBe("X");
  expect(MONOGRAM_COLOURS).toEqual(["#773cd6", "#975800", "#ad248c", "#007e78", "#ad4400"]);
});

test("the new token's logo is looked up by the new token's own address, never the old token's", () => {
  // Same symbol on both tokens, as in the design ($KAIRO old and new): each lookup still answers for its own address only.
  const oldLogo = logoFor(OLD, { symbol: "KAIRO", onChain: null, gateway: null, bundled: { [OLD.toLowerCase()]: "/old-kairo.png" } });
  const newLogo = logoFor(NEW, { symbol: "KAIRO", onChain: null, gateway: null, bundled: { [OLD.toLowerCase()]: "/old-kairo.png" } });
  expect(oldLogo).toMatchObject({ token: OLD, src: "/old-kairo.png", source: "bundled" });
  // The old token's bundled file is not used for the new token: it falls to its own monogram, seeded by its own address.
  expect(newLogo).toMatchObject({ token: NEW, src: null, source: "monogram" });
  expect(newLogo.monogram).toEqual(monogram("KAIRO", NEW));
  expect(oldLogo.monogram).toEqual(monogram("KAIRO", OLD));
  expect(logoFor.length).toBe(2);
});

test("the ladder: the token's own logo(), then a bundled file, then the monogram", () => {
  const bundled = { [NEW.toLowerCase()]: "/new.png" };
  expect(logoFor(NEW, { symbol: "NK", onChain: PNG, gateway: null, bundled })).toMatchObject({ src: PNG, source: "data" });
  expect(logoFor(NEW, { symbol: "NK", onChain: `ipfs://${CID}`, gateway: GATEWAY, bundled })).toMatchObject({ src: `${GATEWAY}/ipfs/${CID}`, source: "ipfs" });
  // No gateway configured: an ipfs logo is never drawn from anywhere, so the next rung applies.
  expect(logoFor(NEW, { symbol: "NK", onChain: `ipfs://${CID}`, gateway: null, bundled })).toMatchObject({ src: "/new.png", source: "bundled" });
  expect(logoFor(NEW, { symbol: "NK", onChain: `ipfs://${CID}`, gateway: null })).toMatchObject({ src: null, source: "monogram", monogram: { letters: "NK" } });
  expect(logoFor(NEW, { symbol: "NK", onChain: "https://elsewhere.example/logo.png", gateway: GATEWAY })).toMatchObject({ src: null, source: "monogram" });
});

test("what logo() returns is untrusted: only an inline png, jpeg or webp, or an ipfs address, ever becomes an image", () => {
  expect(logoImage(PNG, null)).toEqual({ kind: "data", src: PNG });
  expect(logoImage(` ${PNG.replace("png", "webp")} `, null)?.kind).toBe("data");
  expect(logoImage(`ipfs://${CID}/logo.png`, GATEWAY)).toEqual({ kind: "ipfs", src: `${GATEWAY}/ipfs/${CID}/logo.png` });
  const refused = [
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "data:text/html;base64,PGI+", "data:image/png,rawbytes", "data:image/png;base64,ab\"><script>", `data:image/png;base64,${"A".repeat(MAX_DATA_LOGO)}`,
    "https://elsewhere.example/a.png", "http://elsewhere.example/a.png", "javascript:alert(1)", `ipfs://${CID}/../../etc`, `ipfs://${CID}?x=1`, "ipfs://short", `ipfs://${CID}/a b`, `//elsewhere.example/${CID}`, "", "   ",
  ];
  for (const v of refused) expect(logoImage(v, GATEWAY), v.slice(0, 60)).toBeNull();
  expect(logoImage(null, GATEWAY)).toBeNull();
  expect(logoImage(undefined, GATEWAY)).toBeNull();
});

test("VITE_IMAGE_GATEWAY_URL: unset means no remote image; only an https address with a real host name is accepted", () => {
  expect(imageGateway({})).toBeNull();
  expect(imageGateway({ VITE_IMAGE_GATEWAY_URL: " " })).toBeNull();
  expect(imageGateway({ VITE_IMAGE_GATEWAY_URL: "https://images.example.org/" })).toBe("https://images.example.org");
  expect(imageGateway({ VITE_IMAGE_GATEWAY_URL: "https://images.example.org/base/" })).toBe("https://images.example.org/base");
  for (const bad of ["http://images.example.org", "https://user:pw@images.example.org", "https://localhost", "https://intranet", "https://images.example.org/?k=1", "https://images.example.org/#x", "javascript:alert(1)", "not a url", "data:text/html,x"]) {
    expect(imageGateway({ VITE_IMAGE_GATEWAY_URL: bad }), bad).toBeNull();
  }
  // A bare numeric host is refused too (built here so no such address is written in this file).
  expect(imageGateway({ VITE_IMAGE_GATEWAY_URL: `https://${[10, 0, 0, 1].join(".")}/` })).toBeNull();
});
