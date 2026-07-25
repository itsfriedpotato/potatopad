/**
 * Per-network Uniswap V3 addresses, keyed by HARDHAT NETWORK NAME.
 *
 * This was previously copy-pasted verbatim into both scripts/deploy.ts and
 * scripts/deploy-curve.ts, so adding a chain meant editing two maps and adding
 * a chain to only one was a silent failure. It lives here now; both import it.
 *
 * A network absent from this map is either local (the deploy scripts provision a
 * throwaway stack) or unsupported (the scripts throw).
 *
 * Adding a chain: the three addresses must be verified against each other on the
 * target chain BEFORE deploying, since the pad's constructor only checks some of
 * it. See `assertV3Stack` below and docs/ADDING_A_CHAIN.md.
 */
export type V3Stack = { factory: string; npm: string; weth: string };

export const CANONICAL: Record<string, V3Stack> = {
  // https://developers.uniswap.org/contracts/v3/reference/deployments/base-deployments
  baseSepolia: {
    factory: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
    npm: "0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2",
    weth: "0x4200000000000000000000000000000000000006",
  },
  // Robinhood Chain mainnet (chainId 4663). Uniswap V3 lives at NON-canonical
  // addresses here.
  robinhoodMainnet: {
    factory: "0x1f7d7550b1b028f7571e69a784071f0205fd2efa",
    npm: "0x73991a25c818bf1f1128deaab1492d45638de0d3",
    weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
  },
  // Arc testnet (chainId 5042002). Arc ships NO Uniswap at all: the canonical v3
  // factory/NPM/router/quoter and the canonical v4 PoolManager all have zero code
  // there. This stack is OURS, provisioned by scripts/deploy-univ3.ts, and `weth`
  // is a WrappedNative deployed as WUSDC wrapping Arc's native USDC.
  //
  // Fill these in from deployments.univ3.arcTestnet.json after running:
  //   npx hardhat run scripts/deploy-univ3.ts --network arcTestnet
  arcTestnet: {
    factory: process.env.ARC_V3_FACTORY || "",
    npm: process.env.ARC_V3_NPM || "",
    weth: process.env.ARC_WRAPPED_NATIVE || "",
  },
  // Local rehearsal of the Arc deploy (see the arcLocal network in
  // hardhat.config.ts). Same env vars, so the flow is identical to the real one.
  arcLocal: {
    factory: process.env.ARC_V3_FACTORY || "",
    npm: process.env.ARC_V3_NPM || "",
    weth: process.env.ARC_WRAPPED_NATIVE || "",
  },
  // Arc MAINNET — pre-wired, empty until Circle ships (they target summer 2026).
  //
  // Expect an OFFICIAL Uniswap V3 deployment at chain-specific addresses via the
  // UAC governance process, which is how it landed on the other stablecoin-gas
  // chain, Stable: https://docs.stable.xyz/en/reference/dexes. The pads are V3
  // contracts, so that deployment is directly usable — paste its addresses into
  // these three env vars and deploy-curve.ts works unchanged.
  //
  // Two things to check before trusting an official deployment here:
  //   1. factory.feeAmountTickSpacing(10000) != 0 — the pad hardcodes the 1% tier
  //   2. NPM.factory() and its wrapped-native getter point back at 1 and 3
  // (deploy-univ3.ts asserts both; verify-deploy.ts re-checks after the pad lands)
  //
  // If Uniswap ships only v4 on Arc, the pads cannot use it and we deploy our own
  // V3 exactly as on testnet: `npx hardhat run scripts/deploy-univ3.ts`.
  arcMainnet: {
    factory: process.env.ARC_MAINNET_V3_FACTORY || "",
    npm: process.env.ARC_MAINNET_V3_NPM || "",
    weth: process.env.ARC_MAINNET_WRAPPED_NATIVE || "",
  },
};

/**
 * Arc MAINNET does not exist yet (Circle targets summer 2026).
 *
 * When it ships, Uniswap is expected to arrive through the same route it took on
 * other stablecoin-gas chains: an official Uniswap V3 deployment at
 * chain-specific (non-canonical) addresses via the UAC governance process. See
 * https://docs.stable.xyz/en/reference/dexes for the precedent. At that point add
 * an `arcMainnet` entry here with the official addresses and an `arcMainnet`
 * network in hardhat.config.ts. No other code changes are needed.
 *
 * If Uniswap ships only v4 on Arc, this stays our own V3 deployment instead: the
 * pads use v3 pools directly (IUniswapV3Pool.swap with their own callback plus
 * the NFT position manager) and cannot target v4's singleton PoolManager without
 * a rewrite.
 */

/** True when the network has a usable, fully-populated V3 stack configured. */
export function hasV3Stack(networkName: string): boolean {
  const s = CANONICAL[networkName];
  return !!s && !!s.factory && !!s.npm && !!s.weth;
}

/**
 * Resolves the V3 stack for a network, with an actionable error when it is
 * missing or half-configured (the Arc entries read from env, so an unset var
 * would otherwise surface as a confusing zero-address constructor revert).
 */
export function requireV3Stack(networkName: string): V3Stack {
  const s = CANONICAL[networkName];
  if (!s) {
    throw new Error(`no Uniswap V3 addresses configured for network '${networkName}'`);
  }
  const missing = (["factory", "npm", "weth"] as const).filter((k) => !s[k]);
  if (missing.length) {
    throw new Error(
      `Uniswap V3 stack for '${networkName}' is missing: ${missing.join(", ")}.\n` +
        `  Provision one with:  npx hardhat run scripts/deploy-univ3.ts --network ${networkName}\n` +
        `  then export ARC_V3_FACTORY / ARC_V3_NPM / ARC_WRAPPED_NATIVE (or hardcode them here).`,
    );
  }
  return s;
}
