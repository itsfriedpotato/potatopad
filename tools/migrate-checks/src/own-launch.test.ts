import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { concatHex, encodeAbiParameters, encodeEventTopics, encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { assertPlannedTokenIsLaunched, CANONICAL_MULTI_SENDS, checkDevBuySpend, checkHoldingsMatchDevBuy, checkOwnLaunch, checkSale, checkUnsoldHeld, decodeMultiSendLegs, LAUNCH_SELECTOR, LAUNCH_WITH_PERMIT_SELECTOR, LAUNCHED_TOPIC, launchPoolId, OPENING_BUY_TOPIC, OwnLaunchRefused, PORTAL_EVENTS, SAFE_EXECUTION_FAILURE_TOPIC, SAFE_EXECUTION_SUCCESS_TOPIC, SAFE_MULTISIG_TOPIC, SEED_BURNED_TOPIC, V3_SWAP_TOPIC, type LaunchLog, type LaunchRecord, type OwnLaunchCode, type OwnLaunchInput } from "./own-launch.js";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../../../contracts-migrate/test/fixtures/portal9");
const SAFE = getAddress("0x00000000000000000000000000000000000005a1");
const PORTAL = getAddress("0x00000000000000000000000000000000000000f9");
const USDC = getAddress("0x3600000000000000000000000000000000000000");
const TOKEN = getAddress("0x7000000000000000000000000000000000000001");
const OTHER = getAddress("0x7000000000000000000000000000000000000002");
const HOOK = getAddress("0x00000000000000000000000000000000000028ec");
const TEAM = getAddress("0x0000000000000000000000000000000000007ea0");
const STRANGER = getAddress("0x000000000000000000000000000000000000dead");
const POOL = launchPoolId(TOKEN, USDC, HOOK);

function launched(o: { token?: Address; creator?: Address; quote?: Address; launcher?: Address; hook?: Address; poolId?: Hex; address?: Address; logIndex?: number; buyTax?: number; sellTax?: number; alloc?: readonly [number, number, number, number]; payoutMode?: number } = {}): LaunchLog {
  const topics = encodeEventTopics({ abi: PORTAL_EVENTS, eventName: "Launched", args: { token: o.token ?? TOKEN, creator: o.creator ?? TEAM, quote: o.quote ?? USDC } }) as Hex[];
  const data = encodeAbiParameters(
    [
      { type: "bytes32" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint8" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint16" }, { type: "uint16" }, { type: "uint16[4]" }, { type: "uint16" }, { type: "int24" }, { type: "int24" }, { type: "uint256" }, { type: "uint256" }, { type: "address" },
    ],
    [o.poolId ?? POOL, o.hook ?? HOOK, STRANGER, STRANGER, 1n, o.payoutMode ?? 0, `0x${"0".repeat(64)}`, `0x${"0".repeat(64)}`, o.buyTax ?? 100, o.sellTax ?? 100, o.alloc ?? [10_000, 0, 0, 0], 3_000, 0, 0, 10n ** 18n, 0n, o.launcher ?? SAFE],
  );
  return { address: o.address ?? PORTAL, topics, data, logIndex: o.logIndex ?? 5 };
}
const opening = (o: { recipient?: Address; tokensOut?: bigint; logIndex?: number; token?: Address } = {}): LaunchLog => ({
  address: PORTAL,
  topics: encodeEventTopics({ abi: PORTAL_EVENTS, eventName: "OpeningBuy", args: { token: o.token ?? TOKEN, recipient: o.recipient ?? SAFE } }) as Hex[],
  data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [47n, o.tokensOut ?? 1000n]),
  logIndex: o.logIndex ?? 7,
});
const SAFE_ABI = parseAbi(["function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)", "function multiSend(bytes)"]);
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const exec = (to: Address, data: Hex, operation = 0) => encodeFunctionData({ abi: SAFE_ABI, functionName: "execTransaction", args: [to, 0n, data, operation, 0n, 0n, 0n, ZERO, ZERO, "0x"] });
const LAUNCH_CALL = `${LAUNCH_SELECTOR}00` as Hex;
const leg = (to: Address, data: Hex, op = "0x00" as Hex) => concatHex([op, to, `0x${"0".repeat(64)}`, `0x${((data.length - 2) / 2).toString(16).padStart(64, "0")}`, data]);
const MULTI_SEND_TARGET = getAddress("0x40A2aCCbd92BCA938b02010E17A5b8929b49130D");
const multiData = (...legs: Hex[]) => encodeFunctionData({ abi: SAFE_ABI, functionName: "multiSend", args: [concatHex(legs)] });
const multi = (...legs: Hex[]) => exec(MULTI_SEND_TARGET, multiData(...legs), 1);
const APPROVE_PORTAL = encodeFunctionData({ abi: parseAbi(["function approve(address,uint256)"]), functionName: "approve", args: [PORTAL, 5n] });
const seedLog = (logIndex = 4): LaunchLog => ({ address: PORTAL, topics: [SEED_BURNED_TOPIC, encodeEventTopics({ abi: PORTAL_EVENTS, eventName: "SeedBurned", args: { token: TOKEN } })[1] as Hex], data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [3n, 1n]), logIndex });
const multisigLog = (to: Address, data: Hex, operation: number, logIndex: number, address: Address = SAFE): LaunchLog => ({
  address,
  topics: [SAFE_MULTISIG_TOPIC],
  data: encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }, { type: "bytes" }, { type: "uint8" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "bytes" }, { type: "bytes" }],
    [to, 0n, data, operation, 0n, 0n, 0n, ZERO, ZERO, "0x", "0x"],
  ),
  logIndex,
});
const safeLog = (topic: Hex, logIndex: number): LaunchLog => ({ address: SAFE, topics: [topic, `0x${"11".repeat(32)}`], data: encodeAbiParameters([{ type: "uint256" }], [0n]), logIndex });
const RECORD: LaunchRecord = { hook: HOOK, escrow: STRANGER, locker: STRANGER, quote: USDC, poolId: POOL, positionId: 1n, tickStart: 0, tickBond: 0, tokenIsToken0: BigInt(TOKEN) < BigInt(USDC) };
const GOOD_LOGS = () => [seedLog(), launched(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)];
const input = (o: { logs?: LaunchLog[]; status?: "success" | "reverted"; record?: Partial<LaunchRecord>; newToken?: Address; owner?: Address; phase?: number; to?: Address | null; data?: Hex } = {}): OwnLaunchInput => ({
  tx: { hash: `0x${"ab".repeat(32)}`, status: o.status ?? "success", blockNumber: 100n, timestamp: 1_000n, from: TEAM, to: o.to === undefined ? SAFE : o.to, input: o.data ?? exec(PORTAL, LAUNCH_CALL), logs: o.logs ?? GOOD_LOGS() },
  owner: o.owner ?? SAFE,
  portal: PORTAL,
  quoteToken: USDC,
  newToken: o.newToken ?? TOKEN,
  record: { ...RECORD, ...o.record },
  phaseAtLaunchBlock: o.phase ?? 2,
});
const refuses = (i: OwnLaunchInput, code: OwnLaunchCode) => assert.throws(() => checkOwnLaunch(i), (e: unknown) => e instanceof OwnLaunchRefused && e.code === code && e.message.includes(`Z2 ${code}`), code);

