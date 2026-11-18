import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, type Address, type PublicClient } from "viem";
import { CANONICAL_HANDLER, GUARD_SLOT, HANDLER_SLOT, MODULE_GUARD_SLOT, modulesProblem, ModulesRefused, parseAllowedModules, readModules, requireStatedModules, SENTINEL_MODULES } from "./safe-modules.js";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const SAFE = a(0x5afe);
const notStated = (e: unknown) => e instanceof ModulesRefused && e.reason === "MODULES_NOT_STATED";

/** A client whose Safe answers getModulesPaginated the way Safe v1.4.1's ModuleManager.sol:144-175 does, over a linked list. */
function fakeSafe(modulesByBlock: (block: bigint | undefined) => Address[], calls: Array<{ start: Address; block: bigint | undefined }> = [], slots: Record<string, Address> = {}, code: `0x${string}` = "0x"): PublicClient {
  const word = (a: Address | undefined) => `0x${(a ?? "0x").slice(2).padStart(64, "0")}`;
  return {
    getStorageAt: async (r: { slot: string }) => word(slots[r.slot]),
    getCode: async () => code,
    readContract: async (r: { functionName: string; args: [Address, bigint]; blockNumber?: bigint }) => {
      assert.equal(r.functionName, "getModulesPaginated");
      const [start, pageSize] = r.args;
      calls.push({ start, block: r.blockNumber });
      const list = modulesByBlock(r.blockNumber);
      const from = start === SENTINEL_MODULES ? 0 : list.indexOf(start) + 1;
      if (start !== SENTINEL_MODULES && from === 0) throw new Error("GS105");
      const page = list.slice(from, from + Number(pageSize));
      const end = from + page.length >= list.length;
      return [page, end ? SENTINEL_MODULES : page[page.length - 1]] as const;
    },
  } as unknown as PublicClient;
}

test("DD3 proof case 1: zero modules, stated as [], passes", async () => {
  const client = fakeSafe(() => []);
  assert.deepEqual(await requireStatedModules(client, SAFE, parseAllowedModules({ allowedModules: [] }), 100n), []);
});

test("DD3 proof case 2: a stated module passes, in any order", async () => {
  const client = fakeSafe(() => [a(1), a(2)]);
  assert.deepEqual(await requireStatedModules(client, SAFE, [a(2), a(1)], 100n), [a(1), a(2)]);
});

test("DD3 proof case 3: an unstated module is refused", async () => {
  const client = fakeSafe(() => [a(1), a(2)]);
  await assert.rejects(requireStatedModules(client, SAFE, [a(1)], 100n), (e: unknown) => notStated(e) && /enabled but not stated: 0x0000000000000000000000000000000000000002/.test(String(e)));
  await assert.rejects(requireStatedModules(fakeSafe(() => [a(1)]), SAFE, [], 100n), notStated, "[] with one module enabled");
});

test("DD3 proof case 4: a stated module that has been removed is refused", async () => {
  const client = fakeSafe(() => [a(1)]);
  await assert.rejects(requireStatedModules(client, SAFE, [a(1), a(2)], 100n), (e: unknown) => notStated(e) && /stated but not enabled: 0x0000000000000000000000000000000000000002/.test(String(e)));
});

test("DD3 proof case 5: a missing field is refused", () => {
  assert.throws(() => parseAllowedModules({}), notStated);
  assert.throws(() => parseAllowedModules({ allowedModules: null }), notStated);
  assert.throws(() => parseAllowedModules({ allowedModules: ["0xnope"] }), notStated);
  assert.throws(() => parseAllowedModules({ allowedModules: [a(1).toLowerCase().replace("0x", "0X")] }), notStated);
  assert.throws(() => parseAllowedModules({ allowedModules: [a(1), a(1)] }), notStated);
  assert.throws(() => parseAllowedModules([]), notStated);
});

test("stale reads: a module enabled after the read block is still seen at the head", async () => {
  const client = fakeSafe((block) => (block === undefined ? [a(1), a(9)] : [a(1)]));
  await assert.rejects(requireStatedModules(client, SAFE, [a(1)], 100n), (e: unknown) => notStated(e) && /at the head/.test(String(e)));
});

