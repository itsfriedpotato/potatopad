// SERVER ONLY. "Do you hold $20 of anything launched on potato.fm?"
import { createPublicClient, erc20Abi, type Address } from "viem";
import { robinhoodChain } from "@/lib/config";
import { robinhoodServerTransport } from "@/lib/serverRpc";
import { getQualifyingTokens } from "@/lib/feedback/eligibility";

/**
 * USD value of a wallet's holdings across EVERY potato.fm launch.
 *
 * Deliberately different from /feedback's getWalletUsd, which counts only tokens
 * clearing a liquidity + age + holders floor. Those floors guard a rewards pot
 * against Sybils; measured live they admit 2 of 142 launches, which as an ACCESS
 * rule would lock out nearly every real holder. The terminal gate is a front
 * door, not a payout, so every launched token counts here.
 *
 * The tradeoff is explicit and accepted: someone can launch a coin, buy it
 * against their own thin pool, and price themselves through the gate. That buys
 * them a read-only screener they could largely see anyway, so it is not worth
 * excluding real holders to prevent.
 *
 * Prices come from getQualifyingTokens(), which is where the pool slot0 scan is
 * already done and cached (30 min) for the whole launch feed; we just ignore its
 * `qualifies` verdict and keep the price. Balances are ONE multicall rather than
 * ~140 sequential reads.
 */

const client = createPublicClient({
  chain: robinhoodChain,
  transport: robinhoodServerTransport(),
});

export async function getPadHoldingsUsd(address: string): Promise<number> {
  // A token with no derivable price contributes nothing and would only cost a read.
  const tokens = (await getQualifyingTokens()).filter((t) => t.priceUsd > 0);
  if (tokens.length === 0) return 0;

  const reads = await client.multicall({
    allowFailure: true, // one dud token must not zero the whole wallet
    contracts: tokens.map((t) => ({
      address: t.address as Address,
      abi: erc20Abi,
      functionName: "balanceOf" as const,
      args: [address as Address],
    })),
  });

  let usd = 0;
  reads.forEach((r, i) => {
    if (r.status !== "success") return;
    // Pad tokens are 18-decimal by construction (same assumption the feedback
    // engine makes when it values a bag).
    usd += (Number(r.result as bigint) / 1e18) * tokens[i].priceUsd;
  });
  return usd;
}
