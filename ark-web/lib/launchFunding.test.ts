import {test} from "node:test";
import assert from "node:assert/strict";
import {decodeFunctionData, encodeAbiParameters, encodeEventTopics, parseAbi, type Address, type Hex} from "viem";
import {ARC, ARGUS_TOKEN} from "./arc";
import {assetAmount, INITIAL_LAUNCH_ASSETS, launchValuations, savedAssetAddresses} from "./launchAssets";
import {FUNDING_ROUTES, fundingCall, fundingQuote, fundingReceived, pendingFunding, quoteUnitsForUsdc} from "./quoteFunding";
import {discoverAssets, initialDiscovery} from "./launchAssetDiscovery";
import {publicClient, routerAbi, SWAP_ROUTER} from "./swap";

const USER = "0x1111111111111111111111111111111111111111" as Address;
const POOL = "0x2222222222222222222222222222222222222222" as Address;
const OTHER = "0x3333333333333333333333333333333333333333" as Address;
const ARGUS = INITIAL_LAUNCH_ASSETS[1];
function reader({approved = true, liquidity = 10n ** 24n, token1 = ARGUS_TOKEN, pool = POOL, fail = ""} = {}) {
  return {
    getBlock: async () => ({timestamp: 1000n}),
    readContract: async ({functionName}: {functionName: string}) => {
      if (functionName === fail) throw new Error("RPC unavailable");
      switch (functionName) {
        case "quoteApproved": return approved;
        case "getPool": return pool;
        case "currentTaxes": return [100, 100];
        case "slot0": return [1n << 96n];
        case "liquidity": return liquidity;
        case "token0": return ARC.USDC;
        case "token1": return token1;
        default: throw new Error(functionName);
      }
    },
  } as unknown as ReturnType<typeof publicClient>;
}