test("paging: from the sentinel to the end, 10 per page, every module once", async () => {
  const many = Array.from({ length: 23 }, (_, i) => a(0x100 + i));
  const calls: Array<{ start: Address; block: bigint | undefined }> = [];
  assert.deepEqual(await readModules(fakeSafe(() => many, calls), SAFE, 7n), many);
  assert.deepEqual(calls.map((c) => c.start), [SENTINEL_MODULES, many[9], many[19]]);
  assert.ok(calls.every((c) => c.block === 7n));
});

test("a Safe that doesn't answer, or answers a page that doesn't end at its last module, is refused", async () => {
  const broken = { readContract: async () => { throw new Error("execution reverted"); } } as unknown as PublicClient;
  await assert.rejects(readModules(broken, SAFE, 1n), (e: unknown) => e instanceof ModulesRefused && e.reason === "MODULES_UNREADABLE");
  const lying = { readContract: async () => [[a(1)], a(7)] } as unknown as PublicClient;
  await assert.rejects(readModules(lying, SAFE, 1n), (e: unknown) => e instanceof ModulesRefused && e.reason === "MODULES_UNREADABLE");
});

test("modulesProblem is order-insensitive and names both sides", () => {
  assert.equal(modulesProblem([a(1), a(2)], [a(2), a(1)]), null);
  assert.equal(modulesProblem([], []), null);
  const p = modulesProblem([a(1), a(3)], [a(1), a(2)])!;
  assert.match(p, /enabled but not stated: 0x0+3/);
  assert.match(p, /stated but not enabled: 0x0+2/);
});

const notCanonical = (e: unknown) => e instanceof ModulesRefused && e.reason === "SAFE_CONFIG_NOT_CANONICAL";

test("tools audit round 1, M-1: a fallback handler that isn't none or Safe's canonical one is refused", async () => {
  const usdc = getAddress("0x3600000000000000000000000000000000000000");
  await assert.rejects(requireStatedModules(fakeSafe(() => [], [], { [HANDLER_SLOT]: usdc }), SAFE, [], 100n), (e: unknown) => notCanonical(e) && /fallback handler is 0x3600/.test(String(e)));
  // The canonical address with other code is refused too.
  await assert.rejects(requireStatedModules(fakeSafe(() => [], [], { [HANDLER_SLOT]: CANONICAL_HANDLER }, "0x6001"), SAFE, [], 100n), (e: unknown) => notCanonical(e) && /isn't Safe's CompatibilityFallbackHandler/.test(String(e)));
  // None passes.
  assert.deepEqual(await requireStatedModules(fakeSafe(() => [], [], {}), SAFE, [], 100n), []);
});

test("tools audit round 1, M-1: a guard or a module guard is refused", async () => {
  await assert.rejects(requireStatedModules(fakeSafe(() => [], [], { [GUARD_SLOT]: a(0x9a) }), SAFE, [], 100n), (e: unknown) => notCanonical(e) && /transaction guard/.test(String(e)));
  await assert.rejects(requireStatedModules(fakeSafe(() => [], [], { [MODULE_GUARD_SLOT]: a(0x9b) }), SAFE, [], 100n), (e: unknown) => notCanonical(e) && /module guard/.test(String(e)));
});

test("tools audit round 1, L-2: a plan file stating allowedModules twice is refused", async () => {
  const { allowedModulesFromPlanFile } = await import("./plan-modules.js");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const path = join(mkdtempSync(join(tmpdir(), "plan-dup-")), "plan.json");
  writeFileSync(path, `{"allowedModules": [], "allowedModules": ["${a(0xe11)}"]}`);
  assert.throws(() => allowedModulesFromPlanFile(path), (e: unknown) => e instanceof ModulesRefused && /more than once/.test(String(e)));
});

test("tools audit round 2, L-2: a repeated allowedModules key written with a \\u escape is refused too", async () => {
  const { allowedModulesFromPlanFile } = await import("./plan-modules.js");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const path = join(mkdtempSync(join(tmpdir(), "plan-esc-")), "plan.json");
  // "allowedModules" with its first letter escaped: JSON.parse reads the same key and keeps the second list.
  writeFileSync(path, `{"allowedModules": [], "\\u0061llowedModules": ["${a(0xe11)}"]}`);
  assert.throws(() => allowedModulesFromPlanFile(path), (e: unknown) => e instanceof ModulesRefused && /more than once/.test(String(e)));
  // A nested object may reuse a name: only a repeat within one object is refused.
  writeFileSync(path, `{"allowedModules": [], "note": {"allowedModules": 1}}`);
  assert.deepEqual(allowedModulesFromPlanFile(path), []);
});

