/**
 * R9-03: step 8's launch.json, built the one way the rehearsal and the operator both use. No I/O except through the reads it is given,
 * so every rule can be unit tested. src/build-launch.ts reads the chain and calls this; scripts/rehearse-live.ts and scripts/arc-rig.ts
 * mine their salts here too, so nothing mines a launch any other way.
 *
 * At the pinned Portal 9 (da459cd1, contracts-portal9/src/ArgusV6Portal.sol):
 *  - every address is keyed on the launcher, the caller of `launch` (AF-120): the token on (launcher, tokenSalt, name, symbol), the
 *    escrow and locker on (launcher, partsSalt), the hook on hookSalt and an init code fixed by (launcher, partsSalt, quote, taxes),
 *    `_predict` :320-334 and `hookInitCodeHash` :641-656. So the salts depend only on the launcher (the Safe), the name, the symbol,
 *    the quote and the taxes, and can be mined long before step 8.
 *  - the launch refuses a used tokenSalt or partsSalt (TokenSaltUsed, PartsSaltUsed) and a hook whose low 14 bits aren't 0x28EC or
 *    that has code (HookMismatch), :402-406.
 *  - the hook salt search is tools/mine-hook-salt's: the first salt >= start whose CREATE2 address under the HookFactory has low
 *    14 bits exactly 0x28EC (contracts-portal9/script/HookSaltMiner.sol, `mine`). `firstHookSalt` below is that search; the init-code
 *    hash is read from the Portal's own hookInitCodeHash view, which the miner's docstring names as the on-chain reference.
 */
import { concatHex, encodeAbiParameters, encodeFunctionData, getAddress, hexToBytes, isAddress, keccak256, parseAbiParameters, type Address, type Hex } from "viem";
import { PORTAL_LAUNCH, type LaunchParams, type LaunchPlan } from "./check-launch-lib.js";
import { repeatedJsonKey } from "./safe-modules.js";

/** The HookFactory in the Portal's one `Wired` event (block 30,794,328); the Portal keeps its wiring internal. */
export const ARC_HOOK_FACTORY: Address = getAddress("0x8033Bba586BE79603cF20AF094ae4b7F21A14aBF");
/** ArgusV6TaxHook.HOOK_FLAGS and v4's Hooks.ALL_HOOK_MASK (HookSaltMiner.sol FLAGS, MASK). */
export const HOOK_FLAGS = 0x28ecn;
export const HOOK_MASK = 0x3fffn;
/** Runbook step 8's taxes (check-launch refuses others: TAXES_NOT_RUNBOOK). */
export const RUNBOOK_TAX_BPS = 100;