test("the event signature is the one in the pinned Portal 9 bytecode", () => {
  const code = readFileSync(join(FIXTURE, "ArgusV6LaunchMath.hex"), "utf8");
  assert.ok(code.includes(LAUNCHED_TOPIC.slice(2)), "Launched topic not in ArgusV6LaunchMath");
  const portal = readFileSync(join(FIXTURE, "ArgusV6Portal.hex"), "utf8");
  assert.ok(portal.includes(OPENING_BUY_TOPIC.slice(2)), "OpeningBuy topic not in ArgusV6Portal");
  assert.ok(portal.includes(SEED_BURNED_TOPIC.slice(2)), "SeedBurned topic not in ArgusV6Portal");
  assert.ok(portal.includes(LAUNCH_SELECTOR.slice(2)), "launch selector not in ArgusV6Portal");
  assert.ok(portal.includes(LAUNCH_WITH_PERMIT_SELECTOR.slice(2)), "launchWithPermit selector not in ArgusV6Portal");
});

test("the Safe's own launch passes and gives the evidence", () => {
  const e = checkOwnLaunch(input());
  assert.equal(e.token, TOKEN);
  assert.equal(e.quote, USDC);
  assert.equal(e.safe, SAFE);
  assert.equal(e.portal, PORTAL);
  assert.equal(e.poolId, POOL);
  assert.equal(e.creator, TEAM);
  assert.equal(e.launcher, SAFE);
});

