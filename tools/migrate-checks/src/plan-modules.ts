/**
 * Node only: reads the operator plan file for a Safe-transaction tool. Kept apart from safe-modules.ts and fee.ts, which a browser
 * page imports. Two things every such tool needs from it:
 *   - `allowedModules` (PRD v1.9 DD3). No path, an unreadable file, or a file that isn't JSON is MODULES_NOT_STATED.
 *   - the fee terms (PRD v2.1 HH1, src/fee.ts): `feeBps` is required in every mode that has a plan, and with it `feeWallet` when the
 *     fee is paid, or neither `feeWallet` nor `feeTx` when it is waived.
 */
import { readFileSync } from "node:fs";
import type { Address } from "viem";
import { feeTermsOf, type FeeTerms } from "./fee.js";
import { ModulesRefused, parseAllowedModules, repeatedJsonKey } from "./safe-modules.js";

function readPlanObject(path: string | undefined): Record<string, unknown> {
  if (path === undefined) throw new ModulesRefused("MODULES_NOT_STATED", "--plan is required: the operator plan file, whose allowedModules states the owner Safe's enabled modules exactly ([] for none). No flag skips this (PRD v1.9 DD3)");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new ModulesRefused("MODULES_NOT_STATED", `the plan file ${path} can't be read`);
  }
  // Tools audit round 1 and 2, L-2: JSON.parse keeps a repeated key's last value, while a person reads the first. Refuse any repeated key,
  // decoded as JSON.parse decodes it, so an escaped spelling is caught too.
  const repeated = repeatedJsonKey(text);
  if (repeated !== null) throw new ModulesRefused("MODULES_NOT_STATED", `the plan file ${path} states ${JSON.stringify(repeated)} more than once`);
  let plan: unknown;
  try {
    plan = JSON.parse(text);
  } catch {
    throw new ModulesRefused("MODULES_NOT_STATED", `the plan file ${path} isn't JSON`);
  }
  if (typeof plan !== "object" || plan === null || Array.isArray(plan)) throw new ModulesRefused("MODULES_NOT_STATED", "the plan file isn't a JSON object, so it states no allowedModules");
  return plan as Record<string, unknown>;
}

export function allowedModulesFromPlanFile(path: string | undefined): Address[] {
  return parseAllowedModules(readPlanObject(path));
}

/**
 * The modules and the fee terms, from one read of the file. `others` are the roles the command line names (the Safe, the migration,
 * the Portal), none of which may be the fee wallet; the plan's own `safe`, `migration`, `portal` and `payoutWallet`, when it states
 * them, are added here.
 */
export function planFromFile(path: string | undefined, others: ReadonlyArray<readonly [string, Address | null | undefined]> = []): { allowedModules: Address[]; fee: FeeTerms } {
  const o = readPlanObject(path);
  const allowedModules = parseAllowedModules(o);
  const own = (["safe", "migration", "portal", "payoutWallet"] as const).map((k) => [`the plan's ${k}`, typeof o[k] === "string" && /^0x[0-9a-fA-F]{40}$/.test(o[k] as string) ? (o[k] as Address) : null] as const);
  return { allowedModules, fee: feeTermsOf(o, [...others, ...own]) };
}