export class BuildRefused extends Error {
  constructor(
    readonly code: "SALTS_FILE" | "SALTS_MISMATCH" | "SALTS_USED" | "HOOK_SALT" | "MINER_DISAGREES" | "NO_OPENING_BUY" | "PLAN_FILE",
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

/** CREATE2(hookFactory, hookSalt, initCodeHash). */
export function hookAddress(hookFactory: Address, hookSalt: Hex, initCodeHash: Hex): Address {
  return getAddress(`0x${keccak256(concatHex(["0xff", hookFactory, hookSalt, initCodeHash])).slice(26)}`);
}

export const hookFlagsOk = (hook: Address) => (BigInt(hook) & HOOK_MASK) === HOOK_FLAGS;

/** tools/mine-hook-salt's search (HookSaltMiner.mine): the first salt from `start` whose hook address carries exactly 0x28EC. */
export function firstHookSalt(hookFactory: Address, initCodeHash: Hex, start = 0n): { hookSalt: Hex; hook: Address } {
  if (!/^0x[0-9a-fA-F]{64}$/.test(initCodeHash)) throw new BuildRefused("HOOK_SALT", `the init-code hash ${initCodeHash} isn't 32 bytes`);
  // The 85-byte CREATE2 preimage, with only the salt rewritten each try (as HookSaltMiner.mine does).
  const pre = new Uint8Array(85);
  pre[0] = 0xff;
  pre.set(hexToBytes(hookFactory), 1);
  pre.set(hexToBytes(initCodeHash), 53);
  for (let i = start; i < start + 1_000_000n; i++) {
    let v = i;
    for (let k = 52; k >= 21; k--) {
      pre[k] = Number(v & 0xffn);
      v >>= 8n;
    }
    const h = keccak256(pre, "bytes");
    // The low 14 bits of the address are the hash's last two bytes, masked.
    if (((h[30] << 8) | h[31]) % 16_384 === Number(HOOK_FLAGS)) {
      const hookSalt = `0x${i.toString(16).padStart(64, "0")}` as Hex;
      return { hookSalt, hook: hookAddress(hookFactory, hookSalt, initCodeHash) };
    }
  }
  throw new BuildRefused("HOOK_SALT", `no hook salt in a million tries from ${start}`);
}

/** The i-th token salt the miner tries for (symbol, launcher). Any unused salt works; this sequence makes the result reproducible. */
export const tokenSaltAt = (symbol: string, i: bigint, launcher: Address): Hex => keccak256(encodeAbiParameters(parseAbiParameters("string,uint256,address"), [symbol, i, launcher]));
export const partsSaltFor = (symbol: string, tokenSalt: Hex, launcher: Address): Hex => keccak256(encodeAbiParameters(parseAbiParameters("string,string,address"), ["parts", `${symbol}${tokenSalt}`, launcher]));

export interface SaltReads {
  predictToken(launcher: Address, tokenSalt: Hex, name: string, symbol: string): Promise<Address>;
  predictEscrow(launcher: Address, partsSalt: Hex): Promise<Address>;
  hookInitCodeHash(launcher: Address, partsSalt: Hex, quote: Address, buyTaxBps: number, sellTaxBps: number): Promise<Hex>;
  /** True when the address has code. */
  hasCode(address: Address): Promise<boolean>;
}

export interface SaltInputs {
  chainId: number;
  portal: Address;
  hookFactory: Address;
  launcher: Address;
  name: string;
  symbol: string;
  quote: Address;
  buyTaxBps: number;
  sellTaxBps: number;
}

export interface LaunchSalts extends SaltInputs {
  tokenSalt: Hex;
  partsSalt: Hex;
  hookSalt: Hex;
  token: Address;
  escrow: Address;
  hook: Address;
  initCodeHash: Hex;
}

/** Mines unused salts for one launch. `skip` drops a predicted token (a proof that wants another one); `wantQuoteFirst` picks the pool's orientation. */
export async function mineLaunchSalts(reads: SaltReads, a: SaltInputs, o: { skip?: (token: Address) => boolean; wantQuoteFirst?: boolean; hookSalt?: (initCodeHash: Hex) => Promise<Hex> | Hex } = {}): Promise<LaunchSalts> {
  for (let i = 0n; i < 1_000n; i++) {
    const tokenSalt = tokenSaltAt(a.symbol, i, a.launcher);
    const token = getAddress(await reads.predictToken(a.launcher, tokenSalt, a.name, a.symbol));
    if (o.skip?.(token)) continue;
    if (o.wantQuoteFirst !== undefined && o.wantQuoteFirst !== BigInt(getAddress(a.quote)) < BigInt(token)) continue;
    if (await reads.hasCode(token)) continue;
    const partsSalt = partsSaltFor(a.symbol, tokenSalt, a.launcher);
    const escrow = getAddress(await reads.predictEscrow(a.launcher, partsSalt));
    if (await reads.hasCode(escrow)) continue;
    const initCodeHash = (await reads.hookInitCodeHash(a.launcher, partsSalt, a.quote, a.buyTaxBps, a.sellTaxBps)).toLowerCase() as Hex;
    const mined = firstHookSalt(a.hookFactory, initCodeHash);
    if (o.hookSalt) {
      // tools/mine-hook-salt, when it can run: the same search must give the same salt.
      const other = (await o.hookSalt(initCodeHash)).toLowerCase();
      if (other !== mined.hookSalt) throw new BuildRefused("MINER_DISAGREES", `tools/mine-hook-salt gave ${other} for init-code hash ${initCodeHash}, and this search gave ${mined.hookSalt}`);
    }
    if (await reads.hasCode(mined.hook)) continue;
    return { ...a, portal: getAddress(a.portal), hookFactory: getAddress(a.hookFactory), launcher: getAddress(a.launcher), quote: getAddress(a.quote), tokenSalt, partsSalt, hookSalt: mined.hookSalt, token, escrow, hook: mined.hook, initCodeHash };
  }
  throw new BuildRefused("SALTS_USED", "a thousand token salts in a row were used or skipped");
}

// ---- what mining reads from the plan

/** R10-17: the only plan fields the salts depend on. The quote (USDC) and the taxes (RUNBOOK_TAX_BPS) are the runbook's, not the plan's. */
export interface SaltPlan {
  safe: Address;
  name: string;
  symbol: string;
}

/**
 * R10-17: `--mine-salts` reads the plan's safe, name and symbol and nothing else, so salts can be mined as soon as those three are
 * settled, long before the step-8 plan (payout wallet, fee, sale) exists. Any other field may be there or not; the build at step 8 reads
 * the whole plan with parsePlan. A repeated key is still refused, as everywhere.
 */
export function parseSaltPlan(text: string): SaltPlan {
  const no = (why: string): never => {
    throw new BuildRefused("PLAN_FILE", why);
  };
  const repeated = repeatedJsonKey(text);
  if (repeated !== null) no(`the plan states ${JSON.stringify(repeated)} more than once`);
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text);
  } catch {
    return no("the plan isn't JSON");
  }
  if (typeof o !== "object" || o === null || Array.isArray(o)) return no("the plan isn't a JSON object");
  const str = (k: string): string => (typeof o[k] === "string" && (o[k] as string).length > 0 ? (o[k] as string) : no(`${k} must be a non-empty string: mining salts needs the Safe, the name and the symbol`));
  const safe = typeof o.safe === "string" && isAddress(o.safe, { strict: true }) ? getAddress(o.safe) : no("safe must be an address, with a valid checksum if it's mixed case");
  return { safe, name: str("name"), symbol: str("symbol") };
}