test("a reverted transaction is refused", () => refuses(input({ status: "reverted" }), "TX_FAILED"));
test("a Safe failure inside a successful transaction is refused", () => refuses(input({ logs: [safeLog(SAFE_EXECUTION_FAILURE_TOPIC, 1)] }), "SAFE_EXECUTION_FAILED"));
test("a failure right after the launch is the launch's own, and is refused", () => refuses(input({ logs: [launched(), seedLog(), opening(), safeLog(SAFE_EXECUTION_FAILURE_TOPIC, 9), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 10)] }), "SAFE_EXECUTION_FAILED"));
test("a failure in another Safe execution beside the launch, which a stranger can bundle, is noise", () => {
  assert.equal(checkOwnLaunch(input({ logs: [launched(), seedLog(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9), safeLog(SAFE_EXECUTION_FAILURE_TOPIC, 10)] })).token, TOKEN);
  assert.equal(checkOwnLaunch(input({ logs: [safeLog(SAFE_EXECUTION_FAILURE_TOPIC, 0), launched(), seedLog(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] })).token, TOKEN);
});
test("no Launched event is refused", () => refuses(input({ logs: [safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_LAUNCH_EVENT"));
test("the same event from another contract doesn't count", () => refuses(input({ logs: [launched({ address: STRANGER }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_LAUNCH_EVENT"));
test("two launches in one transaction are refused", () => refuses(input({ logs: [launched(), opening(), launched({ token: OTHER, logIndex: 6 }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "MORE_THAN_ONE_LAUNCH"));
test("a stranger's launch beside the Safe's is noise, and his alone is a token mismatch or his launcher", () => {
  const stranger = launched({ token: OTHER, launcher: STRANGER, creator: STRANGER, logIndex: 3 });
  assert.equal(checkOwnLaunch(input({ logs: [stranger, seedLog(), launched(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] })).token, TOKEN);
  refuses(input({ logs: [stranger], newToken: TOKEN }), "TOKEN_MISMATCH");
});
test("a shape the check can't read passes only with this transaction's hash stated, and still needs the launcher and the Safe's success", () => {
  const wrapped = { to: STRANGER, data: "0xdeadbeef" as Hex };
  refuses(input(wrapped), "NOT_EXECUTED_BY_SAFE");
  const hash = input().tx.hash;
  const e = checkOwnLaunch({ ...input(wrapped), ackShape: hash });
  assert.equal(e.shapeStated, true);
  assert.equal(checkOwnLaunch(input()).shapeStated, false);
  assert.throws(() => checkOwnLaunch({ ...input(wrapped), ackShape: `0x${"11".repeat(32)}` }), /NOT_EXECUTED_BY_SAFE/);
  assert.throws(() => checkOwnLaunch({ ...input({ ...wrapped, logs: [seedLog(), launched(), opening()] }), ackShape: hash }), /NOT_EXECUTED_BY_SAFE/);
  assert.throws(() => checkOwnLaunch({ ...input({ ...wrapped, logs: [seedLog(), launched({ launcher: STRANGER }), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), ackShape: hash }), /LAUNCHER_NOT_OWNER/);
});
test("the Safe's launch paired with another token is refused", () => refuses(input({ newToken: OTHER }), "TOKEN_MISMATCH"));
test("another launcher is refused", () => refuses(input({ logs: [launched({ launcher: STRANGER }), seedLog(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "LAUNCHER_NOT_OWNER"));
test("a stranger naming the Safe as creator is refused: creator proves nothing", () => refuses(input({ logs: [launched({ launcher: STRANGER, creator: SAFE })] }), "LAUNCHER_NOT_OWNER"));
test("a launch naming the Safe with no Safe execution is refused", () => refuses(input({ logs: [launched()] }), "NOT_EXECUTED_BY_SAFE"));
test("a Safe execution before the launch doesn't bracket it", () => refuses(input({ logs: [safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 1), launched()] }), "NOT_EXECUTED_BY_SAFE"));
test("another contract's ExecutionSuccess doesn't count", () => refuses(input({ logs: [launched(), { ...safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9), address: STRANGER }] }), "NOT_EXECUTED_BY_SAFE"));
test("a non-USDC quote is refused", () => refuses(input({ logs: [launched({ quote: STRANGER }), seedLog(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "QUOTE_NOT_USDC"));
test("a record with another quote is refused", () => refuses(input({ record: { quote: STRANGER } }), "RECORD_MISMATCH"));
test("a record with another hook is refused", () => refuses(input({ record: { hook: STRANGER } }), "RECORD_MISMATCH"));
test("a record with another pool id is refused", () => refuses(input({ record: { poolId: `0x${"22".repeat(32)}` } }), "RECORD_MISMATCH"));
test("a record with the wrong orientation is refused", () => refuses(input({ record: { tokenIsToken0: !RECORD.tokenIsToken0 } }), "RECORD_MISMATCH"));
test("an event pool id the key doesn't hash to is refused", () => refuses(input({ logs: [launched({ poolId: `0x${"22".repeat(32)}` }), seedLog(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)], record: { poolId: `0x${"22".repeat(32)}` } }), "RECORD_MISMATCH"));
test("a launch before the withdrawal is refused, and in the withdrawal's own block passes", () => {
  refuses(input({ phase: 1 }), "LAUNCH_BEFORE_WITHDRAWAL");
  assert.equal(checkOwnLaunch(input({ phase: 2 })).token, TOKEN);
});

// Round 1 M-3: a relayed launchWithPermit bundled with any pending Safe transaction logged an ExecutionSuccess after the launch.
test("a relayed launchWithPermit with an ExecutionSuccess after it is refused: tx.to isn't the Safe", () => refuses(input({ to: STRANGER }), "NOT_EXECUTED_BY_SAFE"));
test("a contract creation is refused", () => refuses(input({ to: null }), "NOT_EXECUTED_BY_SAFE"));
test("a call to the Safe that isn't execTransaction is refused, as a module's would be", () => refuses(input({ data: "0x12345678" }), "NOT_EXECUTED_BY_SAFE"));
test("the Safe calling launchWithPermit is refused", () => refuses(input({ data: exec(PORTAL, `${LAUNCH_WITH_PERMIT_SELECTOR}00`) }), "NOT_EXECUTED_BY_SAFE"));
test("the Safe's execTransaction of something else is refused", () => refuses(input({ data: exec(USDC, LAUNCH_CALL) }), "NOT_EXECUTED_BY_SAFE"));
test("a delegatecall to the Portal is refused", () => refuses(input({ data: exec(PORTAL, LAUNCH_CALL, 1) }), "NOT_EXECUTED_BY_SAFE"));
test("a canonical MultiSend of the approve and the launch passes", () => {
  assert.equal(checkOwnLaunch(input({ data: multi(leg(USDC, APPROVE_PORTAL), leg(PORTAL, LAUNCH_CALL)) })).token, TOKEN);
  assert.equal(CANONICAL_MULTI_SENDS.size, 8);
});
test("a MultiSend with any other leg is refused: the sale's money is what the launch must spend", () => {
  const transfer = encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256)"]), functionName: "transfer", args: [STRANGER, 5n] });
  refuses(input({ data: multi(leg(USDC, APPROVE_PORTAL), leg(PORTAL, LAUNCH_CALL), leg(USDC, transfer)) }), "NOT_EXECUTED_BY_SAFE");
  refuses(input({ data: multi(leg(USDC, encodeFunctionData({ abi: parseAbi(["function approve(address,uint256)"]), functionName: "approve", args: [STRANGER, 5n] })), leg(PORTAL, LAUNCH_CALL)) }), "NOT_EXECUTED_BY_SAFE");
  refuses(input({ data: multi(leg(TOKEN, APPROVE_PORTAL), leg(PORTAL, LAUNCH_CALL)) }), "NOT_EXECUTED_BY_SAFE");
});
test("a delegatecall to a contract that only looks like MultiSend is refused", () => refuses(input({ data: exec(STRANGER, multiData(leg(PORTAL, LAUNCH_CALL)), 1) }), "NOT_EXECUTED_BY_SAFE"));
test("SafeL2's own log proves a launch sent through a wrapper or a nested owner", () => {
  const logs = [multisigLog(PORTAL, LAUNCH_CALL, 0, 2), seedLog(), launched(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)];
  assert.equal(checkOwnLaunch(input({ to: STRANGER, data: "0xdeadbeef", logs })).token, TOKEN);
});
test("a stranger's bundle fails it: the Safe's log before the launch isn't the launch, or there's none before it", () => {
  const tail = [seedLog(), launched(), opening()];
  refuses(input({ to: STRANGER, data: "0xdeadbeef", logs: [multisigLog(USDC, APPROVE_PORTAL, 0, 2), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 3), ...tail, multisigLog(USDC, APPROVE_PORTAL, 0, 8), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NOT_EXECUTED_BY_SAFE");
  refuses(input({ to: STRANGER, data: "0xdeadbeef", logs: [...tail, multisigLog(PORTAL, LAUNCH_CALL, 0, 8), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NOT_EXECUTED_BY_SAFE");
});
test("another contract's SafeMultiSigTransaction isn't the Safe's word", () => refuses(input({ to: STRANGER, data: "0xdeadbeef", logs: [multisigLog(PORTAL, LAUNCH_CALL, 0, 2, STRANGER), seedLog(), launched(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NOT_EXECUTED_BY_SAFE"));
test("a MultiSend leg carrying value is refused: on Arc the native coin is USDC", () => {
  const withValue = concatHex(["0x00", USDC, `0x${"0".repeat(63)}1`, `0x${((APPROVE_PORTAL.length - 2) / 2).toString(16).padStart(64, "0")}`, APPROVE_PORTAL]);
  refuses(input({ data: multi(withValue, leg(PORTAL, LAUNCH_CALL)) }), "NOT_EXECUTED_BY_SAFE");
});
test("a MultiSend with a permit leg is refused", () => refuses(input({ data: multi(leg(PORTAL, `${LAUNCH_WITH_PERMIT_SELECTOR}00`)) }), "NOT_EXECUTED_BY_SAFE"));
test("a MultiSend with no Portal leg, two Portal legs or a delegatecall leg is refused", () => {
  refuses(input({ data: multi(leg(USDC, LAUNCH_CALL)) }), "NOT_EXECUTED_BY_SAFE");
  refuses(input({ data: multi(leg(PORTAL, LAUNCH_CALL), leg(PORTAL, LAUNCH_CALL)) }), "NOT_EXECUTED_BY_SAFE");
  refuses(input({ data: multi(leg(PORTAL, LAUNCH_CALL, "0x01")) }), "NOT_EXECUTED_BY_SAFE");
});
test("a truncated MultiSend doesn't parse", () => {
  assert.equal(decodeMultiSendLegs("0x00"), null);
  assert.equal(decodeMultiSendLegs(concatHex(["0x00", USDC, `0x${"0".repeat(64)}`, `0x${"f".repeat(64)}`])), null);
});
test("an ordinary multiSend called as a plain call isn't a MultiSend", () => refuses(input({ data: exec(MULTI_SEND_TARGET, multiData(leg(PORTAL, LAUNCH_CALL))) }), "NOT_EXECUTED_BY_SAFE"));

// Round 1 L-7.
test("terms other than runbook step 8's are refused", () => {
  for (const o of [{ buyTax: 200 }, { sellTax: 50 }, { alloc: [5_000, 0, 5_000, 0] as const }, { payoutMode: 1 }]) refuses(input({ logs: [launched(o), seedLog(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "TERMS_NOT_RUNBOOK");
});

// Round 1 M-1: the dev buy's output is in the receipt, so holdings can be held to it exactly.
test("no dev buy, or a second one, is refused", () => {
  refuses(input({ logs: [launched(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_DEV_BUY");
  refuses(input({ logs: [launched(), opening(), opening({ logIndex: 8 }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_DEV_BUY");
});
test("a dev buy to anyone but the Safe is refused", () => refuses(input({ logs: [launched(), opening({ recipient: TEAM }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "DEV_BUY_NOT_TO_SAFE"));
test("a dev buy for another token doesn't count", () => refuses(input({ logs: [launched(), opening({ token: OTHER }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_DEV_BUY"));
test("the evidence carries the dev buy, and what the launch spent", () => {
  const e = checkOwnLaunch(input());
  assert.deepEqual(e.openingBuy, { recipient: SAFE, quoteIn: 47n, tokensOut: 1000n });
  assert.equal(e.spent, 50n);
});
test("terms other than the runbook's pass only when stated exactly", () => {
  const logs = [seedLog(), launched({ sellTax: 200 }), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)];
  assert.equal(checkOwnLaunch({ ...input({ logs }), ackTerms: "100,200,0,0" }).token, TOKEN);
  assert.throws(() => checkOwnLaunch({ ...input({ logs }), ackTerms: "100,100,0,0" }), /TERMS_NOT_RUNBOOK/);
  assert.throws(() => checkOwnLaunch({ ...input(), ackTerms: "100,200,0,0" }), /TERMS_NOT_RUNBOOK/);
});

const swapLog = (o: { address?: Address; recipient?: Address; amount0?: bigint; amount1?: bigint; logIndex?: number } = {}): LaunchLog => ({
  address: o.address ?? POOL_ADDR,
  topics: [V3_SWAP_TOPIC, `0x${TEAM.slice(2).padStart(64, "0")}` as Hex, `0x${(o.recipient ?? SAFE).slice(2).padStart(64, "0")}` as Hex],
  data: encodeAbiParameters([{ type: "int256" }, { type: "int256" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }], [o.amount0 ?? -40_000n, o.amount1 ?? 1_000n, 1n, 1n, 0]),
  logIndex: o.logIndex ?? 1,
});
const POOL_ADDR = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const word = (a: Address) => `0x${a.slice(2).padStart(64, "0")}` as Hex;
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" as Hex;
/** The pool collecting the old token inside its callback. */
const paidLog = (o: { from?: Address; to?: Address; value?: bigint; logIndex?: number; token?: Address } = {}): LaunchLog => ({ address: o.token ?? STRANGER, topics: [TRANSFER, word(o.from ?? SAFE), word(o.to ?? POOL_ADDR)], data: encodeAbiParameters([{ type: "uint256" }], [o.value ?? 1_000n]), logIndex: o.logIndex ?? 0 });
const sale = (o: { logs?: LaunchLog[]; status?: "success" | "reverted"; blockNumber?: bigint; transactionIndex?: number; phase?: number; withdrawn?: bigint; deposited?: bigint } = {}) => ({
  hash: `0x${"cd".repeat(32)}` as Hex,
  status: o.status ?? ("success" as const),
  blockNumber: o.blockNumber ?? 90n,
  transactionIndex: o.transactionIndex ?? 0,
  logs: o.logs ?? [paidLog(), swapLog()],
  owner: SAFE,
  sourcePool: POOL_ADDR,
  oldToken: STRANGER,
  quoteToken: USDC,
  poolToken0: USDC,
  withdrawnAmount: o.withdrawn ?? 1_000n,
  totalDeposited: o.deposited ?? 999n,
  phaseAtSaleBlock: o.phase ?? 2,
  launch: { blockNumber: 100n, transactionIndex: 3 },
});
test("only a swap the Safe paid for is the sale, so a stranger's copy of it changes nothing", () => {
  const stranger = (i: number) => [paidLog({ from: STRANGER, logIndex: i }), swapLog({ logIndex: i + 1, amount0: -9n })];
  assert.equal(checkSale(sale({ logs: [paidLog({ logIndex: 0 }), swapLog({ logIndex: 1 }), ...stranger(2)] })), 40_000n, "after");
  assert.equal(checkSale(sale({ logs: [...stranger(0), paidLog({ logIndex: 2 }), swapLog({ logIndex: 3 })] })), 40_000n, "before");
  for (const logs of [[swapLog()], stranger(0), [paidLog({ value: 999n }), swapLog()], [paidLog({ to: STRANGER }), swapLog()], [paidLog({ token: USDC }), swapLog()], [paidLog({ logIndex: 5 }), swapLog({ logIndex: 1 })]]) assert.throws(() => checkSale(sale({ logs })), /Z2 SALE_TX/);
  // A payment doesn't carry over to the swap after the one it belongs to.
  assert.throws(() => checkSale(sale({ logs: [paidLog({ logIndex: 0 }), swapLog({ logIndex: 1, recipient: STRANGER }), swapLog({ logIndex: 2 })] })), /Z2 SALE_TX/);
});
test("a stated difference: the swap must be that much under what was withdrawn, and the Safe must have held it", () => {
  const under = { ...sale({ logs: [paidLog({ value: 999n }), swapLog({ amount1: 999n })] }), ackBelowWithdrawn: 1n };
  assert.equal(checkSale(under), 40_000n);
  assert.throws(() => checkSale({ ...under, ackBelowWithdrawn: 2n }), /Z2 SALE_BELOW_DEPOSITS/, "M1.7 Q2: that would leave a deposit unsold");
  assert.throws(() => checkSale({ ...under, totalDeposited: 997n, ackBelowWithdrawn: 2n }), /Z2 SALE_TX/, "a statement that isn't the swap's exact shortfall");
  assert.throws(() => checkSale({ ...under, ackBelowWithdrawn: 1_000n }), /Z2 SALE_TX/);
  assert.doesNotThrow(() => checkUnsoldHeld(undefined, 0n, "0x00"));
  assert.doesNotThrow(() => checkUnsoldHeld(1n, 1n, "0x00"));
  assert.throws(() => checkUnsoldHeld(2n, 1n, "0x00"), /Z2 SALE_TX/);
});
test("the sale is read from the pool's own log", () => assert.equal(checkSale(sale()), 40_000n));
test("M1.7 Q2: a sale below what depositors recorded is refused, and no statement gets past it", () => {
  // Withdrew 1,000, depositors recorded 999: a stranger's 1 may stay unsold, if stated, and no more.
  const under = (sold: bigint, ack: bigint) => ({ ...sale({ logs: [paidLog({ value: sold }), swapLog({ amount1: sold })] }), ackBelowWithdrawn: ack });
  assert.equal(checkSale(under(999n, 1n)), 40_000n, "the stranger's unit, stated");
  assert.throws(() => checkSale(under(998n, 2n)), /Z2 SALE_BELOW_DEPOSITS/, "one unit of the deposits unsold, stated exactly");
  assert.throws(() => checkSale(under(500n, 500n)), /Z2 SALE_BELOW_DEPOSITS/, "R6-L-1's half the deposits unsold, stated exactly");
  assert.throws(() => checkSale(sale({ deposited: 1_001n })), /Z2 SALE_BELOW_DEPOSITS/, "deposits above what was withdrawn can't be covered by any sale");
});
test("a stranger's swap bundled beside the sale is noise", () => assert.equal(checkSale(sale({ logs: [swapLog({ recipient: STRANGER, amount1: 1n, amount0: -1n, logIndex: 0 }), paidLog({ logIndex: 2 }), swapLog({ logIndex: 3 })] })), 40_000n));
test("the sale's refusals", () => {
  for (const bad of [sale({ status: "reverted" }), sale({ logs: [] }), sale({ logs: [paidLog({ logIndex: 0 }), swapLog({ logIndex: 1 }), paidLog({ logIndex: 2 }), swapLog({ logIndex: 3 })] }), sale({ logs: [paidLog(), swapLog({ address: STRANGER })] }), sale({ logs: [paidLog(), swapLog({ recipient: STRANGER })] }), sale({ withdrawn: 999n }), sale({ logs: [paidLog(), swapLog({ amount0: 5n })] }), sale({ phase: 1 }), sale({ blockNumber: 101n }), sale({ blockNumber: 100n, transactionIndex: 3 })]) assert.throws(() => checkSale(bad), /Z2 SALE_TX/);
});
test("the launch must spend what the sale left after the plan's fee (250 bps here), within a dollar, or the shortfall is stated", () => {
  assert.equal(checkDevBuySpend(40_000_000_000n, 39_000_000_000n, undefined, 250n), 0n);
  assert.equal(checkDevBuySpend(40_000_000_000n, 38_999_000_000n, undefined, 250n), 1_000_000n);
  assert.throws(() => checkDevBuySpend(40_000_000_000n, 38_998_999_999n, undefined, 250n), /DEV_BUY_SHORT/);
  assert.throws(() => checkDevBuySpend(40_000_000_000n, 19_500_000_000n, undefined, 250n), /DEV_BUY_SHORT/);
  assert.equal(checkDevBuySpend(40_000_000_000n, 19_500_000_000n, 19_500_000_000n, 250n), 19_500_000_000n);
  assert.throws(() => checkDevBuySpend(40_000_000_000n, 19_500_000_000n, 1n, 250n), /DEV_BUY_SHORT/);
  assert.equal(checkDevBuySpend(40_000_000_000n, 50_000_000_000n, undefined, 250n), 0n);
});

test("HH2: the launch must spend what the sale left after the plan's fee: all of it at 0, 95% at the 500 bps cap, within $1", () => {
  // 0: the whole 40,000 USDC goes in; a launch that spent 2.5% less (as if a fee had been taken) is short by 1,000 USDC.
  assert.equal(checkDevBuySpend(40_000_000_000n, 40_000_000_000n, undefined, 0n), 0n);
  assert.equal(checkDevBuySpend(40_000_000_000n, 39_999_000_000n, undefined, 0n), 1_000_000n, "$1 short is dust");
  assert.throws(() => checkDevBuySpend(40_000_000_000n, 39_998_999_999n, undefined, 0n), /DEV_BUY_SHORT: .*with no migration fee/);
  assert.throws(() => checkDevBuySpend(40_000_000_000n, 39_000_000_000n, undefined, 0n), /DEV_BUY_SHORT/);
  // 500 bps: 38,000 USDC goes in.
  assert.equal(checkDevBuySpend(40_000_000_000n, 38_000_000_000n, undefined, 500n), 0n);
  assert.throws(() => checkDevBuySpend(40_000_000_000n, 37_998_999_999n, undefined, 500n), /DEV_BUY_SHORT/);
  // Out of range is refused, never clamped.
  assert.throws(() => checkDevBuySpend(40_000_000_000n, 38_000_000_000n, undefined, 501n), /FEE_BPS_OUT_OF_RANGE/);
  assert.throws(() => checkDevBuySpend(40_000_000_000n, 38_000_000_000n, undefined, -1n), /FEE_BPS_OUT_OF_RANGE/);
});

test("holdings must equal the dev buy, or the exact difference is stated", () => {
  checkHoldingsMatchDevBuy(1000n, 1000n, {});
  assert.throws(() => checkHoldingsMatchDevBuy(800n, 1000n, {}), /HOLDINGS_DIFFER_FROM_DEV_BUY/);
  assert.throws(() => checkHoldingsMatchDevBuy(1001n, 1000n, {}), /HOLDINGS_DIFFER_FROM_DEV_BUY/);
  assert.throws(() => checkHoldingsMatchDevBuy(800n, 1000n, { below: 100n }), /HOLDINGS_DIFFER_FROM_DEV_BUY/);
  assert.throws(() => checkHoldingsMatchDevBuy(800n, 1000n, { above: 200n }), /HOLDINGS_DIFFER_FROM_DEV_BUY/);
  assert.throws(() => checkHoldingsMatchDevBuy(1000n, 1000n, { below: 1n }), /HOLDINGS_DIFFER_FROM_DEV_BUY/);
  checkHoldingsMatchDevBuy(800n, 1000n, { below: 200n });
  checkHoldingsMatchDevBuy(1001n, 1000n, { above: 1n });
});

test("the planned calldata must name the event's token, byte for byte", () => {
  const abi = parseAbi(["function depositNewToken(address newToken_, uint256 amount, uint256 rateWad_)"]);
  const e = checkOwnLaunch(input());
  assertPlannedTokenIsLaunched(encodeFunctionData({ abi, functionName: "depositNewToken", args: [TOKEN, 1n, 1n] }), e.tokenTopic);
  assert.throws(() => assertPlannedTokenIsLaunched(encodeFunctionData({ abi, functionName: "depositNewToken", args: [OTHER, 1n, 1n] }), e.tokenTopic), /PLANNED_TOKEN_MISMATCH/);
});

// ---- M1.10, R9-35: signed values and refusals no test pinned
import { keccak256 } from "viem";
test("R9-35: the launch pool key is the dynamic-fee flag 0x800000 and tick spacing 200, as R-5 rebuilds it", () => {
  // Written out by hand, not from the module's constants: currency0, currency1, fee, tickSpacing, hooks.
  const lo = BigInt(USDC) < BigInt(TOKEN) ? USDC : TOKEN;
  const hi = lo === USDC ? TOKEN : USDC;
  const w = (x: Address | number) => (typeof x === "number" ? x.toString(16) : x.slice(2).toLowerCase()).padStart(64, "0");
  const key = (fee: number, spacing: number) => keccak256(`0x${w(lo)}${w(hi)}${w(fee)}${w(spacing)}${w(HOOK)}` as Hex);
  assert.equal(launchPoolId(TOKEN, USDC, HOOK), key(0x800000, 200));
  assert.notEqual(launchPoolId(TOKEN, USDC, HOOK), key(0x800000, 60), "spacing 60");
  assert.notEqual(launchPoolId(TOKEN, USDC, HOOK), key(10_000, 200), "a static fee");
});

test("R9-35: an undecodable MultiSend call isn't counted as the launch, in the input or in the Safe's own log", () => {
  const MULTI_SEND_SELECTOR = multiData(leg(PORTAL, LAUNCH_CALL)).slice(0, 10) as Hex;
  // The multiSend selector over bytes that don't decode as multiSend(bytes).
  const garbage = `${MULTI_SEND_SELECTOR}${"ff".repeat(40)}` as Hex;
  refuses(input({ data: exec(MULTI_SEND_TARGET, garbage, 1) }), "NOT_EXECUTED_BY_SAFE");
  // multiSend(bytes) whose legs run past their own length.
  const launchLeg = leg(PORTAL, LAUNCH_CALL);
  const cut = encodeFunctionData({ abi: SAFE_ABI, functionName: "multiSend", args: [launchLeg.slice(0, launchLeg.length - 2) as Hex] });
  refuses(input({ data: exec(MULTI_SEND_TARGET, cut, 1) }), "NOT_EXECUTED_BY_SAFE");
  refuses(input({ to: STRANGER, logs: [multisigLog(MULTI_SEND_TARGET, garbage, 1, 1), ...GOOD_LOGS()] }), "NOT_EXECUTED_BY_SAFE");
});

test("R9-35: a sale that paid 0 of the quote token is refused", () => {
  assert.throws(() => checkSale(sale({ logs: [paidLog(), swapLog({ amount0: 0n })] })), /Z2 SALE_TX.*paid no quote token/);
});