test("initial catalogue contains only USDC and official ARGUS; arbitrary saved entries grant no funding route", () => {
  assert.deepEqual(INITIAL_LAUNCH_ASSETS.map(a => a.symbol), ["USDC", "ARGUS"]);
  assert.equal(ARGUS.address.toLowerCase(), "0xece5ca8bf9220718e5727754026757512212cb3c");
  assert.equal(FUNDING_ROUTES["0xe4894ec09505ab0fcf357005df4866f1d90ae489"], undefined);
  assert.deepEqual(savedAssetAddresses([OTHER, OTHER, "bad", {}, null]), [OTHER]);
  assert.equal(savedAssetAddresses({address: OTHER}).length, 0);
});
test("money parsing is exact across 6/18 decimal assets, with no exponent, negatives or silent rounding", () => {
  assert.equal(assetAmount(".5", 6), 500_000n);
  assert.throws(() => assetAmount("9".repeat(80), 18));
  assert.equal(assetAmount("75", 6), 75_000_000n);
  assert.equal(assetAmount("75", 18), 75n * 10n ** 18n);
  assert.equal(assetAmount("0.000000000000000001", 18), 1n);
  for (const s of ["0.0000001", "-1", "1e3", "NaN", "1.2.3"]) assert.throws(() => assetAmount(s, 6));
  assert.equal(launchValuations(INITIAL_LAUNCH_ASSETS[0]).startFdvUsdc6, 2500_000000n);
});
test("dollar target conversion handles both currency orderings and quote decimals without a 1e12 underpricing", () => {
  const sqrt = (1n << 96n) * 1_000_000n; // one whole 18dp quote per 6dp USDC
  assert.equal(quoteUnitsForUsdc(2500_000000n, sqrt, true), 2500n * 10n ** 18n);
  assert.equal(quoteUnitsForUsdc(1_000_000n, 1n << 96n, false), 1_000_000n);
  assert.throws(() => quoteUnitsForUsdc(1n, 0n, true));
});
test("funding calldata enforces the reviewed router, USDC input, user's recipient, nonzero floor and expiry", async () => {
  const q = await fundingQuote(reader(), ARGUS, USER, 75_000_000n);
  assert.ok(q.net < q.gross && q.netMinimum > 0n && q.netMinimum < q.net);
  const call = fundingCall(q);
  assert.equal(call.to, SWAP_ROUTER); assert.equal(call.value, 0n);
  const batch = decodeFunctionData({abi: parseAbi(["function multicall(uint256,bytes[]) payable returns (bytes[])"]), data: call.data});
  assert.equal(batch.args[0], 1180n); assert.equal(batch.args[1].length, 1);
  const decoded = decodeFunctionData({abi: routerAbi, data: batch.args[1][0]}).args[0];
  assert.equal(decoded.tokenIn.toLowerCase(), ARC.USDC.toLowerCase());
  assert.equal(decoded.tokenOut.toLowerCase(), ARGUS.address.toLowerCase());
  assert.equal(decoded.recipient.toLowerCase(), USER);
  assert.equal(decoded.amountIn, 75_000_000n); assert.equal(decoded.amountOutMinimum, q.grossMinimum);
});
test("unapproved, wrong-pair, empty, missing and unreadable routes never produce a funding quote", async () => {
  for (const options of [{approved: false}, {liquidity: 0n}, {token1: OTHER}, {pool: "0x0000000000000000000000000000000000000000" as Address}, {fail: "quoteApproved"}, {fail: "currentTaxes"}]) {
    await assert.rejects(fundingQuote(reader(options), ARGUS, USER, 1_000_000n));
  }
  await assert.rejects(fundingQuote(reader(), {...ARGUS, address: OTHER}, USER, 1_000_000n));
});
test("confirmed funding uses actual recipient transfers, excludes other tokens/accounts, and nets sends", () => {
  const abi = parseAbi(["event Transfer(address indexed from,address indexed to,uint256 value)"]);
  const log = (address: Address, from: Address, to: Address, amount: bigint) => ({address, topics: encodeEventTopics({abi, eventName: "Transfer", args: {from, to}}) as Hex[], data: encodeAbiParameters([{type:"uint256"}], [amount])});
  assert.equal(fundingReceived([log(ARGUS_TOKEN, POOL, USER, 99n), log(ARGUS_TOKEN, POOL, OTHER, 1n), log(OTHER, POOL, USER, 500n), log(ARGUS_TOKEN, USER, OTHER, 2n)], ARGUS_TOKEN, USER), 97n);
  assert.equal(fundingReceived([], ARGUS_TOKEN, USER), 0n);
});
test("pending funding survives reload as a transaction to reconcile, not an instruction to swap again", () => {
  const pending = {hash: `0x${"ab".repeat(32)}` as Hex, account: USER, asset: ARGUS, stage: "swap" as const};
  assert.deepEqual(pendingFunding(JSON.parse(JSON.stringify(pending))), pending);
  assert.equal(pendingFunding({...pending, hash: "bad"}), null);
  assert.equal(pendingFunding({...pending, hash: null})?.hash, null, "unknown broadcast must stay reconcilable");
  assert.equal(pendingFunding({...pending, stage: "complete"}), null);
  assert.equal(pendingFunding({...pending, asset: {...ARGUS, decimals: 255}}), null);
});

test("new approval events extend tiles, deduplicate, and a failed scan never advances its cursor", async () => {
  const state = initialDiscovery();
  const next = await discoverAssets(state, state.next + 15_000n, async () => [OTHER, OTHER]);
  assert.equal(next.complete, true);
  assert.equal(next.addresses.filter(a => a === OTHER).length, 1);
  assert.equal(state.addresses.length, 2);
  await assert.rejects(discoverAssets(state, state.next + 1n, async () => {throw new Error("RPC");}));
  assert.equal(state.next, initialDiscovery().next);
  const partial = await discoverAssets(state, state.next + 100_000n, async () => []);
  assert.equal(partial.complete, false);
  assert.equal(partial.next, state.next + 80_000n);
});
