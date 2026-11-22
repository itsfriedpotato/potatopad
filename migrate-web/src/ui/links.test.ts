import { expect, test } from "vitest";
import { addressUrl, DEFAULT_EXPLORER, explorerUrl, footerLinks, tradeUrl, txUrl } from "./site";

const TOKEN = "0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD";
const HASH = `0x${"ab".repeat(32)}`;

test("the explorer base is the configured https one, a loopback one for tests, or the site's own explorer", () => {
  expect(explorerUrl({})).toBe(DEFAULT_EXPLORER);
  expect(explorerUrl({ VITE_EXPLORER_URL: "https://explorer.example.org/" })).toBe("https://explorer.example.org/");
  expect(explorerUrl({ VITE_EXPLORER_URL: "http://localhost:9/explorer" })).toBe("http://localhost:9/explorer");
  for (const bad of ["javascript:alert(1)", "http://explorer.example.org", "https://user:pw@explorer.example.org", "not a url"]) expect(explorerUrl({ VITE_EXPLORER_URL: bad })).toBe(DEFAULT_EXPLORER);
});

test("View transaction, the contract chips and Trade on Argus: built only from a real hash or address", () => {
  expect(txUrl("https://explorer.example.org/", HASH)).toBe(`https://explorer.example.org/tx/${HASH}`);
  expect(addressUrl("https://explorer.example.org", TOKEN)).toBe(`https://explorer.example.org/address/${TOKEN}`);
  expect(tradeUrl("https://argus.world/", TOKEN)).toBe(`https://argus.world/token/${TOKEN}`);
  expect(tradeUrl("http://localhost:9/argus-site", TOKEN)).toBe(`http://localhost:9/argus-site/token/${TOKEN}`);
  for (const bad of ["", "0x12", `${TOKEN}/../x`, `${TOKEN}?a=1`, "javascript:alert(1)"]) {
    expect(txUrl("https://explorer.example.org", bad)).toBeNull();
    expect(addressUrl("https://explorer.example.org", bad)).toBeNull();
    expect(tradeUrl("https://argus.world", bad)).toBeNull();
  }
  expect(txUrl("https://explorer.example.org", TOKEN)).toBeNull();
});

test("the footer's links are absolute links to the Argus site, in the site's order", () => {
  expect(footerLinks("https://argus.world/")).toEqual([
    { label: "Analytics", href: "https://argus.world/stats" },
    { label: "Brandkit", href: "https://argus.world/brandkit.zip" },
    { label: "Docs", href: "https://argus.world/docs" },
    { label: "For agents", href: "https://argus.world/apps/mcp" },
    { label: "Terms", href: "https://argus.world/terms" },
    { label: "Privacy", href: "https://argus.world/privacy" },
  ]);
});
