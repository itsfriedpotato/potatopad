import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { concatHex, encodeAbiParameters, encodeEventTopics, encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { assertPlannedTokenIsLaunched, checkHoldingsMatchDevBuy, checkOwnLaunch, decodeMultiSendLegs, LAUNCH_SELECTOR, LAUNCH_WITH_PERMIT_SELECTOR, LAUNCHED_TOPIC, launchPoolId, OPENING_BUY_TOPIC, OwnLaunchRefused, PORTAL_EVENTS, SAFE_EXECUTION_FAILURE_TOPIC, SAFE_EXECUTION_SUCCESS_TOPIC, type LaunchLog, type LaunchRecord, type OwnLaunchCode, type OwnLaunchInput } from "./own-launch.js";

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
const multi = (...legs: Hex[]) => exec(STRANGER, encodeFunctionData({ abi: SAFE_ABI, functionName: "multiSend", args: [concatHex(legs)] }), 1);
const safeLog = (topic: Hex, logIndex: number): LaunchLog => ({ address: SAFE, topics: [topic, `0x${"11".repeat(32)}`], data: encodeAbiParameters([{ type: "uint256" }], [0n]), logIndex });
const RECORD: LaunchRecord = { hook: HOOK, escrow: STRANGER, locker: STRANGER, quote: USDC, poolId: POOL, positionId: 1n, tickStart: 0, tickBond: 0, tokenIsToken0: BigInt(TOKEN) < BigInt(USDC) };
const GOOD_LOGS = () => [launched(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)];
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
test("a failure logged next to a launch is refused too", () => refuses(input({ logs: [launched(), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9), safeLog(SAFE_EXECUTION_FAILURE_TOPIC, 10)] }), "SAFE_EXECUTION_FAILED"));
test("no Launched event is refused", () => refuses(input({ logs: [safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_LAUNCH_EVENT"));
test("the same event from another contract doesn't count", () => refuses(input({ logs: [launched({ address: STRANGER }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_LAUNCH_EVENT"));
test("two launches in one transaction are refused", () => refuses(input({ logs: [launched(), opening(), launched({ token: OTHER, logIndex: 6 }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "MORE_THAN_ONE_LAUNCH"));
test("the Safe's launch paired with another token is refused", () => refuses(input({ newToken: OTHER }), "TOKEN_MISMATCH"));
test("another launcher is refused", () => refuses(input({ logs: [launched({ launcher: STRANGER }), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "LAUNCHER_NOT_OWNER"));
test("a stranger naming the Safe as creator is refused: creator proves nothing", () => refuses(input({ logs: [launched({ launcher: STRANGER, creator: SAFE })] }), "LAUNCHER_NOT_OWNER"));
test("a launch naming the Safe with no Safe execution is refused", () => refuses(input({ logs: [launched()] }), "NOT_EXECUTED_BY_SAFE"));
test("a Safe execution before the launch doesn't bracket it", () => refuses(input({ logs: [safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 1), launched()] }), "NOT_EXECUTED_BY_SAFE"));
test("another contract's ExecutionSuccess doesn't count", () => refuses(input({ logs: [launched(), { ...safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9), address: STRANGER }] }), "NOT_EXECUTED_BY_SAFE"));
test("a non-USDC quote is refused", () => refuses(input({ logs: [launched({ quote: STRANGER }), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "QUOTE_NOT_USDC"));
test("a record with another quote is refused", () => refuses(input({ record: { quote: STRANGER } }), "RECORD_MISMATCH"));
test("a record with another hook is refused", () => refuses(input({ record: { hook: STRANGER } }), "RECORD_MISMATCH"));
test("a record with another pool id is refused", () => refuses(input({ record: { poolId: `0x${"22".repeat(32)}` } }), "RECORD_MISMATCH"));
test("a record with the wrong orientation is refused", () => refuses(input({ record: { tokenIsToken0: !RECORD.tokenIsToken0 } }), "RECORD_MISMATCH"));
test("an event pool id the key doesn't hash to is refused", () => refuses(input({ logs: [launched({ poolId: `0x${"22".repeat(32)}` }), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)], record: { poolId: `0x${"22".repeat(32)}` } }), "RECORD_MISMATCH"));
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
test("a MultiSend of approve and launch passes", () => assert.equal(checkOwnLaunch(input({ data: multi(leg(USDC, "0x095ea7b3"), leg(PORTAL, LAUNCH_CALL)) })).token, TOKEN));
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
test("an ordinary multiSend called as a plain call isn't a MultiSend", () => refuses(input({ data: exec(STRANGER, encodeFunctionData({ abi: SAFE_ABI, functionName: "multiSend", args: [leg(PORTAL, LAUNCH_CALL)] })) }), "NOT_EXECUTED_BY_SAFE"));

// Round 1 L-7.
test("terms other than runbook step 8's are refused", () => {
  for (const o of [{ buyTax: 200 }, { sellTax: 50 }, { alloc: [5_000, 0, 5_000, 0] as const }, { payoutMode: 1 }]) refuses(input({ logs: [launched(o), opening(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "TERMS_NOT_RUNBOOK");
});

// Round 1 M-1: the dev buy's output is in the receipt, so holdings can be held to it exactly.
test("no dev buy, or a second one, is refused", () => {
  refuses(input({ logs: [launched(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_DEV_BUY");
  refuses(input({ logs: [launched(), opening(), opening({ logIndex: 8 }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_DEV_BUY");
});
test("a dev buy to anyone but the Safe is refused", () => refuses(input({ logs: [launched(), opening({ recipient: TEAM }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "DEV_BUY_NOT_TO_SAFE"));
test("a dev buy for another token doesn't count", () => refuses(input({ logs: [launched(), opening({ token: OTHER }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_DEV_BUY"));
test("the evidence carries the dev buy", () => assert.deepEqual(checkOwnLaunch(input()).openingBuy, { recipient: SAFE, quoteIn: 47n, tokensOut: 1000n }));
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
