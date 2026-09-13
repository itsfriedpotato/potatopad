import { parseArgs } from "../keeper.mjs";
import { PRICE_DEFAULTS } from "../lib/price.mjs";
export function plannerArgs(c, block) {
  const a = ["--at-block", String(block), "--holders"];
  for (const [key, flag] of [
    ["keeperAddress", "--keeper-address"],
    ["maxIdleSeconds", "--max-idle"],
    ["gasBudgetMultiple", "--gas-budget"],
    ["minPayoutMultiple", "--min-payout-multiple"],
    ["convertSlippageBps", "--convert-slippage"],
    ["convertStuckAfterSeconds", "--convert-stuck-after"],
    ["quoteMinDepthUsdc", "--quote-min-depth"],
    ["quoteMaxSpreadBps", "--quote-max-spread"],
    ["quoteMaxAgeSeconds", "--quote-max-age"],
  ])
    if (c[key] !== undefined && c[key] !== null) a.push(flag, String(c[key]));
  return a;
}
export function effectivePolicy(c) {
  const o = parseArgs(plannerArgs(c, 0));
  if (o.bad) throw new Error("Invalid keeper policy");
  for (const k of ["maxIdleSeconds", "gasBudgetMultiple", "minPayoutMultiple"])
    if (BigInt(o[k]) <= 0n)
      throw new Error("Positive economic policy required");
  return {
    holders: o.holders,
    maxIdleSeconds: o.maxIdleSeconds,
    gasBudgetMultiple: String(o.gasBudgetMultiple),
    minPayoutMultiple: String(o.minPayoutMultiple),
    convertSlippageBps: o.convertSlippageBps,
    convertStuckAfterSeconds: o.convertStuckAfterSeconds,
    price: JSON.parse(
      JSON.stringify({ ...PRICE_DEFAULTS, ...o.priceOpts }, (_, v) =>
        typeof v === "bigint" ? String(v) : v,
      ),
    ),
  };
}
