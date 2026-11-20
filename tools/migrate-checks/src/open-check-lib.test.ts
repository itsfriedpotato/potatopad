/** Round 8 T14: open-check's rules, with no chain. The root builder is held to a tree the OpenZeppelin library itself made. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { ARC_V3_POSITION_MANAGER, CANONICAL_DECIMAL, checkBalances, checkLpAgainstChain, checkOpenCall, checkOpened, checkOtherLp, checkPoolAccount, checkSnapshot, checkSupply, checkUri, isRevert, NPM_ABI, openDepositsData, OpenRefused, OpenSimFailed, parseSnapshot, POOL_DUST_RAW, positionValueCalls, proofVerifies, standardLeaf, standardRoot, type LpReading, type OtherLp } from "./open-check-lib.js";
import type { SafeTx } from "./safe-tx.js";

const fixture = JSON.parse(readFileSync(new URL("../../../contracts-migrate/test/fixtures/merkle-parity.json", import.meta.url), "utf8")) as { chainId: number; token: string; snapshotBlock: string; root: Hex; holderCount: number; includedTotal: string; excludedTotal: string; totalSupply: string; holders: Array<{ address: string; balance: string; proof: Hex[] }> };
const entries = fixture.holders.map((h) => ({ address: getAddress(h.address), balance: BigInt(h.balance) }));
const NONE_LP = { decision: "none", pool: "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db", positionManager: "0x0000000000000000000000000000000000001377", kairoOutsideExcluded: "0", positions: [], credits: [] };
/** M1.8: proofs.json lists its exclusions. The fixture predates that, so its excludedTotal is given to one excluded address here. */
const DEAD = getAddress("0x000000000000000000000000000000000000dEaD");
const EXCLUDED = [{ address: DEAD, balance: fixture.excludedTotal, reason: "burn address" }];
const withRound8 = (o: Record<string, unknown> = {}) => JSON.stringify({ ...fixture, otherLp: NONE_LP, reconciled: { addresses: 30, logs: 90 }, excluded: EXCLUDED, ...o });
const refused = (code: string) => (e: unknown) => e instanceof OpenRefused && e.code === code;
const ctx = { chainId: fixture.chainId, oldToken: getAddress(fixture.token), readBlock: BigInt(fixture.snapshotBlock) + 10n };

test("the root rebuilt with viem equals the OpenZeppelin library's, and every proof it wrote verifies against it", () => {
  assert.equal(standardRoot(entries), fixture.root);
  for (const h of fixture.holders) assert.ok(proofVerifies(fixture.root, standardLeaf(getAddress(h.address), BigInt(h.balance)), h.proof));
  assert.equal(standardRoot([...entries].reverse()), fixture.root, "the order of the file's holders can't change the root");
});

test("a tampered list builds another root: one raw unit, a swapped address, an extra leaf, a missing leaf", () => {
  const bumped = entries.map((e, i) => (i === 3 ? { ...e, balance: e.balance + 1n } : e));
  const swapped = entries.map((e, i) => (i === 0 ? { ...e, address: getAddress("0x00000000000000000000000000000000000bad01") } : e));
  const extra = [...entries, { address: getAddress("0x00000000000000000000000000000000000bad02"), balance: 1n }];
  for (const list of [bumped, swapped, extra, entries.slice(1)]) assert.notEqual(standardRoot(list), fixture.root);
  assert.ok(!proofVerifies(fixture.root, standardLeaf(entries[3].address, entries[3].balance + 1n), fixture.holders[3].proof as Hex[]));
});

test("the real snapshot shape passes, and the round-8 fields are required", () => {
  assert.equal(checkSnapshot(parseSnapshot(withRound8()), ctx), fixture.root);
  // The fixture is round 8 output now. Without its two round 8 fields it is what an older snapshot tool wrote.
  const { otherLp: _lp, reconciled: _rec, ...older } = fixture as typeof fixture & { otherLp?: unknown; reconciled?: unknown };
  assert.throws(() => parseSnapshot(JSON.stringify(older)), refused("SNAPSHOT_OLD"));
  // M1.8: the fixture was written before proofs.json listed its exclusions, so it is now an old snapshot.
  assert.throws(() => parseSnapshot(JSON.stringify(fixture)), refused("SNAPSHOT_OLD"));
  assert.throws(() => parseSnapshot(withRound8({ excluded: undefined })), refused("SNAPSHOT_OLD"));
  assert.throws(() => parseSnapshot(withRound8({ otherLp: undefined })), refused("SNAPSHOT_OLD"));
  assert.throws(() => parseSnapshot("not json"), refused("SNAPSHOT_FILE"));
  assert.throws(() => parseSnapshot(withRound8({ holders: [{ ...fixture.holders[0], extra: 1 }] })), refused("SNAPSHOT_FILE"));
  assert.throws(() => parseSnapshot(withRound8({ snapshotBlock: 90 })), refused("SNAPSHOT_FILE"));
});

