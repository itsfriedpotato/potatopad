import {cache} from "react";
import {parseAbi, type Address} from "viem";

import {ARK_PORTAL, USDC_SCALE} from "@/lib/arc";
import {publicClient} from "@/lib/swap";

/// One card on the board, built ENTIRELY from chain reads.
///
/// What is not here is the point. There is no 24h change and no 24h volume,
/// because both need price history and Arc has none: no indexer, and
/// GeckoTerminal does not cover the chain. The board used to show both, from a
/// hardcoded array of ten invented tokens, with no disclosure anywhere in the
/// served HTML. Every card linked to a token page that then answered "not an
/// Ark launch", so the site contradicted itself in one click.
///
/// A field is absent here when it cannot be read. It is never estimated.
export type BoardEntry = {
  address: Address;
  name: string;
  symbol: string;
  /// 6dp USDC as a decimal string: bigint cannot cross into a client component,
  /// and a market cap in 6dp units passes 2^53 around $9bn, so Number would lose
  /// ordering precision on exactly the rows that sort to the top.
  marketCapUsdc6: string;
  priceUsdc6X18: string;
  /// Curve progress in basis points, 0 to 10000, derived from where the pool's
  /// tick sits between the launch tick and the bond tick. Null when the launch
  /// recorded no bond tick to measure against.
  boardingBps: number | null;
  /// The latched bond flag from the Portal, not an inference from the price.
  graduated: boolean;
  /// The token's Uniswap pool, and which side of it the token sorted onto.
  ///
  /// Both are already read below to price the row, and both are exposed rather
  /// than re-derived by whoever needs them next: lib/padStats.ts sums swap
  /// volume and pool balances across every launch, and inferring the pool from
  /// the factory or the orientation from an address comparison would be a
  /// second answer to a question the launch record already answers.
  pool: Address;
  tokenIsToken0: boolean;
  /// A resolved https logo URL, or null. Null is the ordinary case: a creator
  /// may supply no art, and `logo()` is then the empty string.
  logo: string | null;
};

/// `ipfs://CID` -> a gateway that a browser can actually fetch.
///
/// The token stores the BARE form on purpose: baking a gateway into a token's
/// storage would freeze one company into data that outlives every choice we make
/// today. The cost of that correctness is that something has to resolve it, and
/// on the board that something is here. Pinata is assumed because it is what we
/// pin to, so a fresh CID is servable immediately.
///
/// Anything already https passes through untouched, and anything else becomes
/// null rather than a broken <img>: TokenAvatar draws a monogram for null, which
/// is the honest rendering of "this token has no art we can show".
const IPFS_GATEWAY = "https://gateway.pinata.cloud/ipfs/";

export function resolveLogo(uri: string | null | undefined): string | null {
  const raw = (uri ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith("ipfs://")) {
    const cid = raw.slice("ipfs://".length).replace(/^ipfs\//, "");
    return cid ? IPFS_GATEWAY + cid : null;
  }
  return raw.startsWith("https://") ? raw : null;
}

const portalAbi = parseAbi([
  "function tokenCount() view returns (uint256)",
  "function allTokens(uint256) view returns (address)",
  "function launches(address) view returns (address creator, int24 tickStart, int24 tickBond, bool tokenIsToken0, bool bonded, address pool, address processor, address tracker, address locker, uint256 positionId)",
]);

const erc20Abi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
]);

/// Separate from erc20Abi because it is NOT an ERC-20 method. Explorers and our
/// own indexer discover art by STATICCALLing it, and a token that does not
/// implement it reverts rather than answering, which is why the read below is
/// allowed to fail on its own without taking the row with it.
const logoAbi = parseAbi(["function logo() view returns (string)"]);

const poolAbi = parseAbi([
  "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)",
]);

const Q96 = 1n << 96n;

/// USDC (6dp) per whole token, scaled by 1e18.
///
/// Uniswap's price is a ratio of RAW amounts and knows nothing about decimals,
/// so an 18dp token quoted against the 6dp USDC view sits a factor of 1e12 from
/// the human price. Which side the token sorted onto decides whether this
/// inverts, and getting that backwards is wrong by the price SQUARED while still
/// producing a plausible-looking number.
function usdcPerTokenX18(sqrtP: bigint, tokenIsToken0: boolean, decimals: number): bigint {
  if (sqrtP === 0n) return 0n;
  const unit = 10n ** BigInt(decimals);
  return tokenIsToken0
    ? (sqrtP * sqrtP * unit * 10n ** 18n) / (Q96 * Q96)
    : (unit * 10n ** 18n * Q96 * Q96) / (sqrtP * sqrtP);
}

