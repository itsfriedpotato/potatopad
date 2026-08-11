import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * NEXT_PUBLIC_SITE_DEX decides which coins a deployment shows AT ALL, so the two
 * properties that matter are opposites and both have to hold:
 *
 *   unset  -> every pad, byte-identical to the behaviour before the flag existed.
 *             potato.fm runs unset. A regression here silently deletes ten pads'
 *             worth of coins from a live site.
 *   set    -> only that venue's pads. higher.fm runs "slipstream". A regression
 *             here puts every potato.fm coin on higher.fm's Discover feed.
 *
 * The flag is read once at module load, so each case needs its own module
 * instance. The cache-busting query string is what makes the second import
 * re-evaluate rather than hand back the first one's frozen constant.
 */
const ROBINHOOD = 4663;

/** The higher.fm pad, currently the only slipstream deployment. */
const HIGHER_PAD = "0x8665c5d0Dd48D2891Ed417c6B89EC044C08A5C5C";

/**
 * SITE_DEX does not travel alone. Scoping to a venue with no pad ON that venue
 * yields a site with zero pads and therefore zero coins — it fails SILENTLY,
 * looking exactly like "nothing has launched yet". The third variable is what
 * puts the primary pad on the scoped venue, so the three move together or the
 * deployment is empty.
 */
const HIGHER_ENV = {
  NEXT_PUBLIC_SITE_DEX: "slipstream",
  NEXT_PUBLIC_CURVE_PAD_DEX_ROBINHOOD: "slipstream",
  NEXT_PUBLIC_CURVE_PAD_ADDRESS_ROBINHOOD: HIGHER_PAD,
};

async function loadConfig(env: Record<string, string> | undefined, tag: string) {
  const keys = [
    "NEXT_PUBLIC_SITE_DEX",
    "NEXT_PUBLIC_CURVE_PAD_DEX_ROBINHOOD",
    "NEXT_PUBLIC_CURVE_PAD_ADDRESS_ROBINHOOD",
  ];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, env ?? {});
  try {
    return await import(`./config.js?scope=${tag}`);
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k] as string;
    }
  }
}

test("unset shows every venue, so potato.fm is untouched", async () => {
  const cfg = await loadConfig(undefined, "unset");
  const pads = cfg.allPadDeployments(ROBINHOOD);

  assert.equal(cfg.SITE_DEX, undefined);
  // The ten retired Uniswap pads are the whole point: they carry every coin
  // potato.fm has ever launched.
  const univ3 = pads.filter((p: { dex?: string }) => (p.dex ?? "univ3") === "univ3");
  assert.ok(univ3.length >= 5, `expected the legacy Uniswap pads, saw ${univ3.length}`);
});

test("slipstream drops every Uniswap pad, so higher.fm shows only its own coins", async () => {
  const cfg = await loadConfig(HIGHER_ENV, "higher");
  const pads = cfg.allPadDeployments(ROBINHOOD);

  assert.equal(cfg.SITE_DEX, "slipstream");
  assert.ok(pads.length > 0, "higher.fm must still see its own pad");
  for (const p of pads) {
    assert.equal(
      p.dex ?? "univ3",
      "slipstream",
      `${p.address} is a ${p.dex ?? "univ3"} pad and must not appear on higher.fm`,
    );
  }
});

test("the filter only ever REMOVES pads, never invents one", async () => {
  // Same pad env in both loads; SITE_DEX is the only thing that moves. Comparing
  // across different pad configs would prove nothing, since the higher pad is
  // absent from an unscoped build that was never told its address.
  const openEnv = { ...HIGHER_ENV };
  delete (openEnv as Record<string, string>).NEXT_PUBLIC_SITE_DEX;

  const scoped = await loadConfig(HIGHER_ENV, "higher2");
  const open = await loadConfig(openEnv, "open2");

  const scopedAddrs = scoped
    .allPadDeployments(ROBINHOOD)
    .map((p: { address: string }) => p.address.toLowerCase());
  const openAddrs = open
    .allPadDeployments(ROBINHOOD)
    .map((p: { address: string }) => p.address.toLowerCase());

  assert.ok(scopedAddrs.length > 0);
  assert.ok(
    openAddrs.length > scopedAddrs.length,
    "the unscoped build must carry strictly more pads, or the filter is doing nothing",
  );
  for (const a of scopedAddrs) {
    assert.ok(openAddrs.includes(a), `${a} appeared only when scoped`);
  }
});