// ---- the salts file the operator keeps between mining and step 8

const SALT_KEYS = ["kind", "chainId", "portal", "hookFactory", "launcher", "name", "symbol", "quote", "buyTaxBps", "sellTaxBps", "tokenSalt", "partsSalt", "hookSalt", "token", "escrow", "hook", "initCodeHash"] as const;
const SALTS_KIND = "argus-migrate launch salts v1";

export function saltsJson(s: LaunchSalts): string {
  return `${JSON.stringify({ kind: SALTS_KIND, chainId: s.chainId, portal: s.portal, hookFactory: s.hookFactory, launcher: s.launcher, name: s.name, symbol: s.symbol, quote: s.quote, buyTaxBps: s.buyTaxBps, sellTaxBps: s.sellTaxBps, tokenSalt: s.tokenSalt, partsSalt: s.partsSalt, hookSalt: s.hookSalt, token: s.token, escrow: s.escrow, hook: s.hook, initCodeHash: s.initCodeHash }, null, 2)}\n`;
}

export function parseSalts(text: string): LaunchSalts {
  const no = (why: string): never => {
    throw new BuildRefused("SALTS_FILE", why);
  };
  const repeated = repeatedJsonKey(text);
  if (repeated !== null) no(`the salts file states ${JSON.stringify(repeated)} more than once`);
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text);
  } catch {
    return no("the salts file isn't JSON");
  }
  if (typeof o !== "object" || o === null || Array.isArray(o)) return no("the salts file isn't a JSON object");
  const stray = Object.keys(o).filter((k) => !(SALT_KEYS as readonly string[]).includes(k));
  if (stray.length > 0) no(`the salts file has fields this tool doesn't know: ${stray.join(", ")}`);
  if (o.kind !== SALTS_KIND) no(`kind must be ${JSON.stringify(SALTS_KIND)}`);
  const addr = (k: string): Address => (typeof o[k] === "string" && isAddress(o[k] as string, { strict: true }) ? getAddress(o[k] as string) : no(`${k} must be an address`));
  const b32 = (k: string): Hex => (typeof o[k] === "string" && /^0x[0-9a-fA-F]{64}$/.test(o[k] as string) ? ((o[k] as string).toLowerCase() as Hex) : no(`${k} must be 32 bytes of hex`));
  const str = (k: string): string => (typeof o[k] === "string" && (o[k] as string).length > 0 ? (o[k] as string) : no(`${k} must be a non-empty string`));
  const int = (k: string): number => (typeof o[k] === "number" && Number.isSafeInteger(o[k]) && (o[k] as number) >= 0 ? (o[k] as number) : no(`${k} must be a whole number`));
  return { chainId: int("chainId"), portal: addr("portal"), hookFactory: addr("hookFactory"), launcher: addr("launcher"), name: str("name"), symbol: str("symbol"), quote: addr("quote"), buyTaxBps: int("buyTaxBps"), sellTaxBps: int("sellTaxBps"), tokenSalt: b32("tokenSalt"), partsSalt: b32("partsSalt"), hookSalt: b32("hookSalt"), token: addr("token"), escrow: addr("escrow"), hook: addr("hook"), initCodeHash: b32("initCodeHash") };
}