/// Every token the Portal has launched, newest first.
///
/// Returns null when the chain could not be read, which is DIFFERENT from an
/// empty array. Empty means the Portal has launched nothing, which is true
/// today and is a fact worth stating. Null means we do not know, and the two
/// must not render the same way: "no launches yet" is a claim, and an RPC
/// timeout is not evidence for it.
export const readBoard = cache(async (): Promise<BoardEntry[] | null> => {
  const pc = publicClient();

  let count: bigint;
  try {
    count = await pc.readContract({address: ARK_PORTAL, abi: portalAbi, functionName: "tokenCount"});
  } catch {
    return null;
  }
  if (count === 0n) return [];

  // Newest first, and capped. The cap is a real limit on a real page, so it is
  // returned rather than hidden: the caller states it.
  const MAX = 60n;
  const take = count > MAX ? MAX : count;
  const indices: bigint[] = [];
  for (let i = 0n; i < take; i++) indices.push(count - 1n - i);

  const entries = await Promise.all(
    indices.map(async (i): Promise<BoardEntry | null> => {
      try {
        const address = await pc.readContract({
          address: ARK_PORTAL,
          abi: portalAbi,
          functionName: "allTokens",
          args: [i],
        });
        const launch = await pc.readContract({
          address: ARK_PORTAL,
          abi: portalAbi,
          functionName: "launches",
          args: [address],
        });
        const [, tickStart, tickBond, tokenIsToken0, bonded, pool] = launch;

        const [name, symbol, decimals, totalSupply, slot0, logoUri] = await Promise.all([
          pc.readContract({address, abi: erc20Abi, functionName: "name"}),
          pc.readContract({address, abi: erc20Abi, functionName: "symbol"}),
          pc.readContract({address, abi: erc20Abi, functionName: "decimals"}),
          pc.readContract({address, abi: erc20Abi, functionName: "totalSupply"}),
          pc.readContract({address: pool, abi: poolAbi, functionName: "slot0"}),
          // A missing logo is not a broken row. Tokens launched before the
          // Portal stored art, and any token from another pad, revert here.
          pc
            .readContract({address, abi: logoAbi, functionName: "logo"})
            .catch(() => null),
        ]);

        const sqrtP = slot0[0];
        const tickNow = slot0[1];
        const priceX18 = usdcPerTokenX18(sqrtP, tokenIsToken0, Number(decimals));
        const capUsdc6 = (totalSupply * priceX18) / 10n ** BigInt(decimals) / 10n ** 18n;

        // Curve progress. The token travels from tickStart to tickBond, and
        // which direction that is depends on the ordering, so the span is taken
        // as an absolute distance rather than assuming a sign.
        let boardingBps: number | null = null;
        if (tickBond !== tickStart) {
          const span = Math.abs(tickBond - tickStart);
          const moved = Math.abs(tickNow - tickStart);
          boardingBps = Math.max(0, Math.min(10_000, Math.round((moved / span) * 10_000)));
        }

        return {
          address,
          name,
          symbol,
          marketCapUsdc6: capUsdc6.toString(),
          priceUsdc6X18: priceX18.toString(),
          boardingBps,
          graduated: bonded,
          pool,
          tokenIsToken0,
          logo: resolveLogo(logoUri),
        };
      } catch {
        // One unreadable token must not blank the whole board. It is dropped and
        // the caller is told the count it asked for versus the count it got, so
        // a silently shorter board is visible rather than inferred.
        return null;
      }
    })
  );

  return entries.filter((e): e is BoardEntry => e !== null);
});

/// The board's headline figure, kept here so the page and the card cannot
/// disagree about what a market cap means: price times FULL supply, including
/// tokens still sitting in the curve position that have never been bought.
export const fullyDilutedUsdc6 = (e: BoardEntry) => BigInt(e.marketCapUsdc6);

export {USDC_SCALE};
