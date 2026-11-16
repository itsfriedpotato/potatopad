/**
 * PRD v1.9 DD3 (M, 2026-11-15): no tool prints, builds or passes a Safe transaction unless the plan file states the owner Safe's
 * enabled modules exactly. A module executes from the Safe with no owner signature (Safe v1.4.1 ModuleManager.execTransactionFromModule),
 * so a module nobody stated can move what the Safe holds between two signed steps: the deposits, then the sale's USDC, then the new
 * tokens (AR-1). The plan names every module the signers accept; anything else, or any stated module that is gone, refuses with
 * MODULES_NOT_STATED. There is no flag that skips this.
 *
 * The live set is read with getModulesPaginated from the sentinel, page by page, to the end. Safe v1.4.1
 * (safe-global/safe-smart-account, tag v1.4.1, contracts/base/ModuleManager.sol:144-175): a page holds up to `pageSize` modules
 * starting after `start`; `next` is SENTINEL_MODULES (0x...01) at the end of the list, and otherwise the page's last module, which is
 * the `start` of the next page. It reverts GS105 for a `start` that isn't the sentinel or an enabled module.
 */
import { getAddress, isAddress, keccak256, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { withRetry } from "./lib.js";

export const SENTINEL_MODULES: Address = "0x0000000000000000000000000000000000000001";
export const MODULES_ABI = parseAbi(["function getModulesPaginated(address start, uint256 pageSize) view returns (address[] array, address next)"]);
const PAGE_SIZE = 10n;
/** More pages than this is not a Safe anyone signs from: refuse rather than loop. */
const MAX_PAGES = 50;

export class ModulesRefused extends Error {
  constructor(readonly reason: "MODULES_NOT_STATED" | "MODULES_UNREADABLE" | "SAFE_CONFIG_NOT_CANONICAL", detail: string) {
    super(`${reason}: ${detail}`);
  }
}

/** Every enabled module, in list order, read page by page from the sentinel at `block` ("latest" if undefined). */
export async function readModules(client: PublicClient, safe: Address, block?: bigint): Promise<Address[]> {
  const out: Address[] = [];
  const seen = new Set<string>();
  let start: Address = SENTINEL_MODULES;
  for (let page = 0; page < MAX_PAGES; page++) {
    let array: readonly Address[];
    let next: Address;
    try {
      [array, next] = await withRetry(() => client.readContract({ address: safe, abi: MODULES_ABI, functionName: "getModulesPaginated", args: [start, PAGE_SIZE], ...(block === undefined ? {} : { blockNumber: block }) }));
    } catch (error) {
      throw new ModulesRefused("MODULES_UNREADABLE", `${safe} didn't answer getModulesPaginated(${start}, ${PAGE_SIZE})${block === undefined ? "" : ` at block ${block}`}, so its modules are unknown: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    }
    for (const m of array) {
      const a = getAddress(m);
      if (seen.has(a)) throw new ModulesRefused("MODULES_UNREADABLE", `${safe} listed module ${a} twice`);
      seen.add(a);
      out.push(a);
    }
    if (getAddress(next) === SENTINEL_MODULES) return out;
    // Not the end: `next` must be this page's last module (ModuleManager.sol:167-169), or the list isn't what v1.4.1 returns.
    if (array.length === 0 || getAddress(next) !== getAddress(array[array.length - 1])) throw new ModulesRefused("MODULES_UNREADABLE", `${safe} answered a page that ends at ${next}, which isn't its last module`);
    start = getAddress(next);
  }
  throw new ModulesRefused("MODULES_UNREADABLE", `${safe} lists more than ${MAX_PAGES * Number(PAGE_SIZE)} modules`);
}

/**
 * The plan file's `allowedModules`, required. It must be a list of addresses, each with a valid checksum if mixed case, no
 * duplicates. `[]` states that the Safe has no module. A missing or malformed field is MODULES_NOT_STATED.
 */
export function parseAllowedModules(plan: unknown): Address[] {
  const o = plan as Record<string, unknown> | null;
  if (typeof o !== "object" || o === null || Array.isArray(o)) throw new ModulesRefused("MODULES_NOT_STATED", "the plan file isn't a JSON object, so it states no allowedModules");
  if (!("allowedModules" in o)) throw new ModulesRefused("MODULES_NOT_STATED", "the plan file has no allowedModules. State the owner Safe's enabled modules exactly, or [] for none (PRD v1.9 DD3)");
  const list = o.allowedModules;
  if (!Array.isArray(list)) throw new ModulesRefused("MODULES_NOT_STATED", "allowedModules must be a list of addresses, [] for none");
  const out: Address[] = [];
  for (const m of list) {
    if (typeof m !== "string" || !isAddress(m, { strict: true })) throw new ModulesRefused("MODULES_NOT_STATED", `allowedModules has ${JSON.stringify(m)}, which isn't an address with a valid checksum`);
    const a = getAddress(m);
    if (out.includes(a)) throw new ModulesRefused("MODULES_NOT_STATED", `allowedModules lists ${a} twice`);
    out.push(a);
  }
  return out;
}

/**
 * The first key repeated within one JSON object, decoded as JSON.parse decodes it, or null. JSON.parse keeps a repeated key's last
 * value while a person reads the first (tools audit round 1, L-2), and a key can be written with \u escapes that a text search misses
 * (round 2, L-2). Malformed JSON returns null here and is refused by JSON.parse after.
 */
export function repeatedJsonKey(text: string): string | null {
  const objects: Array<Set<string> | null> = []; // null for an array
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      let k = j + 1;
      while (k < text.length && (text[k] === " " || text[k] === "\t" || text[k] === "\n" || text[k] === "\r")) k++;
      const keys = objects[objects.length - 1];
      if (text[k] === ":" && keys) {
        let key: string;
        try {
          key = JSON.parse(text.slice(i, j + 1)) as string;
        } catch {
          return null;
        }
        if (keys.has(key)) return key;
        keys.add(key);
      }
      i = j;
    } else if (c === "{") objects.push(new Set());
    else if (c === "[") objects.push(null);
    else if (c === "}" || c === "]") objects.pop();
  }
  return null;
}

/** Why the live set isn't exactly the stated one (order doesn't matter), or null. */
export function modulesProblem(live: readonly Address[], stated: readonly Address[]): string | null {
  const l = new Set(live.map((a) => getAddress(a)));
  const s = new Set(stated.map((a) => getAddress(a)));
  const unstated = [...l].filter((a) => !s.has(a));
  const gone = [...s].filter((a) => !l.has(a));
  if (unstated.length === 0 && gone.length === 0) return null;
  const parts = [unstated.length > 0 && `enabled but not stated: ${unstated.join(", ")}`, gone.length > 0 && `stated but not enabled: ${gone.join(", ")}`].filter(Boolean);
  return `the owner Safe's modules aren't the plan's allowedModules (${parts.join("; ")}). The live set is [${[...l].join(", ")}]. Every enabled module can move the Safe's funds without a signature: state exactly the ones the signers accept (PRD v1.9 DD3)`;
}

/**
 * The whole DD3 check: the live set at the read block AND at the head must each equal `stated`, so a module enabled or removed
 * after an old `--block` is still seen. Throws MODULES_NOT_STATED. Returns the live set to print.
 */
export async function requireStatedModules(client: PublicClient, safe: Address, stated: readonly Address[], block: bigint): Promise<Address[]> {
  const atBlock = await readModules(client, safe, block);
  const problem = modulesProblem(atBlock, stated);
  if (problem) throw new ModulesRefused("MODULES_NOT_STATED", `at block ${block}, ${problem}`);
  const atHead = await readModules(client, safe);
  const headProblem = modulesProblem(atHead, stated);
  if (headProblem) throw new ModulesRefused("MODULES_NOT_STATED", `at the head, ${headProblem}`);
  for (const at of [block, undefined]) {
    const config = await safeConfigProblem(client, safe, at);
    if (config) throw new ModulesRefused("SAFE_CONFIG_NOT_CANONICAL", `${at === undefined ? "at the head" : `at block ${at}`}, ${config}`);
  }
  return atBlock;
}

/**
 * Tools audit round 1, M-1: a module is not the only way to move the Safe's funds without a signature. Safe v1.4.1's fallback
 * (FallbackManager) forwards any call the Safe doesn't know to the handler as a CALL from the Safe, so a handler set to USDC or to
 * the migration lets anyone transfer the sale's USDC or call withdrawDeposits. A guard can revert depositNewToken and strand the
 * custody. So both guards must be empty and the handler must be none or Safe's canonical CompatibilityFallbackHandler 1.4.1, its
 * code hash checked. Read 2026-11-15 on the owner Safe: handler = that canonical handler, guard 0, module guard 0.
 */
export const HANDLER_SLOT = "0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5" as Hex; // keccak("fallback_manager.handler.address")
export const GUARD_SLOT = "0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8" as Hex; // keccak("guard_manager.guard.address")
export const MODULE_GUARD_SLOT = "0xb104e0b93118902c651344349b610029d694cfdec91c589c91ebafbcd0289947" as Hex; // v1.5.0's module guard
export const CANONICAL_HANDLER = getAddress("0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99");
export const CANONICAL_HANDLER_CODEHASH = "0x7c6007a5d711cea8dfd5d91f5940ec29c7f200fe511eb1fc1397b367af3c42f9" as Hex;

const slotAddress = (word: Hex | undefined) => getAddress(`0x${(word ?? "0x").replace(/^0x/, "").padStart(64, "0").slice(24)}`);

async function safeConfigProblem(client: PublicClient, safe: Address, block?: bigint): Promise<string | null> {
  const at = block === undefined ? {} : { blockNumber: block };
  const read = (slot: Hex) => withRetry(() => client.getStorageAt({ address: safe, slot, ...at }));
  const [handlerWord, guardWord, moduleGuardWord] = await Promise.all([read(HANDLER_SLOT), read(GUARD_SLOT), read(MODULE_GUARD_SLOT)]);
  const guard = slotAddress(guardWord);
  const moduleGuard = slotAddress(moduleGuardWord);
  if (BigInt(guard) !== 0n) return `the owner Safe has a transaction guard ${guard}. A guard can refuse depositNewToken and strand the deposits' value`;
  if (BigInt(moduleGuard) !== 0n) return `the owner Safe has a module guard ${moduleGuard}`;
  const handler = slotAddress(handlerWord);
  if (BigInt(handler) === 0n) return null;
  if (handler !== CANONICAL_HANDLER) return `the owner Safe's fallback handler is ${handler}, not none and not Safe's CompatibilityFallbackHandler 1.4.1 ${CANONICAL_HANDLER}. The fallback forwards any unknown call to it from the Safe, so it could move the Safe's funds without a signature`;
  const code = await withRetry(() => client.getCode({ address: handler, ...at }));
  if (!code || keccak256(code) !== CANONICAL_HANDLER_CODEHASH) return `the code at the canonical fallback handler ${handler} isn't Safe's CompatibilityFallbackHandler 1.4.1`;
  return null;
}

/** The lines every Safe-transaction tool prints: what it read and what the plan stated. */
export function modulesLines(safe: Address, live: readonly Address[]): string[] {
  return [`  Owner Safe ${safe} modules (DD3): ${live.length === 0 ? "none" : live.join(", ")}. Equal to the plan's allowedModules, at the read block and at the head. No guard, no module guard, and the fallback handler is none or Safe's canonical CompatibilityFallbackHandler 1.4.1.`];
}
