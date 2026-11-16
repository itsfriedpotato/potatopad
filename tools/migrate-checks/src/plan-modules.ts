/**
 * Node only: reads the operator plan file's `allowedModules` for a Safe-transaction tool (PRD v1.9 DD3). Kept apart from
 * safe-modules.ts, which a browser page imports. No path, an unreadable file, or a file that isn't JSON is MODULES_NOT_STATED.
 */
import { readFileSync } from "node:fs";
import type { Address } from "viem";
import { ModulesRefused, parseAllowedModules, repeatedJsonKey } from "./safe-modules.js";

export function allowedModulesFromPlanFile(path: string | undefined): Address[] {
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
  return parseAllowedModules(plan);
}
