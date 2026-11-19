/**
 * Tools audit round 1, M-2: every signing tool after step 3 takes --announced-fee-bps, the fee holders were told. The proofs and the
 * rehearsal state the figure the run's own plan file states, as an operator types it from the announcement. A call that passes its own
 * --announced-fee-bps, or names no plan, or is a mode that takes none (--preflight, --rehearsal, --mine-salts), is left as it is.
 */
import { readFileSync } from "node:fs";

const TAKES = new Set(["bundle-sell", "sell-floor", "check-launch", "build-launch", "plan-step10"]);

export function withAnnouncedFee(script: string, args: string[]): string[] {
  const name = script.replace(/^src\//, "").replace(/\.ts$/, "");
  if (!TAKES.has(name) || args.includes("--announced-fee-bps") || ["--preflight", "--rehearsal", "--mine-salts"].some((f) => args.includes(f))) return args;
  const i = args.indexOf("--plan");
  if (i === -1 || i + 1 >= args.length) return args;
  let bps: unknown;
  try {
    bps = (JSON.parse(readFileSync(args[i + 1], "utf8")) as { feeBps?: unknown }).feeBps;
  } catch {
    return args;
  }
  return typeof bps === "number" && Number.isSafeInteger(bps) && bps >= 0 && bps <= 500 ? [...args, "--announced-fee-bps", String(bps)] : args;
}