/** Null when the salts were mined for exactly these inputs, and their own hook address is consistent; otherwise what differs. */
export function saltsMismatch(s: LaunchSalts, want: SaltInputs): string | null {
  const diffs: string[] = [];
  const eq = (k: keyof SaltInputs) => {
    const x = s[k];
    const y = want[k];
    const same = typeof x === "string" && typeof y === "string" && isAddress(x) && isAddress(y) ? getAddress(x) === getAddress(y) : x === y;
    if (!same) diffs.push(`${k} is ${JSON.stringify(x)} in the salts file and ${JSON.stringify(y)} here`);
  };
  for (const k of ["chainId", "portal", "hookFactory", "launcher", "name", "symbol", "quote", "buyTaxBps", "sellTaxBps"] as const) eq(k);
  if (s.partsSalt !== partsSaltFor(s.symbol, s.tokenSalt, s.launcher)) diffs.push("partsSalt isn't the one this tool derives from the symbol and tokenSalt");
  if (hookAddress(s.hookFactory, s.hookSalt, s.initCodeHash) !== getAddress(s.hook)) diffs.push(`hook ${s.hook} isn't CREATE2 of hookSalt and initCodeHash`);
  if (!hookFlagsOk(getAddress(s.hook))) diffs.push(`hook ${s.hook} doesn't carry the flags 0x28EC`);
  return diffs.length === 0 ? null : diffs.join("; ");
}

// ---- the launch's parameters

/** The least minTokensOut check-launch allows: the curve less the margin, rounded up, so the margin is never exceeded. */
export const minTokensOutFor = (curveTokensOut: bigint, marginBps: number): bigint => (curveTokensOut * (10_000n - BigInt(marginBps)) + 9_999n) / 10_000n;

export interface LaunchBuild {
  salts: Pick<LaunchSalts, "name" | "symbol" | "tokenSalt" | "hookSalt" | "partsSalt" | "quote" | "buyTaxBps" | "sellTaxBps">;
  plan: Pick<LaunchPlan, "safe" | "payoutWallet" | "alloc" | "snipeList">;
  openingBuy: bigint;
  minTokensOut: bigint;
  seed: bigint;
  launchFee: bigint;
  termsHash: Hex;
  deadline: bigint;
}

/** Runbook step 8's launch: a wallet payout to the team, the whole buy to the Safe, no dev lock, the seed and fee bounded at what they are. */
export function launchParamsFrom(b: LaunchBuild): LaunchParams {
  if (b.openingBuy <= 0n) throw new BuildRefused("NO_OPENING_BUY", `the opening buy would be ${b.openingBuy}: the Safe holds too little after the seed and the launch fee`);
  return {
    name: b.salts.name,
    symbol: b.salts.symbol,
    tokenSalt: b.salts.tokenSalt,
    hookSalt: b.salts.hookSalt,
    partsSalt: b.salts.partsSalt,
    buyTaxBps: b.salts.buyTaxBps,
    sellTaxBps: b.salts.sellTaxBps,
    alloc: [...b.plan.alloc] as unknown as LaunchParams["alloc"],
    quote: b.salts.quote,
    payout: { mode: 0, wallet: b.plan.payoutWallet, split: [], provider: `0x${"0".repeat(64)}`, subject: 0n },
    snipeList: [...b.plan.snipeList],
    openingBuyQuote: b.openingBuy,
    openingBuyRecipient: b.plan.safe,
    minTokensOut: b.minTokensOut,
    devLock: { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 },
    maxSeedQuote: b.seed,
    expectedTermsHash: b.termsHash,
    deadline: b.deadline,
    maxLaunchFee: b.launchFee,
  };
}

export const launchData = (p: LaunchParams): Hex => encodeFunctionData({ abi: PORTAL_LAUNCH, functionName: "launch", args: [p] });

/** The flat Safe transaction check-launch --tx reads: it carries safeTxGas and the nonce, which a transaction-builder export can't. */
export function flatTxJson(t: { to: Address; data: Hex; nonce: bigint; safeTxGas: bigint }): string {
  return `${JSON.stringify({ to: t.to, value: "0", data: t.data, operation: 0, nonce: t.nonce.toString(), safeTxGas: t.safeTxGas.toString(), baseGas: "0", gasPrice: "0", gasToken: "0x0000000000000000000000000000000000000000", refundReceiver: "0x0000000000000000000000000000000000000000" }, null, 2)}\n`;
}
