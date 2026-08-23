import { ethers } from "hardhat";

/**
 * The gas price to send at on HyperEVM, which is not the one `eth_gasPrice`
 * returns if your address uses big blocks.
 *
 * HyperEVM runs two block types with two independent fee markets. Small blocks
 * (3M gas) are congested and their price moves — observed anywhere from 1.4 to
 * 32.8 gwei within one session. Big blocks (30M gas, one per ~60s) sit at a flat
 * 0.1 gwei.
 *
 * Which one a transaction lands in is decided by a per-address HyperCore flag,
 * NOT by the transaction. So a wallet with the flag set always goes into big
 * blocks — and every tool that prices its gas from `eth_gasPrice` quotes it the
 * small-block rate it will never pay. That is not merely wasteful: hardhat
 * refuses to send when `balance < gas * price + value`, so an address with ample
 * funds gets "insufficient funds" for a transaction that would actually cost
 * 328x less. Which is exactly how this was found.
 *
 * Returns undefined for an address without the flag, so the caller falls back to
 * the node's own estimate.
 */
export async function bigBlockGasPrice(address: string): Promise<bigint | undefined> {
  const usingBig = await ethers.provider
    .send("eth_usingBigBlocks", [address])
    .catch(() => false);
  if (!usingBig) return undefined;

  const raw = await ethers.provider.send("eth_bigBlockGasPrice", []).catch(() => null);
  if (!raw) return undefined;
  const price = BigInt(raw);
  return price > 0n ? price : undefined;
}

/**
 * Transaction overrides for `address`, priced for the block type it will
 * actually land in. Spread into any send: `{ ...(await gasOverrides(a)), value }`.
 *
 * Sets legacy `gasPrice` rather than EIP-1559 fields on purpose — mixing the two
 * makes ethers pick the 1559 path, which re-derives a maxFeePerGas from the
 * congested small-block baseFee and undoes the whole point.
 */
export async function gasOverrides(address: string): Promise<{ gasPrice?: bigint }> {
  const price = await bigBlockGasPrice(address);
  return price === undefined ? {} : { gasPrice: price };
}

/** Human-readable note for a script's header, or "" when it does not apply. */
export async function gasNote(address: string): Promise<string> {
  const big = await bigBlockGasPrice(address);
  if (big === undefined) return "";
  const small = await ethers.provider.getFeeData().then((f) => f.gasPrice).catch(() => null);
  const cheaper = small && small > 0n ? ` (${Number(small / big)}x cheaper than the small-block price)` : "";
  return `big blocks: paying ${ethers.formatUnits(big, "gwei")} gwei${cheaper}`;
}
