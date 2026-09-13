import { decodeEventLog, parseAbiItem } from "viem";
// Read-only reference for indexer handoff, not a transaction-wide exemption and
// not wired into the public trade feed. Context must come from an authenticated
// Portal launch and pool, never from addresses asserted by transaction logs.
const SWAP = parseAbiItem(
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
);
const NET = parseAbiItem(
  "event Netted(bool sellingToken,uint256 amountIn,uint256 amountOut,uint160 sqrtPriceX96,bool capped)",
);
const TRANSFER = parseAbiItem(
  "event Transfer(address indexed from,address indexed to,uint256 value)",
);
const CLAIM = parseAbiItem(
  "event Claimed(address indexed account,address indexed asset,uint256 amount)",
);
const same = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.toLowerCase() === b.toLowerCase();
function read(event, log) {
  try {
    return decodeEventLog({
      abi: [event],
      topics: log.topics,
      data: log.data,
      strict: true,
    }).args;
  } catch {
    return null;
  }
}
export function receiptAttribution(receipt, ctx) {
  if (BigInt(receipt.status) !== 1n || !Array.isArray(receipt.logs))
    return { swaps: [], withdrawals: [], complete: false };
  const logs = [...receipt.logs].sort((a, b) =>
    Number(BigInt(a.logIndex) - BigInt(b.logIndex)),
  );
  const swaps = logs.flatMap((log) => {
    if (!same(log.address, ctx.poolManager)) return [];
    const swap = read(SWAP, log);
    if (!swap || !same(swap.id, ctx.poolId)) return [];
    return [{ log, swap }];
  });
  const used = new Set();
  const result = swaps.map(({ log, swap }, i) => {
    const start = BigInt(log.logIndex),
      end =
        i + 1 < swaps.length ? BigInt(swaps[i + 1].log.logIndex) : 2n ** 256n;
    const interval = logs.filter(
      (l) => BigInt(l.logIndex) > start && BigInt(l.logIndex) < end,
    );
    const candidates = interval
      .filter((l) => same(l.address, ctx.splitter))
      .map((l) => ({ log: l, net: read(NET, l) }))
      .filter((x) => x.net?.sellingToken);
    const matches = candidates.filter(({ log: netLog, net }) =>
      interval.some((l) => {
        if (
          !same(l.address, ctx.token) ||
          BigInt(l.logIndex) >= BigInt(netLog.logIndex)
        )
          return false;
        const transfer = read(TRANSFER, l);
        return (
          transfer &&
          same(transfer.from, ctx.splitter) &&
          same(transfer.to, ctx.poolManager) &&
          transfer.value === net.amountIn
        );
      }),
    );
    // Receipt-only recognition deliberately covers token-selling netting only.
    // Buying, routing, multiple matches or other funding need trace attribution.
    const match = matches.length === 1 ? matches[0] : null;
    const negative =
      swap.amount0 < 0n
        ? -swap.amount0
        : swap.amount1 < 0n
          ? -swap.amount1
          : 0n;
    const fee =
      same(swap.sender, ctx.splitter) &&
      match &&
      negative === match.net.amountIn &&
      !used.has(match.log.logIndex);
    if (fee) used.add(match.log.logIndex);
    return {
      logIndex: log.logIndex,
      kind: fee ? "fee-netting" : "unclassified-swap",
      source: fee ? ctx.splitter : null,
      evidence: fee ? [log.logIndex, match.log.logIndex] : [],
      needsTrace: !fee,
    };
  });
  const withdrawals = logs
    .filter((l) => same(l.address, ctx.splitter))
    .flatMap((l) => {
      const claim = read(CLAIM, l);
      return claim
        ? [
            {
              logIndex: l.logIndex,
              kind: "fee-withdrawal",
              account: claim.account,
              asset: claim.asset,
              amount: String(claim.amount),
            },
          ]
        : [];
    });
  return {
    swaps: result,
    withdrawals,
    complete: result.every((x) => !x.needsTrace),
  };
}
