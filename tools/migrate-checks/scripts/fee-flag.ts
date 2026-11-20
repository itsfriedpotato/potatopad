/**
 * HH2's anti-stale guard (src/fee.ts checkFeeBpsFlag): every tool that spends or checks the Safe's USDC takes --fee-bps, typed by
 * the signer. The proofs and the rehearsal pass the figure the run's own plan file states (absent is 0, as the tools read it), as an
 * operator types it from the announcement. A call that passes its own --fee-bps, or names no plan, or is a mode that takes none
 * (--preflight, --rehearsal, --mine-salts), is left as it is.
 */
import { readFileSync } from "node:fs";

const TAKES = new Set(["bundle-sell", "sell-floor", "check-launch", "build-launch", "plan-step10"]);

export function withFeeBps(script: string, args: string[]): string[] {
  const name = script.replace(/^src\//, "").replace(/\.ts$/, "");
  if (!TAKES.has(name) || args.includes("--fee-bps") || ["--preflight", "--rehearsal", "--mine-salts"].some((f) => args.includes(f))) return args;
  const i = args.indexOf("--plan");
  if (i === -1 || i + 1 >= args.length) return args;
  let bps: unknown;
  try {
    bps = (JSON.parse(readFileSync(args[i + 1], "utf8")) as { feeBps?: unknown }).feeBps;
  } catch {
    return args;
  }
  if (bps === undefined || bps === null) return [...args, "--fee-bps", "0"];
  return typeof bps === "number" && Number.isSafeInteger(bps) && bps >= 0 && bps <= 500 ? [...args, "--fee-bps", String(bps)] : args;
}
