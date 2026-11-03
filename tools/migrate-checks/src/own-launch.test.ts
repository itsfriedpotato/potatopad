import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { assertPlannedTokenIsLaunched, checkOwnLaunch, LAUNCHED_TOPIC, launchPoolId, OPENING_BUY_TOPIC, OwnLaunchRefused, PORTAL_EVENTS, SAFE_EXECUTION_FAILURE_TOPIC, SAFE_EXECUTION_SUCCESS_TOPIC, type LaunchLog, type LaunchRecord, type OwnLaunchCode, type OwnLaunchInput } from "./own-launch.js";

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

function launched(o: { token?: Address; creator?: Address; quote?: Address; launcher?: Address; hook?: Address; poolId?: Hex; address?: Address; logIndex?: number } = {}): LaunchLog {
  const topics = encodeEventTopics({ abi: PORTAL_EVENTS, eventName: "Launched", args: { token: o.token ?? TOKEN, creator: o.creator ?? TEAM, quote: o.quote ?? USDC } }) as Hex[];
  const data = encodeAbiParameters(
    [
      { type: "bytes32" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint8" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint16" }, { type: "uint16" }, { type: "uint16[4]" }, { type: "uint16" }, { type: "int24" }, { type: "int24" }, { type: "uint256" }, { type: "uint256" }, { type: "address" },
    ],
    [o.poolId ?? POOL, o.hook ?? HOOK, STRANGER, STRANGER, 1n, 0, `0x${"0".repeat(64)}`, `0x${"0".repeat(64)}`, 100, 100, [10_000, 0, 0, 0], 3_000, 0, 0, 10n ** 18n, 0n, o.launcher ?? SAFE],
  );
  return { address: o.address ?? PORTAL, topics, data, logIndex: o.logIndex ?? 5 };
}
const safeLog = (topic: Hex, logIndex: number): LaunchLog => ({ address: SAFE, topics: [topic, `0x${"11".repeat(32)}`], data: encodeAbiParameters([{ type: "uint256" }], [0n]), logIndex });
const RECORD: LaunchRecord = { hook: HOOK, escrow: STRANGER, locker: STRANGER, quote: USDC, poolId: POOL, positionId: 1n, tickStart: 0, tickBond: 0, tokenIsToken0: BigInt(TOKEN) < BigInt(USDC) };
const input = (o: { logs?: LaunchLog[]; status?: "success" | "reverted"; record?: Partial<LaunchRecord>; newToken?: Address; owner?: Address; timestamp?: bigint; depositEnd?: bigint } = {}): OwnLaunchInput => ({
  tx: { hash: `0x${"ab".repeat(32)}`, status: o.status ?? "success", blockNumber: 100n, timestamp: o.timestamp ?? 1_000n, from: TEAM, to: SAFE, logs: o.logs ?? [launched(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] },
  owner: o.owner ?? SAFE,
  portal: PORTAL,
  quoteToken: USDC,
  newToken: o.newToken ?? TOKEN,
  record: { ...RECORD, ...o.record },
  depositEnd: o.depositEnd ?? 900n,
});
const refuses = (i: OwnLaunchInput, code: OwnLaunchCode) => assert.throws(() => checkOwnLaunch(i), (e: unknown) => e instanceof OwnLaunchRefused && e.code === code && e.message.includes(`Z2 ${code}`), code);

test("the event signature is the one in the pinned Portal 9 bytecode", () => {
  const code = readFileSync(join(FIXTURE, "ArgusV6LaunchMath.hex"), "utf8");
  assert.ok(code.includes(LAUNCHED_TOPIC.slice(2)), "Launched topic not in ArgusV6LaunchMath");
  const portal = readFileSync(join(FIXTURE, "ArgusV6Portal.hex"), "utf8");
  assert.ok(portal.includes(OPENING_BUY_TOPIC.slice(2)), "OpeningBuy topic not in ArgusV6Portal");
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
test("a failure logged next to a launch is refused too", () => refuses(input({ logs: [launched(), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9), safeLog(SAFE_EXECUTION_FAILURE_TOPIC, 10)] }), "SAFE_EXECUTION_FAILED"));
test("no Launched event is refused", () => refuses(input({ logs: [safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_LAUNCH_EVENT"));
test("the same event from another contract doesn't count", () => refuses(input({ logs: [launched({ address: STRANGER }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "NO_LAUNCH_EVENT"));
test("two launches in one transaction are refused", () => refuses(input({ logs: [launched(), launched({ token: OTHER, logIndex: 6 }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "MORE_THAN_ONE_LAUNCH"));
test("the Safe's launch paired with another token is refused", () => refuses(input({ newToken: OTHER }), "TOKEN_MISMATCH"));
test("another launcher is refused", () => refuses(input({ logs: [launched({ launcher: STRANGER }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "LAUNCHER_NOT_OWNER"));
test("a stranger naming the Safe as creator is refused: creator proves nothing", () => refuses(input({ logs: [launched({ launcher: STRANGER, creator: SAFE })] }), "LAUNCHER_NOT_OWNER"));
test("a launch naming the Safe with no Safe execution is refused", () => refuses(input({ logs: [launched()] }), "NOT_EXECUTED_BY_SAFE"));
test("a Safe execution before the launch doesn't bracket it", () => refuses(input({ logs: [safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 1), launched()] }), "NOT_EXECUTED_BY_SAFE"));
test("another contract's ExecutionSuccess doesn't count", () => refuses(input({ logs: [launched(), { ...safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9), address: STRANGER }] }), "NOT_EXECUTED_BY_SAFE"));
test("a non-USDC quote is refused", () => refuses(input({ logs: [launched({ quote: STRANGER }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)] }), "QUOTE_NOT_USDC"));
test("a record with another quote is refused", () => refuses(input({ record: { quote: STRANGER } }), "RECORD_MISMATCH"));
test("a record with another hook is refused", () => refuses(input({ record: { hook: STRANGER } }), "RECORD_MISMATCH"));
test("a record with another pool id is refused", () => refuses(input({ record: { poolId: `0x${"22".repeat(32)}` } }), "RECORD_MISMATCH"));
test("a record with the wrong orientation is refused", () => refuses(input({ record: { tokenIsToken0: !RECORD.tokenIsToken0 } }), "RECORD_MISMATCH"));
test("an event pool id the key doesn't hash to is refused", () => refuses(input({ logs: [launched({ poolId: `0x${"22".repeat(32)}` }), safeLog(SAFE_EXECUTION_SUCCESS_TOPIC, 9)], record: { poolId: `0x${"22".repeat(32)}` } }), "RECORD_MISMATCH"));
test("a launch before depositEnd is refused, and at depositEnd passes", () => {
  refuses(input({ timestamp: 899n }), "LAUNCH_BEFORE_WITHDRAWAL");
  assert.equal(checkOwnLaunch(input({ timestamp: 900n })).token, TOKEN);
});

test("the planned calldata must name the event's token, byte for byte", () => {
  const abi = parseAbi(["function depositNewToken(address newToken_, uint256 amount, uint256 rateWad_)"]);
  const e = checkOwnLaunch(input());
  assertPlannedTokenIsLaunched(encodeFunctionData({ abi, functionName: "depositNewToken", args: [TOKEN, 1n, 1n] }), e.tokenTopic);
  assert.throws(() => assertPlannedTokenIsLaunched(encodeFunctionData({ abi, functionName: "depositNewToken", args: [OTHER, 1n, 1n] }), e.tokenTopic), /PLANNED_TOKEN_MISMATCH/);
});