test("each file-level refusal names itself", () => {
  const s = () => parseSnapshot(withRound8());
  assert.throws(() => checkSnapshot(s(), { ...ctx, chainId: 5042 }), refused("SNAPSHOT_CHAIN"));
  assert.throws(() => checkSnapshot(s(), { ...ctx, oldToken: getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA") }), refused("SNAPSHOT_TOKEN"));
  assert.throws(() => checkSnapshot(s(), { ...ctx, readBlock: BigInt(fixture.snapshotBlock) - 1n }), refused("SNAPSHOT_BLOCK"));
  assert.throws(() => checkSnapshot(parseSnapshot(withRound8({ snapshotBlock: "0" })), ctx), refused("SNAPSHOT_BLOCK"));
  assert.throws(() => checkSnapshot(parseSnapshot(withRound8({ root: `0x${"11".repeat(32)}` })), ctx), refused("SNAPSHOT_ROOT"));
  assert.throws(() => checkSnapshot(parseSnapshot(withRound8({ holders: [...fixture.holders, fixture.holders[0]], holderCount: fixture.holderCount + 1 })), ctx), refused("SNAPSHOT_DUPLICATE"));
  assert.throws(() => checkSnapshot(parseSnapshot(withRound8({ holderCount: fixture.holderCount - 1 })), ctx), refused("SNAPSHOT_TOTALS"));
  assert.throws(() => checkSnapshot(parseSnapshot(withRound8({ includedTotal: (BigInt(fixture.includedTotal) + 1n).toString() })), ctx), refused("SNAPSHOT_TOTALS"));
  assert.throws(() => checkSnapshot(parseSnapshot(withRound8({ totalSupply: (BigInt(fixture.totalSupply) + 1n).toString() })), ctx), refused("SNAPSHOT_TOTALS"));
  const badProof = fixture.holders.map((h, i) => (i === 5 ? { ...h, proof: [...h.proof].reverse() } : h));
  assert.throws(() => checkSnapshot(parseSnapshot(withRound8({ holders: badProof })), ctx), refused("SNAPSHOT_PROOF"));
});

test("every leaf is the chain's balance, plus a credit only where the snapshot says so", () => {
  const s = parseSnapshot(withRound8());
  const chain = new Map<Address, bigint>(s.holders.map((h) => [h.address, h.balance]));
  checkBalances(s.holders, chain, new Map(), s.snapshotBlock);
  const short = new Map(chain);
  short.set(s.holders[2].address, s.holders[2].balance - 1n);
  assert.throws(() => checkBalances(s.holders, short, new Map(), s.snapshotBlock), refused("SNAPSHOT_BALANCE"));
  checkBalances(s.holders, short, new Map([[s.holders[2].address, 1n]]), s.snapshotBlock);
  const missing = new Map(chain);
  missing.delete(s.holders[0].address);
  assert.throws(() => checkBalances(s.holders, missing, new Map(), s.snapshotBlock), refused("SNAPSHOT_BALANCE"));
});

test("the LP decision says one thing: credits only with include, and exactly the credited positions", () => {
  const holder = getAddress(fixture.holders[0].address);
  const holders = new Set<Address>([holder]);
  const lp = (o: Partial<OtherLp>): OtherLp => ({ decision: "include", pool: getAddress(NONE_LP.pool), positionManager: getAddress(NONE_LP.pool), kairoOutsideExcluded: 7n, positions: [{ tokenId: 1n, owner: holder, kairo: 7n, credited: true }], credits: new Map([[holder, 7n]]), excludedOwnerPositions: [], statedByHand: null, ...o });
  checkOtherLp(lp({}), holders);
  checkOtherLp(lp({ decision: "exclude", positions: [{ tokenId: 1n, owner: holder, kairo: 7n, credited: false }], credits: new Map() }), holders);
  checkOtherLp(lp({ decision: "none", kairoOutsideExcluded: 0n, positions: [], credits: new Map() }), holders);
  assert.throws(() => checkOtherLp(lp({ decision: "exclude" }), holders), refused("SNAPSHOT_LP"));
  assert.throws(() => checkOtherLp(lp({ decision: "none" }), holders), refused("SNAPSHOT_LP"));
  assert.throws(() => checkOtherLp(lp({ credits: new Map([[holder, 8n]]) }), holders), refused("SNAPSHOT_LP"));
  assert.throws(() => checkOtherLp(lp({ credits: new Map() }), holders), refused("SNAPSHOT_LP"));
  assert.throws(() => checkOtherLp(lp({ kairoOutsideExcluded: 6n }), holders), refused("SNAPSHOT_LP"));
  assert.throws(() => checkOtherLp(lp({}), new Set()), refused("SNAPSHOT_LP"));
  assert.throws(() => parseSnapshot(withRound8({ otherLp: { ...NONE_LP, decision: "maybe" } })), refused("SNAPSHOT_FILE"));
});

test("the URI: printable ASCII, no space, no lookalike, ipfs:// or https://, at most 512 bytes", () => {
  checkUri("ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi");
  checkUri("https://argus.world/migrate/kairo/proofs.json");
  for (const bad of ["", "ipfs://abc def", "http://argus.world/x", "ipfs://abсd", "argus.world/x", "ipfs://", `https://${"a".repeat(600)}`, "ipfs://abc\n"]) assert.throws(() => checkUri(bad), refused("URI"), JSON.stringify(bad));
});

const MIG = getAddress("0x00000000000000000000000000000000000000a1");
const ROOT = fixture.root;
const flat = (o: Partial<SafeTx> = {}): SafeTx => ({ to: MIG, value: 0n, data: openDepositsData(ROOT, 90n, "ipfs://x"), operation: 0, nonce: 3n, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: "0x0000000000000000000000000000000000000000", refundReceiver: "0x0000000000000000000000000000000000000000", form: "flat", ...o });
const want = { migration: MIG, root: ROOT, snapshotBlock: 90n, uri: "ipfs://x", safeNonce: 3n };

test("the transaction is exactly the Safe calling openDeposits(root, block, uri) on the migration", () => {
  checkOpenCall(flat(), want);
  checkOpenCall(flat({ nonce: null }), want);
  assert.throws(() => checkOpenCall(flat({ to: getAddress("0x00000000000000000000000000000000000000a2") }), want), refused("NOT_THE_MIGRATION"));
  assert.throws(() => checkOpenCall(flat({ operation: 1 }), want), refused("DELEGATECALL"));
  assert.throws(() => checkOpenCall(flat({ value: 1n }), want), refused("NONZERO_VALUE"));
  assert.throws(() => checkOpenCall(flat({ gasPrice: 1n }), want), refused("REFUND_FIELDS"));
  assert.throws(() => checkOpenCall(flat({ safeTxGas: 1n }), want), refused("SAFE_TX_GAS"));
  assert.throws(() => checkOpenCall(flat({ nonce: 2n }), want), refused("STALE_NONCE"));
  assert.throws(() => checkOpenCall(flat({ data: "0x12345678" }), want), refused("NOT_OPEN_DEPOSITS"));
  assert.throws(() => checkOpenCall(flat({ data: openDepositsData(`0x${"22".repeat(32)}`, 90n, "ipfs://x") }), want), refused("CALLDATA_ROOT"));
  assert.throws(() => checkOpenCall(flat({ data: openDepositsData(ROOT, 91n, "ipfs://x") }), want), refused("CALLDATA_BLOCK"));
  assert.throws(() => checkOpenCall(flat({ data: openDepositsData(ROOT, 90n, "ipfs://y") }), want), refused("CALLDATA_URI"));
  const trailing = `${openDepositsData(ROOT, 90n, "ipfs://x")}00` as Hex;
  assert.throws(() => checkOpenCall(flat({ data: trailing }), want), refused("NON_CANONICAL_CALLDATA"));
});

test("the fork must show exactly what was checked", () => {
  const ok = { events: [{ root: ROOT, snapshotBlock: 90n, uri: "ipfs://x", depositEnd: 1_000n + 1_209_600n }], phase: 1, merkleRoot: ROOT, snapshotBlock: 90n, snapshotUri: "ipfs://x", depositEnd: 1_000n + 1_209_600n, minedTimestamp: 1_000n, depositDuration: 1_209_600n };
  const w = { root: ROOT, snapshotBlock: 90n, uri: "ipfs://x" };
  checkOpened(ok, w);
  const sim = (code: string) => (e: unknown) => e instanceof OpenSimFailed && e.code === code;
  assert.throws(() => checkOpened({ ...ok, events: [] }, w), sim("SIM_EVENT"));
  assert.throws(() => checkOpened({ ...ok, events: [{ ...ok.events[0], uri: "ipfs://y" }] }, w), sim("SIM_EVENT"));
  assert.throws(() => checkOpened({ ...ok, phase: 5 }, w), sim("SIM_STATE"));
  assert.throws(() => checkOpened({ ...ok, snapshotUri: "ipfs://y" }, w), sim("SIM_STATE"));
  assert.throws(() => checkOpened({ ...ok, depositEnd: ok.depositEnd + 1n }, w), sim("SIM_STATE"));
});

test("round 8 review: with include, every credit is re-derived from the chain, and nothing about it is taken from the file", () => {
  const POOLX = getAddress("0x00000000000000000000000000000000000000d4");
  const OWNER = getAddress("0x00000000000000000000000000000000000000a1");
  const OTHER = getAddress("0x00000000000000000000000000000000000000b2");
  const lp: OtherLp = { decision: "include", pool: POOLX, positionManager: ARC_V3_POSITION_MANAGER, kairoOutsideExcluded: 42n, positions: [{ tokenId: 1n, owner: OWNER, kairo: 42n, credited: true }], credits: new Map([[OWNER, 42n]]), excludedOwnerPositions: [], statedByHand: null };
  const reading = (r: Partial<LpReading> = {}) => new Map([[1n, { owner: OWNER, inPool: true, value: 42n, ...r }]]);
  const ok = { chainId: 5042, sourcePool: POOLX, readings: reading() };
  assert.equal(checkLpAgainstChain(lp, ok), 1);
  assert.equal(checkLpAgainstChain({ ...lp, decision: "exclude" }, { ...ok, readings: new Map() }), 0, "exclude and none credit nothing, so there is nothing to re-derive");
  const chainRefused = (o: Parameters<typeof checkLpAgainstChain>[1], l: OtherLp = lp) => assert.throws(() => checkLpAgainstChain(l, o), refused("SNAPSHOT_LP_CHAIN"));
  chainRefused({ ...ok, sourcePool: OTHER });
  chainRefused(ok, { ...lp, positionManager: OTHER });
  assert.equal(checkLpAgainstChain({ ...lp, positionManager: OTHER }, { ...ok, chainId: 31337 }), 1, "the manager is pinned on Arc only");
  chainRefused({ ...ok, readings: reading({ value: 43n }) });
  chainRefused({ ...ok, readings: reading({ owner: OTHER }) });
  chainRefused({ ...ok, readings: reading({ owner: null }) });
  chainRefused({ ...ok, readings: reading({ inPool: false }) });
  chainRefused({ ...ok, readings: reading({ value: null }) });
  chainRefused({ ...ok, readings: new Map() });
  chainRefused(ok, { ...lp, positions: [...lp.positions, ...lp.positions] });
});
// ---- M1.10 R9-35: refusals no test exercised at b107da57

test("R9-35: checkSupply refuses a recorded totalSupply the chain doesn't have, by one raw unit either way", () => {
  checkSupply(10n ** 27n, 10n ** 27n, 5n);
  assert.throws(() => checkSupply(10n ** 27n, 10n ** 27n + 1n, 5n), refused("SNAPSHOT_SUPPLY"));
  assert.throws(() => checkSupply(10n ** 27n, 10n ** 27n - 1n, 5n), (e: unknown) => refused("SNAPSHOT_SUPPLY")(e) && /at block 5/.test(String(e)));
});

test("R9-35: an excluded owner's position is held to the chain: read, its owner's, in the pool, at the listed amount", () => {
  const POOLX = getAddress("0x00000000000000000000000000000000000000d4");
  const OWNER = getAddress("0x00000000000000000000000000000000000000a1");
  const LOCKER = getAddress("0x00000000000000000000000000000000000000e4");
  const lp: OtherLp = { decision: "include", pool: POOLX, positionManager: ARC_V3_POSITION_MANAGER, kairoOutsideExcluded: 42n, positions: [{ tokenId: 1n, owner: OWNER, kairo: 42n, credited: true }], credits: new Map([[OWNER, 42n]]), excludedOwnerPositions: [{ tokenId: 2n, owner: LOCKER, kairo: 90n }], statedByHand: null };
  const readings = (r2: Partial<LpReading> | null) => new Map<bigint, LpReading>([[1n, { owner: OWNER, inPool: true, value: 42n }], ...(r2 === null ? [] : [[2n, { owner: LOCKER, inPool: true, value: 90n, ...r2 }] as [bigint, LpReading]])]);
  const at = (r2: Partial<LpReading> | null) => ({ chainId: 5042, sourcePool: POOLX, readings: readings(r2) });
  assert.equal(checkLpAgainstChain(lp, at({})), 2);
  const no = (r2: Partial<LpReading> | null, pattern: RegExp) => assert.throws(() => checkLpAgainstChain(lp, at(r2)), (e: unknown) => refused("SNAPSHOT_LP_CHAIN")(e) && pattern.test(String(e)), JSON.stringify(r2, (_, v) => (typeof v === "bigint" ? `${v}` : v)));
  no(null, /an excluded owner's\) has no owner at the snapshot block, or wasn't read/);
  no({ owner: null }, /has no owner/);
  no({ owner: OWNER }, /belongs to 0x0+[aA]1 at the snapshot block, and the snapshot lists it as excluded/);
  no({ inPool: false }, /position 2 isn't in/);
  no({ value: 89n }, /position 2 \(an excluded owner's\) gives back 89 raw at the snapshot block, and the snapshot lists 90/);
  no({ value: null }, /position 2 \(an excluded owner's\) couldn't be valued/);
});

test("R9-35: the pool's account: an overcount is refused, rounding passes, and a stated figure passes only when it is exactly the unexplained one", () => {
  const lp = (statedByHand: bigint | null) => ({ positions: [{ tokenId: 1n, owner: getAddress("0x00000000000000000000000000000000000000a1"), kairo: 100n, credited: true }], excludedOwnerPositions: [{ tokenId: 2n, owner: getAddress("0x00000000000000000000000000000000000000e4"), kairo: 50n }], statedByHand });
  assert.deepEqual(checkPoolAccount(lp(null), { poolBalance: 160n, protocolFees: 10n }), { positionsTotal: 150n, unexplained: 0n, stated: false });
  // The listed positions and fees come to more than the pool holds: one raw unit over is refused.
  assert.throws(() => checkPoolAccount(lp(null), { poolBalance: 159n, protocolFees: 10n }), (e: unknown) => refused("SNAPSHOT_LP_CHAIN")(e) && /come to more than the pool holds \(159\)/.test(String(e)));
  // Exactly the rounding allowance passes unstated; one more is POOL_UNEXPLAINED.
  assert.equal(checkPoolAccount(lp(null), { poolBalance: 160n + POOL_DUST_RAW, protocolFees: 10n }).stated, false);
  assert.equal(POOL_DUST_RAW, 1_000_000_000_000n, "migrate-snapshot's POOL_DUST_RAW, 1e12 raw");
  const over = 160n + POOL_DUST_RAW + 1n;
  assert.throws(() => checkPoolAccount(lp(null), { poolBalance: over, protocolFees: 10n }), (e: unknown) => refused("SNAPSHOT_LP_CHAIN")(e) && /POOL_UNEXPLAINED/.test(String(e)));
  // Stated: exactly the figure passes and says so; any other is refused, and the refusal names what was stated.
  assert.deepEqual(checkPoolAccount(lp(POOL_DUST_RAW + 1n), { poolBalance: over, protocolFees: 10n }), { positionsTotal: 150n, unexplained: POOL_DUST_RAW + 1n, stated: true });
  assert.throws(() => checkPoolAccount(lp(POOL_DUST_RAW), { poolBalance: over, protocolFees: 10n }), (e: unknown) => refused("SNAPSHOT_LP_CHAIN")(e) && /and the snapshot stated 1000000000000 by hand/.test(String(e)));
  assert.throws(() => checkPoolAccount(lp(POOL_DUST_RAW + 2n), { poolBalance: over, protocolFees: 10n }), refused("SNAPSHOT_LP_CHAIN"));
});

test("R9-35: parseSnapshot's shape rules, each refused as SNAPSHOT_FILE (or SNAPSHOT_LP / SNAPSHOT_OLD where it names one)", () => {
  const base = JSON.parse(withRound8()) as Record<string, unknown>;
  const lpBase = { ...NONE_LP, excludedOwnerPositions: [] as unknown[] };
  const h0 = fixture.holders[0];
  const variants: Array<[string, string, string]> = [
    ["a repeated key", `{"chainId": 1, "chainId": 2}`, "SNAPSHOT_FILE"],
    ["an array, not an object", "[]", "SNAPSHOT_FILE"],
    ["holders not an array", JSON.stringify({ ...base, holders: {} }), "SNAPSHOT_FILE"],
    ["a holder that isn't an object", JSON.stringify({ ...base, holders: [7] }), "SNAPSHOT_FILE"],
    ["a holder's proof not an array", JSON.stringify({ ...base, holders: [{ ...h0, proof: "0x" }] }), "SNAPSHOT_FILE"],
    ["a proof word that isn't 32 bytes", JSON.stringify({ ...base, holders: [{ ...h0, proof: ["0x1234"] }] }), "SNAPSHOT_FILE"],
    ["a balance written as a number", JSON.stringify({ ...base, holders: [{ ...h0, balance: 5 }] }), "SNAPSHOT_FILE"],
    ["a balance in hex", JSON.stringify({ ...base, holders: [{ ...h0, balance: "0x10" }] }), "SNAPSHOT_FILE"],
    ["a holder address that isn't one", JSON.stringify({ ...base, holders: [{ ...h0, address: "0x1234" }] }), "SNAPSHOT_FILE"],
    ["excluded not an array", JSON.stringify({ ...base, excluded: {} }), "SNAPSHOT_FILE"],
    ["an excluded row that isn't an object", JSON.stringify({ ...base, excluded: ["x"] }), "SNAPSHOT_FILE"],
    ["an excluded row with a stray field", JSON.stringify({ ...base, excluded: [{ ...EXCLUDED[0], note: 1 }] }), "SNAPSHOT_FILE"],
    ["an excluded row with no reason", JSON.stringify({ ...base, excluded: [{ address: DEAD, balance: fixture.excludedTotal }] }), "SNAPSHOT_FILE"],
    ["otherLp not an object", JSON.stringify({ ...base, otherLp: [] }), "SNAPSHOT_FILE"],
    ["otherLp.positions not an array", JSON.stringify({ ...base, otherLp: { ...lpBase, positions: {} } }), "SNAPSHOT_FILE"],
    ["otherLp.credits not an array", JSON.stringify({ ...base, otherLp: { ...lpBase, credits: {} } }), "SNAPSHOT_FILE"],
    ["a position that isn't an object", JSON.stringify({ ...base, otherLp: { ...lpBase, positions: [1] } }), "SNAPSHOT_FILE"],
    ["a position whose credited isn't a boolean", JSON.stringify({ ...base, otherLp: { ...lpBase, positions: [{ tokenId: "1", owner: DEAD, kairo: "1", credited: "yes" }] } }), "SNAPSHOT_FILE"],
    ["a credit that isn't an object", JSON.stringify({ ...base, otherLp: { ...lpBase, credits: [1] } }), "SNAPSHOT_FILE"],
    ["a credit amount as a number", JSON.stringify({ ...base, otherLp: { ...lpBase, credits: [{ address: DEAD, amount: 1 }] } }), "SNAPSHOT_FILE"],
    ["one address credited twice", JSON.stringify({ ...base, otherLp: { ...lpBase, credits: [{ address: DEAD, amount: "1" }, { address: DEAD, amount: "2" }] } }), "SNAPSHOT_LP"],
    ["excludedOwnerPositions not an array", JSON.stringify({ ...base, otherLp: { ...lpBase, excludedOwnerPositions: {} } }), "SNAPSHOT_FILE"],
    ["an excluded owner's position that isn't an object", JSON.stringify({ ...base, otherLp: { ...lpBase, excludedOwnerPositions: [1] } }), "SNAPSHOT_FILE"],
    ["include with no excludedOwnerPositions", JSON.stringify({ ...base, otherLp: { ...NONE_LP, decision: "include" } }), "SNAPSHOT_OLD"],
    ["poolAccount not an object", JSON.stringify({ ...base, otherLp: { ...lpBase, poolAccount: 5 } }), "SNAPSHOT_FILE"],
    ["poolAccount.statedByHand as a number", JSON.stringify({ ...base, otherLp: { ...lpBase, poolAccount: { statedByHand: 5 } } }), "SNAPSHOT_FILE"],
    ["the LP pool address that isn't one", JSON.stringify({ ...base, otherLp: { ...lpBase, pool: "pool" } }), "SNAPSHOT_FILE"],
    ["reconciled not an object", JSON.stringify({ ...base, reconciled: 5 }), "SNAPSHOT_FILE"],
    ["reconciled.logs negative", JSON.stringify({ ...base, reconciled: { addresses: 1, logs: -1 } }), "SNAPSHOT_FILE"],
    ["a chainId as a string", JSON.stringify({ ...base, chainId: "31337" }), "SNAPSHOT_FILE"],
    ["a holderCount that isn't whole", JSON.stringify({ ...base, holderCount: 1.5 }), "SNAPSHOT_FILE"],
    ["a root that isn't 32 bytes", JSON.stringify({ ...base, root: "0x12" }), "SNAPSHOT_FILE"],
    ["a totalSupply with a sign", JSON.stringify({ ...base, totalSupply: "-1" }), "SNAPSHOT_FILE"],
  ];
  for (const [what, text, code] of variants) assert.throws(() => parseSnapshot(text), refused(code), what);
  // And the ones that pass: poolAccount null or absent, statedByHand null, a lower-case address.
  for (const ok of [{ ...lpBase, poolAccount: null }, { ...lpBase, poolAccount: { statedByHand: null } }, { ...lpBase, pool: NONE_LP.pool.toLowerCase() }]) parseSnapshot(JSON.stringify({ ...base, otherLp: ok }));
});

// ---- M1.10 R9-23, the open-check side

test("R9-23: a position is valued with collect(recipient = 0), so no transfer goes to its owner, with decreaseLiquidity first only when it has liquidity", () => {
  const legs = positionValueCalls(7n, 5n);
  assert.equal(legs.length, 2);
  const decrease = decodeFunctionData({ abi: NPM_ABI, data: legs[0] });
  assert.equal(decrease.functionName, "decreaseLiquidity");
  const collect = decodeFunctionData({ abi: NPM_ABI, data: legs[1] });
  assert.equal(collect.functionName, "collect");
  const params = (collect.args as unknown as [{ tokenId: bigint; recipient: Address; amount0Max: bigint; amount1Max: bigint }])[0];
  assert.equal(params.recipient, "0x0000000000000000000000000000000000000000");
  assert.equal(params.tokenId, 7n);
  assert.equal(params.amount0Max, 2n ** 128n - 1n);
  const owed = positionValueCalls(7n, 0n);
  assert.equal(owed.length, 1, "a position with no liquidity only collects what it is owed");
  assert.equal((decodeFunctionData({ abi: NPM_ABI, data: owed[0] }).args as unknown as [{ recipient: Address }])[0].recipient, "0x0000000000000000000000000000000000000000");
});

test("R9-23: only a revert makes a position unvaluable; an endpoint failure doesn't", () => {
  assert.equal(isRevert({ name: "CallExecutionError", cause: { name: "ExecutionRevertedError", details: "execution reverted" } }), true);
  assert.equal(isRevert({ name: "CallExecutionError", shortMessage: "Execution reverted with reason: STF." }), true);
  assert.equal(isRevert({ name: "RpcRequestError", code: 3, details: "execution reverted" }), true);
  assert.equal(isRevert({ name: "HttpRequestError", status: 503, details: "Service Unavailable" }), false);
  assert.equal(isRevert({ name: "CallExecutionError", cause: { name: "HttpRequestError", status: 429, details: "Too Many Requests" } }), false);
  assert.equal(isRevert({ name: "TimeoutError", shortMessage: "The request took too long to respond." }), false);
  assert.equal(isRevert(new Error("fetch failed")), false);
  assert.equal(isRevert(undefined), false);
});

test("R9-23: a credited position worth 0 needs no credit, as migrate-snapshot's lpCredits writes none for it", () => {
  const holder = getAddress(fixture.holders[0].address);
  const other = getAddress(fixture.holders[1].address);
  const lp: OtherLp = { decision: "include", pool: getAddress(NONE_LP.pool), positionManager: ARC_V3_POSITION_MANAGER, kairoOutsideExcluded: 7n, positions: [{ tokenId: 1n, owner: holder, kairo: 7n, credited: true }, { tokenId: 2n, owner: other, kairo: 0n, credited: true }], credits: new Map([[holder, 7n]]), excludedOwnerPositions: [], statedByHand: null };
  checkOtherLp(lp, new Set([holder, other]));
});

// ---- Review 10

test("R10-24: statedByHand is accepted only in the canonical form migrate-snapshot writes", () => {
  const base = JSON.parse(withRound8()) as Record<string, unknown>;
  const lpBase = { ...NONE_LP, excludedOwnerPositions: [] as unknown[] };
  const file = (statedByHand: unknown) => JSON.stringify({ ...base, otherLp: { ...lpBase, poolAccount: { statedByHand } } });
  for (const [text, value] of [["0", 0n], ["7", 7n], ["1000000000001", 1_000_000_000_001n]] as const) assert.equal(parseSnapshot(file(text)).otherLp.statedByHand, value, text);
  for (const text of ["007", "00", " 7", "7 ", "+7", "-7", "7e3", "0x7", "", "7.0", "1_000"]) assert.throws(() => parseSnapshot(file(text)), (e: unknown) => refused("SNAPSHOT_FILE")(e) && /canonical decimal/.test(String(e)), JSON.stringify(text));
  assert.equal(CANONICAL_DECIMAL.test("10"), true);
});

test("R10-07: POOL_UNEXPLAINED says what the figure is and names the unvaluable positions, whose LP is credited 0", () => {
  const lp = { positions: [{ tokenId: 9n, owner: getAddress("0x00000000000000000000000000000000000000a1"), kairo: 0n, credited: true }, { tokenId: 3n, owner: getAddress("0x00000000000000000000000000000000000000a2"), kairo: 0n, credited: true }], excludedOwnerPositions: [], statedByHand: null };
  const at = { poolBalance: 2n * POOL_DUST_RAW, protocolFees: 0n };
  assert.throws(() => checkPoolAccount(lp, at, [9n, 3n]), (e: unknown) => refused("SNAPSHOT_LP_CHAIN")(e) && /KAIRO sent straight to the pool plus any position the snapshot couldn't value/.test(String(e)) && /unvaluable positions 3, 9, listed at 0 and credited 0/.test(String(e)) && /ruling comes before any figure is stated by hand/.test(String(e)));
  // Without unvaluable positions, the figure is still described, and no position is named.
  assert.throws(() => checkPoolAccount(lp, at), (e: unknown) => /KAIRO sent straight to the pool/.test(String(e)) && !/unvaluable positions/.test(String(e)));
});

test("dead-address ruling (owner, 2026-11-20): dEaD's direct positions in the pool count as excluded, so they aren't unexplained", () => {
  const lp = { positions: [], excludedOwnerPositions: [{ tokenId: 1n, owner: getAddress("0x0000000000000000000000000000000000000001"), kairo: 100n }], statedByHand: null };
  assert.throws(() => checkPoolAccount(lp, { poolBalance: 100n + 5_000_000_000_000_000_000n, protocolFees: 0n }), /POOL_UNEXPLAINED/);
  assert.deepEqual(checkPoolAccount({ ...lp, deadDirect: 5_000_000_000_000_000_000n }, { poolBalance: 100n + 5_000_000_000_000_000_000n, protocolFees: 0n }), { positionsTotal: 100n + 5_000_000_000_000_000_000n, unexplained: 0n, stated: false });
});