// ---- M1.10 R9-35: the module list's refusals that no test exercised

const unreadable = (e: unknown) => e instanceof ModulesRefused && e.reason === "MODULES_UNREADABLE";
/** A Safe whose pages are given outright, by `start`: what a broken or hostile node could answer. */
function scripted(pages: Record<string, readonly [Address[], Address]>): PublicClient {
  return { readContract: async (r: { args: [Address, bigint] }) => pages[getAddress(r.args[0])] ?? (() => { throw new Error("GS105"); })() } as unknown as PublicClient;
}

test("R9-35: a module listed twice, on one page or across two, is refused", async () => {
  await assert.rejects(readModules(scripted({ [SENTINEL_MODULES]: [[a(1), a(1)], SENTINEL_MODULES] }), SAFE, 1n), (e: unknown) => unreadable(e) && /listed module 0x0+1 twice/.test(String(e)));
  const ten = Array.from({ length: 10 }, (_, i) => a(0x100 + i));
  // Page two starts again at the last module of page one.
  await assert.rejects(readModules(scripted({ [SENTINEL_MODULES]: [ten, ten[9]], [ten[9]]: [[ten[9], a(0x200)], SENTINEL_MODULES] }), SAFE, 1n), (e: unknown) => unreadable(e) && /twice/.test(String(e)));
});

test("R9-35: a page that skips modules, or is empty and not the end, is refused", async () => {
  const ten = Array.from({ length: 10 }, (_, i) => a(0x100 + i));
  // `next` points into the page, not at its last module: the modules after it would be skipped.
  await assert.rejects(readModules(scripted({ [SENTINEL_MODULES]: [ten, ten[4]], [ten[4]]: [ten.slice(5), SENTINEL_MODULES] }), SAFE, 1n), (e: unknown) => unreadable(e) && /isn't its last module/.test(String(e)));
  // `next` points past the page, at a module this read never saw.
  await assert.rejects(readModules(scripted({ [SENTINEL_MODULES]: [ten, a(0x300)], [a(0x300)]: [[], SENTINEL_MODULES] }), SAFE, 1n), unreadable);
  await assert.rejects(readModules(scripted({ [SENTINEL_MODULES]: [[], a(0x5)] }), SAFE, 1n), (e: unknown) => unreadable(e) && /isn't its last module/.test(String(e)));
});

test("R9-35: a list that never ends is refused after 50 pages of 10, not followed for ever", async () => {
  let n = 0;
  const endless = { readContract: async () => { const page = Array.from({ length: 10 }, () => a(0x1000 + n++)); return [page, page[9]] as const; } } as unknown as PublicClient;
  await assert.rejects(readModules(endless, SAFE, 1n), (e: unknown) => unreadable(e) && /more than 500 modules/.test(String(e)));
  assert.equal(n, 500, "exactly 50 pages were read");
  // 50 pages that do end are read whole.
  const many = Array.from({ length: 495 }, (_, i) => a(0x2000 + i));
  assert.equal((await readModules(fakeSafe(() => many), SAFE, 1n)).length, 495);
});

test("R9-35: allowedModules refuses a mixed-case address whose EIP-55 checksum is wrong, and takes lower case or the right checksum", () => {
  const good = "0x9641d764fc13c8B624c04430C7356C1C7C8102e2"; // MultiSendCallOnly 1.4.1, EIP-55 as viem writes it
  assert.equal(getAddress(good), good);
  const flipped = good.replace("B624", "b624"); // one letter's case changed
  assert.throws(() => parseAllowedModules({ allowedModules: [flipped] }), (e: unknown) => notStated(e) && /valid checksum/.test(String(e)));
  assert.throws(() => parseAllowedModules({ allowedModules: [good.toUpperCase().replace("0X", "0x")] }), notStated, "all upper case is mixed case to EIP-55, and its checksum is wrong");
  assert.deepEqual(parseAllowedModules({ allowedModules: [good.toLowerCase()] }), [good]);
  assert.deepEqual(parseAllowedModules({ allowedModules: [good] }), [good]);
  // The same module in two spellings is one module, named twice.
  assert.throws(() => parseAllowedModules({ allowedModules: [good, good.toLowerCase()] }), (e: unknown) => notStated(e) && /twice/.test(String(e)));
});
