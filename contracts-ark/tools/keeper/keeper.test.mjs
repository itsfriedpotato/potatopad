/**
 * THE KEEPER'S GUARDS, TESTED.
 *
 *   node --test tools/keeper/keeper.test.mjs        (from contracts-ark/)
 *
 * WHAT THIS SUITE MAY DO: import the keeper's modules and call their pure
 * functions, plus drive the RPC layer against a FAKE transport supplied here.
 * WHAT IT MAY NOT DO: reach the network or sign anything. Every fixture is
 * synthetic. `keeper.mjs` guards its own entry point so importing it makes no
 * call, and the first test below asserts exactly that, because `wallets.mjs`
 * elsewhere in this repository did NOT until a suite existed.
 *
 * 🔴 EVERY TEST HERE HAS BEEN SHOWN RED. `node tools/keeper/prove-guards.mjs`
 * applies one transient mutation per guard, runs this suite, and asserts the
 * named test fails and the named control stays green. A test that has never been
 * red is not a test - it is a comment that costs CPU. The mutation that kills
 * each test is named in that test's own comment, so a reader can check the claim
 * without running anything.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {afterEach, describe, it} from "node:test";
import {fileURLToPath} from "node:url";

import {SEL, TOPIC as TOPIC_, contractAddress, decodeString, encAddrArray, keccak256, selfTest, sig4} from "./lib/abi.mjs";
import {Rpc, RpcError, isExecutionAnswer, parseEndpoints} from "./lib/rpc.mjs";
import {LAUNCH_WIDTHS, discover, padKind, padLaunchWidth, padRevision, padShape, readConversion, readHookBond, readLaunch, readPadLaunches, readQuoteAsset, readSplitterTracker, readTokenParts} from "./lib/discover.mjs";
import {FIXED_QUOTE, KINDS, LINES, knownWidths, line, payoutOf, quoteOf, shape} from "./lib/lines.mjs";
import {
  GAS,
  batchPlan,
  collectDecision,
  maxIdleBand,
  minimumShareGuidance,
  payoutCostWei,
  perHolderGasV4,
  perHolderSizingGasV4,
  selectPayable,
  shimCorrection,
  usdc,
} from "./lib/economics.mjs";
import {readOwed, scanHolderCandidates, toNative18, updateSkipLedger} from "./lib/holders.mjs";
import {
  CONVERT_DEFAULTS,
  CONVERT_DUST_UNITS,
  CONVERT_WINDOW_S,
  NOTHING_DEPOSITED,
  NOTHING_TO_CLAIM,
  accrualPerHour,
  deriveMinOut,
  groupConvertRoutes,
  inspectCreatorRoute,
  orderConvertCandidates,
  planCollect,
  planConvert,
  planCreatorClaim,
  planDistribute,
  planRouteConversions,
  planSplitterDistribute,
  planSync,
  quoteSide,
  watchConversion,
} from "./lib/plan.mjs";
import {
  ARC_V3_FACTORY,
  PRICE_DEFAULTS,
  counterDepth18,
  pairPriceX18,
  poolIdOf,
  priceLaunchToken,
  priceQuoteInUsdc,
  quotePriceFor,
  spreadBps,
  valueX18,
} from "./lib/price.mjs";
import {
  DRAIN_MAX_CRANKS, DRAIN_SPACING_MS, SENDABLE, broadcast, carriedFromReceipt, receiptOutcome, recheckVerdict,
} from "./lib/broadcast.mjs";
import {armed, castSendArgs, walletFlags} from "./lib/send.mjs";

// ------------------------------------------------------------- test doubles --

/** A transport that answers from a script. No network, no timers that matter. */
function fakeRpc(script, opts = {}) {
  const r = new Rpc("http://localhost:0/fake", {minIntervalMs: 0, retries: opts.retries ?? 2});
  let i = 0;
  r.sent = [];
  r.send = async (method, params) => {
    r.calls++;
    r.sent.push({method, params});
    const step = typeof script === "function" ? script(method, params, i++) : script[i++];
    if (!step) throw new Error(`fake transport ran out of script at call ${i}`);
    if (step.error) {
      // A REAL `RpcError`, not a look-alike. `Rpc.call` distinguishes an answer
      // from a failure with `instanceof`, so a double that merely sets
      // `name = "RpcError"` exercises the rethrow path and not the one under
      // test - which is how the first version of this fake made a passing guard
      // look broken.
      const e = new RpcError(`${method}: ${step.error.code} ${step.error.message}`, step.error.code, step.error.data);
      if (!isExecutionAnswer(step.error)) {
        r.rateLimited++;
        e.exhausted = true;
      }
      throw e;
    }
    return step.result;
  };
  return r;
}

const w = (v) => BigInt(v).toString(16).padStart(64, "0");
/** `TOPIC` is imported lazily by the one test that needs it, to keep the module
 *  import list matching what the suite actually exercises. */
function require_topics() {
  return {TOPIC: TOPIC_};
}
const aWord = (a) => a.slice(2).toLowerCase().padStart(64, "0");
const ret = (...words) => "0x" + words.join("");

// ------------------------------------------- artifact-derived test doubles --

/**
 * 🔴 EVERY RPC FAKE IN THIS FILE IS BOUND TO A COMPILED ARTIFACT, AND THE REASON
 * IS A DEFECT THAT SURVIVED FOUR TESTS, ONE MUTANT AND ONE HUMAN REVIEW.
 *
 * `inspectCreatorRoute` probed `rewardMode()` on a reward tracker.
 * `ArgusV4RewardTracker` declares `mode()` and has no `rewardMode()`. On chain
 * that probe REVERTS, and the keeper read the revert as "this creator is not a
 * tracker" - the branch that does NOT refuse - so the guard could never fire on
 * a real tracker. The suite passed the whole time because the hand-written fake
 * answered `rewardMode()` on the creator address. A fake that answers a selector
 * its subject does not have is not a weak test; it is a FALSE WITNESS.
 *
 * WHY THIS CLASS EXISTS IN JAVASCRIPT AND NOT IN SOLIDITY. A census of both
 * trees found 206 Solidity doubles on the mainline and 219 on the hooked line
 * with ZERO accidental divergences, because a Solidity double reaches production
 * through a DECLARED INTERFACE and that same interface constrains the real
 * contract. A double cannot answer what the real contract lacks unless the
 * interface is wrong first. There is no compiler and no interface between these
 * fakes and `lib/*.mjs`. That absence is the entire defect class, so the
 * artifact is imported to play the part the interface plays over there.
 *
 * THE TWO SIDES, BOTH CHECKED:
 *
 *   AT CONSTRUCTION - every selector a fake declares an ANSWER for must exist on
 *   the artifact, and every selector it declares a REFUSAL for must NOT. An
 *   author cannot write `rewardMode()` into a tracker fake any more.
 *
 *   AT ANSWER TIME - a selector that is neither answered nor declared-refused is
 *   a NAMED FAILURE carrying the contract and the selector, never a bare revert.
 *   That distinction is the bug: the keeper read a revert as "no such mode"
 *   rather than as "I could not ask", and a fake that reverts on an unknown
 *   selector reproduces exactly the ambiguity the defect lived in.
 *
 * A DELIBERATE CAPABILITY PROBE IS NOT A DEFECT and must not be swept up in
 * this. `padKind` sends `poolManager()` to a v3 pad ON PURPOSE and reads the
 * revert as the answer. Those go in `reverts:`, where the artifact check runs in
 * the OPPOSITE direction: the contract must genuinely lack the selector, so a
 * pad that grows a `poolManager()` breaks the fake that assumed it could not.
 */

/** `fileURLToPath`, never `.pathname`: this tree lives under a directory with a
 *  space in its name and `.pathname` percent-encodes it into an ENOENT. */
const OUT_DIR = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "..", "out");

/** `"Name"` -> `out/Name.sol/Name.json`; `"File.sol:Name"` -> `out/File.sol/Name.json`. */
function artifactPath(ref) {
  const [file, name] = ref.includes(":") ? ref.split(":") : [`${ref}.sol`, ref];
  return path.join(OUT_DIR, file, `${name}.json`);
}

/**
 * A HARD REQUIREMENT, NOT A SKIP. A skip here is how the tracker defect
 * survived: the question "does this fake resemble the contract" has to be
 * ANSWERED, and a suite that answers it with "could not check" while printing
 * green is the same dead instrument in a new costume. `make build` writes these.
 */
const abiCache = new Map();
function contractAbi(ref) {
  if (abiCache.has(ref)) return abiCache.get(ref);
  const p = artifactPath(ref);
  if (!fs.existsSync(p)) {
    assert.fail(
      `the compiled artifact for ${ref} is missing (${p}).\n` +
        `Every RPC fake in this suite derives its answerable selector set from the REAL ` +
        `contract's ABI and will not fall back to a hand-written list. ` +
        `Run \`make build\` (or \`forge build\`) first.`
    );
  }
  const abi = JSON.parse(fs.readFileSync(p, "utf8")).abi;
  abiCache.set(ref, abi);
  return abi;
}

/** Canonical Solidity signature for one ABI input, tuples included. */
const canon = (i) =>
  i.type === "tuple" || i.type.startsWith("tuple")
    ? `(${(i.components ?? []).map(canon).join(",")})${i.type.slice(5)}`
    : i.type;

/** Every selector the compiled `ref` answers, mapped to its signature. */
function surfaceOf(ref) {
  const abi = contractAbi(ref);
  const sels = new Map();
  for (const e of abi.filter((e) => e.type === "function")) {
    const sig = `${e.name}(${(e.inputs ?? []).map(canon).join(",")})`;
    sels.set(sig4(sig), sig);
  }
  return {sels, hasFallback: abi.some((e) => e.type === "fallback")};
}

/**
 * THE LEDGER, AND WHY A THROW ALONE IS NOT ENOUGH.
 *
 * `walkDeployer` wraps every probe in `.catch((e) => ({thrown: e}))` and records
 * it as an unreadable nonce, so a named failure raised inside that walk would be
 * SWALLOWED into a data structure and the test would go green. A fidelity
 * failure that a caller can catch is the same silent-failure shape this whole
 * suite exists to close, so every one is recorded here as well as thrown, and
 * the `afterEach` below fails the test that produced it whatever the caller did
 * with the exception.
 */
const FIDELITY = [];
afterEach(() => {
  if (FIDELITY.length === 0) return;
  const lines = FIDELITY.splice(0, FIDELITY.length);
  assert.fail(`RPC FAKE FIDELITY (${lines.length}):\n  ` + lines.join("\n  "));
});

/**
 * 🔴 PRINTED AT THE MOMENT IT HAPPENS, NOT ONLY AT THE END.
 *
 * A fidelity failure is a CAUSE, and the assertion it goes on to break is a
 * SYMPTOM. `node --test` reports only the first error a test produces, so when
 * the keeper's own code swallows the exception and the test then fails on its
 * own assertion - "run 1 did not find the pad" - the `afterEach` message is
 * dropped and the reader is told the effect and not the reason. That is the same
 * shape as the defect this whole facility exists for: the keeper read a revert
 * as "no such mode" rather than as "I could not ask". So this is written out
 * immediately, and the ledger below still FAILS the test.
 */
function fidelityFailure(message) {
  FIDELITY.push(message);
  console.error(`RPC FAKE FIDELITY: ${message}`);
  return new Error(`RPC FAKE FIDELITY: ${message}`);
}

const REVERT_NO_DATA = {error: {code: 3, message: "execution reverted", data: "0x"}};

/**
 * THE ROSTER, so the count is VISIBLE rather than asserted.
 *
 * The finding this round answers put the number of hand-written routers at 15
 * and nothing in the tree could confirm or refute it - the number came from a
 * reading, not from a measurement. Every double now registers itself under an
 * id, `the RPC fake roster` below prints the inventory with its bindings, and
 * `tools/keeper/prove-rpc-fakes.mjs` plants one wrong selector per id. A count
 * nobody can reproduce is how the last one drifted.
 */
const ROUTERS = new Map();
function registerRouter(id, binding) {
  assert.ok(typeof id === "string" && /^[a-z0-9-]{3,}$/.test(id), `a fake needs a kebab-case id, got ${id}`);
  const seen = ROUTERS.get(id);
  assert.ok(!seen || seen === binding, `router id ${id} is bound to two different subjects: ${seen} and ${binding}`);
  ROUTERS.set(id, binding);
}

/**
 * A fake bound to ONE compiled contract sitting at ONE address.
 *
 * @param ref      artifact reference, `"ArgusV4FeeLocker"` or `"File.sol:Name"`
 * @param address  where it sits on the fake chain
 * @param answers  selector -> step, or `(data) => step`. Every key must exist on
 *                 the artifact.
 * @param reverts  selectors the keeper probes DELIBERATELY and the contract
 *                 genuinely lacks. Every entry must be ABSENT from the artifact.
 * @param code     `eth_getCode` for this address; defaults to a short body.
 *
 * THERE IS NO CATCH-ALL, and that is deliberate rather than an omission. Every
 * hand-written router this replaced ended in one - `return {result: ret(ZEROW)}`,
 * a zero word for any selector at all - and a catch-all is how a fake answers a
 * probe nobody thought about. A selector the contract really does declare but
 * this fake was not told about is a named failure too, so the keeper cannot
 * start sending a new probe and have a double quietly agree with it. A version
 * of this facility with an `otherwise` escape hatch was written and then removed
 * when every one of the fifteen doubles turned out not to need it.
 */
function contractFake(id, ref, address, {answers = {}, reverts = [], code = "0x60006000"} = {}) {
  registerRouter(id, ref);
  const {sels, hasFallback} = surfaceOf(ref);
  assert.ok(
    !hasFallback,
    `${ref} has gained a fallback(); an unknown selector no longer reverts on chain and every fake bound to it is now wrong`
  );
  for (const sel of Object.keys(answers)) {
    if (!sels.has(sel)) {
      assert.fail(
        `this fake answers ${sel} on ${ref}, which does not declare it. ` +
          `That is the tracker defect verbatim: on chain the call reverts, and a fake that answers it ` +
          `vouches for a probe the keeper cannot actually make.`
      );
    }
  }
  for (const sel of reverts) {
    if (sels.has(sel)) {
      assert.fail(
        `this fake reverts ${sel} on ${ref}, which DOES declare it (${sels.get(sel)}). ` +
          `A refusal the real contract would not make is as much a false witness as an answer it cannot give.`
      );
    }
  }
  const at = String(address).toLowerCase();
  return {
    ref,
    address: at,
    code,
    answer(data) {
      const sel = String(data ?? "").slice(0, 10);
      if (Object.hasOwn(answers, sel)) {
        const a = answers[sel];
        return typeof a === "function" ? a(data) : a;
      }
      if (reverts.includes(sel)) return REVERT_NO_DATA;
      if (sels.has(sel)) {
        throw fidelityFailure(
          `${ref} at ${at} declares ${sel} (${sels.get(sel)}) and this fake has no answer for it. ` +
            `The keeper has started sending a probe this double was never told about.`
        );
      }
      throw fidelityFailure(
        `${ref} at ${at} does NOT declare ${sel}. The keeper sent a selector the real contract cannot answer, ` +
          `and this fake refuses to turn that into a revert the caller would read as the contract's considered answer.`
      );
    },
  };
}

/**
 * 🔴 PORTAL #7'S CONTRACTS HAVE NO ARTIFACT IN THIS TREE, SO THEIR SURFACES ARE
 * RECORDED - AND THE DOUBLES ARE STILL TWO-SIDED.
 *
 * `ArgusV4Portal7`, `ArgusV4HookedSplitter7`, `ArgusKeeperForwarder`,
 * `ArgusQuoteRouteRegistry` and `ArgusUsdcConverter` live on `feat/portal7`,
 * which is still being finalised. Copying their compiled ABIs in would put a
 * second copy of a moving surface in this repository, and the eleven-word shape
 * pin below is the precedent for the alternative: RECORD what the compiled
 * contract declares, verbatim, with its provenance, and check the doubles
 * against that exactly as `contractFake` checks them against an artifact.
 *
 * The two directions are the same as {contractFake}'s: a selector a fake answers
 * must be one the contract declares, a selector it refuses must be one the
 * contract lacks, and a selector that is neither is a NAMED FAILURE rather than
 * a revert the keeper would read as the contract's considered answer.
 *
 * 🔴 AND IT REPOINTS ITSELF. When #7's source lands here, `out/` gains the real
 * artifacts, {surfaceOf7} prefers them over this record, and the recorded list is
 * asserted to MATCH the compiled one - so the day the ABI moves under this
 * keeper, the suite says so instead of quietly testing yesterday's contract. The
 * roster test will then want these ids moved from UNBOUND to BOUND, which is the
 * same one-line edit `portal6-pad` is waiting for.
 */
const PORTAL7_SOURCE = "arc-chain at 0d15f11, now COMPILED IN THIS TREE (out/), regenerated from the artifacts";
const PORTAL7_SURFACE = {
  ArgusV4Portal7: [
    "DEV_BUY_MAX_TICK_MOVE()", "LAUNCH_STRUCT_WORDS()", "MAX_TAX_BPS()", "MAX_TIMELOCK_DELAY()",
    "MAX_USABLE_TICK()", "MIN_USABLE_TICK()", "PERMIT2()", "POOL_FEE()", "TICK_SPACING()",
    "TOTAL_FEE_FLOOR_BPS()", "admin()", "allTokens(uint256)", "approveQuote(address)",
    "cancelPointer(uint8,address)", "cancelTimelockDelay()", "defaultQuoteAsset()", "devBuyMaxBps()",
    "executePointer(uint8,address)", "executeTimelockDelay(uint32)", "getTokens(uint256,uint256)",
    "hookCreate2Salt(address,bytes32)", "hookInitCodeHash(address,uint16,uint16,address)",
    "launch((string,string,uint256,uint256,uint256,uint16,uint16,uint16,uint16,uint16,uint16,uint256,address,uint8),(string,string,string,string,string),bytes32,bytes32)",
    "launches(address)", "lockerImpl()", "pendingTimelockDelay()", "pointerEta(bytes32)",
    "pointerOp(uint8,address)", "poolIdFor(address,address,address)", "poolManager()", "positionManager()",
    "predictHook(address,bytes32,bytes32,uint16,uint16,address)", "predictSplitter(address,bytes32)",
    "predictToken(address,bytes32,address,address)", "queueHookCode(bytes)", "queuePointer(uint8,address)",
    "queueTimelockDelay(uint32)", "quoteApproved(address)", "registry()", "revokeQuote(address)",
    "splitterImpl()", "stateView()", "timelockDelay()", "tokenCount()", "tokenImpl()",
    "totalFeeBpsOf(address)", "treasury()", "treasuryBps()", "unlockCallback(bytes)"
  ],
  ArgusV4HookedSplitter7: [
    "STALE_AFTER()", "accountedQuote6()", "accountedToken18()", "accountedUsdc6()",
    "bindRange(int24,int24)", "burnBps()", "claim(address)", "claimableQuote6(address)",
    "claimableToken18(address)", "claimableUsdc6(address)", "convert(uint256,uint256)", "convertCapPpm()",
    "convertClock()", "convertWindow()", "converter()", "converts()", "creator()", "creatorBps()",
    "defaultQuoteAsset()", "distribute()", "dividendBps()", "hook()",
    "initialize((address,address,address,address,address,address,address,address,uint24,int24,bool,uint16,uint16[4]))",
    "keeper()", "liquidityBps()", "locker()", "pendingPrincipalQuote6()", "pendingPrincipalToken18()",
    "poolFee()", "poolId()", "poolKey()", "poolManager()", "portal()", "quoteAsset()", "quoteIsToken0()",
    "rangeBound()", "registry()", "releaseStale()", "rewardTracker()", "route()", "sqrtLowerX96()",
    "sqrtUpperX96()", "stateView()", "swapBudgetRemainingPpm()", "swapWindow()", "tickLower()",
    "tickSpacing()", "tickUpper()", "toConvertCreator()", "toConvertDividend()", "toConvertTreasury()",
    "token()", "trackerPayoutAsset()", "treasury()", "treasuryBps()", "unlockCallback(bytes)"
  ],
  ArgusKeeperForwarder: [
    "RAISE_DELAY()", "WINDOW()", "admin()", "cancelRouteCeiling(bytes32)", "ceilingFor(address)",
    "convert(address,uint256,uint256)", "executeRouteCeiling(bytes32,uint256)", "isKeeper(address)",
    "lowerRouteCeiling(bytes32,uint256)", "pendingCeiling(bytes32)", "queueRouteCeiling(bytes32,uint256)",
    "remainingFor(address)", "routeCeiling(bytes32)",
    "routeKeyOf((uint8,address,address,address,uint24,int24,uint16,uint256))",
    "routeKeyOfSplitter(address)", "routeWindow(bytes32)", "setKeeper(address,bool)", "windowOf(bytes32)"
  ],
  ArgusQuoteRouteRegistry: [
    "MAX_SURCHARGE_BPS()", "MAX_TIER_CAP_PPM()", "ROUTE_DELAY()", "SEEDED_TIER_CAP_PPM()",
    "SEEDED_TIER_FEE()", "admin()", "cancelRoute(address)", "cancelTier(uint8,uint24)",
    "executeRoute(address,bytes32)", "executeTier(uint8,uint24,uint32)", "keep(address)", "keeper()",
    "keeperOffline()", "payoutAssetFor(address)", "pendingEta(address)", "pendingRouteOf(address)",
    "pendingTier(uint8,uint24)",
    "queueRoute(address,(uint8,address,address,address,uint24,int24,uint16,uint256))",
    "queueTier(uint8,uint24,uint32)", "routeOf(address)", "setKeep(address,bool)", "setKeeperOffline(bool)",
    "stateView()", "statusFor(address)", "tierCapPpm(uint8,uint24)", "usdc()", "v2Factory()", "v3Factory()"
  ],
  ArgusUsdcConverter: [
    "convert((uint8,address,address,address,uint24,int24,uint16,uint256),uint256,uint256)", "poolManager()",
    "quoteDepth((uint8,address,address,address,uint24,int24,uint16,uint256))", "stateView()",
    "uniswapV3SwapCallback(int256,int256,bytes)", "unlockCallback(bytes)", "usdc()"
  ],
};

/** The compiled surface when #7 is in this tree, the recorded one until then. */
function surfaceOf7(name) {
  if (fs.existsSync(artifactPath(name))) {
    const live = surfaceOf(name);
    assert.deepEqual(
      [...live.sels.values()].sort(),
      [...PORTAL7_SURFACE[name]].sort(),
      `${name} is now compiled in this tree and its ABI does not match the surface recorded from ${PORTAL7_SOURCE}. ` +
        `Update PORTAL7_SURFACE from the artifact and move this double to contractFake.`
    );
    return live;
  }
  const sigs = PORTAL7_SURFACE[name];
  assert.ok(sigs, `no recorded surface for ${name}`);
  return {sels: new Map(sigs.map((s) => [sig4(s), s])), hasFallback: false};
}

/** {contractFake}, against a recorded surface instead of a compiled artifact. */
function recordedFake(id, name, address, {answers = {}, reverts = [], code = "0x60006000"} = {}) {
  registerRouter(id, `(recorded) ${name} @ ${PORTAL7_SOURCE}`);
  const {sels} = surfaceOf7(name);
  for (const sel of Object.keys(answers)) {
    if (!sels.has(sel)) {
      assert.fail(`this fake answers ${sel} on ${name}, whose recorded surface does not declare it`);
    }
  }
  for (const sel of reverts) {
    if (sels.has(sel)) {
      assert.fail(`this fake reverts ${sel} on ${name}, whose recorded surface DOES declare it (${sels.get(sel)})`);
    }
  }
  const at = String(address).toLowerCase();
  return {
    ref: `(recorded ${name})`,
    address: at,
    code,
    answer(data) {
      const sel = String(data ?? "").slice(0, 10);
      if (Object.hasOwn(answers, sel)) {
        const a = answers[sel];
        return typeof a === "function" ? a(data) : a;
      }
      if (reverts.includes(sel)) return REVERT_NO_DATA;
      if (sels.has(sel)) {
        throw fidelityFailure(
          `${name} at ${at} declares ${sel} (${sels.get(sel)}) and this fake has no answer for it. ` +
            `The keeper has started sending a probe this double was never told about.`
        );
      }
      throw fidelityFailure(
        `${name} at ${at} does NOT declare ${sel} in the surface recorded from ${PORTAL7_SOURCE}. The keeper sent ` +
          `a selector the real contract cannot answer.`
      );
    },
  };
}

/**
 * A fake NOT bound to any artifact, with the reason written down.
 *
 * Three of these are legitimate and none of them can be bound: a stand-in for a
 * contract that is deliberately NOT one of ours (the case under test in
 * `padKind`), a third-party contract with no source in this repository, and the
 * address the transport tests point at, where neither the address nor the
 * selector is ever read. Requiring the reason keeps the count of unbound doubles
 * VISIBLE rather than silent - an unbound fake is the state the whole file just
 * moved away from, so it has to justify itself in one sentence.
 */
function unboundFake(id, address, why, answer, {code = "0x60006000"} = {}) {
  assert.ok(typeof why === "string" && why.length > 20, "an unbound fake must say why it cannot be bound");
  registerRouter(id, `(unbound) ${why}`);
  return {ref: `(unbound: ${why})`, address: String(address).toLowerCase(), code, answer};
}

/** An address with no contract at it. `eth_call` to one returns `0x` on a node. */
function noCodeAt(id, address) {
  registerRouter(id, "(no code at this address)");
  return {ref: "(no code)", address: String(address).toLowerCase(), code: "0x", answer: () => ({result: "0x"})};
}

/**
 * A chain assembled from bound fakes.
 *
 * `noCodeDefault` says what an address with no fake at it is: `false` (the
 * default) makes it a named failure, so a call to somewhere nobody modelled
 * cannot pass for an empty answer. The deployer walk sets it `true`, because
 * probing addresses that hold no contract is precisely what a nonce walk does.
 */
function chainOf(fakes, {nonce = {}, logs = null, noCodeDefault = false} = {}) {
  const byAddr = new Map(fakes.map((f) => [f.address, f]));
  return (method, params) => {
    if (method === "eth_getCode") {
      const a = String(params[0]).toLowerCase();
      const f = byAddr.get(a);
      if (f) return {result: f.code};
      if (noCodeDefault) return {result: "0x"};
      throw fidelityFailure(`eth_getCode for ${a}, where no fake is bound`);
    }
    if (method === "eth_getTransactionCount") {
      const a = String(params[0]).toLowerCase();
      if (Object.hasOwn(nonce, a)) return {result: "0x" + Number(nonce[a]).toString(16)};
      throw fidelityFailure(`eth_getTransactionCount for ${a}, whose nonce this chain does not declare`);
    }
    if (method === "eth_getLogs") {
      if (logs) return {result: logs};
      throw fidelityFailure("eth_getLogs against a chain that declares no logs");
    }
    if (method !== "eth_call") throw fidelityFailure(`unmodelled JSON-RPC method ${method}`);
    const to = String(params?.[0]?.to ?? "").toLowerCase();
    const f = byAddr.get(to);
    if (f) return f.answer(params?.[0]?.data ?? "");
    if (noCodeDefault) return {result: "0x"};
    throw fidelityFailure(`eth_call to ${to}, where no fake is bound`);
  };
}

// --------------------------------------------------------------------- abi --

describe("abi", () => {
  it("selfTest passes on the real implementation", () => {
    assert.equal(selfTest(), true);
  });

  /**
   * KILLED BY: `M1-keccak-padding`, which changes keccak's 0x01 pad byte to
   * sha3's 0x06. Every selector in the tool then silently becomes a different
   * four bytes, and every capability probe answers "this contract does not have
   * that function".
   */
  it("keccak agrees with the published vectors and the ERC-20 selector", () => {
    assert.equal(
      keccak256(Buffer.alloc(0)),
      "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
    );
    assert.equal(sig4("transfer(address,uint256)"), "0xa9059cbb");
    assert.equal(SEL.collect, "0xe5225381");
    assert.equal(SEL.distribute, "0x6138889b");
    assert.equal(SEL.distributeDividend, "0xac04cc40");
    // The v4 pad discriminator. If this is wrong, every pad reads as v3 and the
    // v4 `launches` struct is decoded with the v3 layout.
    assert.equal(SEL.poolManager, "0xdc4c90d3");
  });

  /**
   * The RLP boundary cases, cross-checked against `cast compute-address` in the
   * run that wrote this file. Nonce 0 encodes as the EMPTY STRING (0x80), not as
   * 0x00, and 128 crosses into the length-prefixed form.
   *
   * KILLED BY: `M2-rlp-zero-nonce`, which encodes nonce 0 as `0x00`. Pad
   * discovery then misses every contract a deployer created first - and on this
   * chain that is a real class, because a fresh deployer's first transaction is
   * usually the deployment.
   */
  it("derives contract addresses across the RLP nonce boundaries", () => {
    const D = "0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4";
    assert.equal(contractAddress(D, 0), "0x773730a942a8443327da3346585f116cc0301afb");
    assert.equal(contractAddress(D, 127), "0x923fbc62940c6d31f86830af8407970e9825bf74");
    assert.equal(contractAddress(D, 128), "0xd6371758c823c75d9f0a3a9d296b0235a5f0df7b");
    assert.equal(contractAddress(D, 255), "0xe23f64d74baa6ef52da0420cc288203fad8e1813");
    assert.equal(contractAddress(D, 256), "0xde7db11efc19d75bdd99b5ac374fd93463ad310a");
    // The three live Arc pads, from the deployer named in DEPLOYED.md.
    assert.equal(contractAddress(D, 286), "0x31198ff00ade358ce533e8ea728e25e4810d5756");
    assert.equal(contractAddress(D, 323), "0x0f1c7cb26d6cd36bd4189e41947658b39437587a");
    assert.equal(contractAddress(D, 337), "0xbed9880a0ba12722ba4b8791c0b6f8c74338246c");
  });

  it("encodes an address[] argument the way the ABI does", () => {
    const enc = encAddrArray(["0x1111111111111111111111111111111111111111"]);
    assert.equal(enc.slice(0, 64), w(32));
    assert.equal(enc.slice(64, 128), w(1));
    assert.equal(enc.slice(128), aWord("0x1111111111111111111111111111111111111111"));
  });

  it("decodes a string return and refuses a malformed one", () => {
    const s = ret(w(32), w(5), Buffer.from("ARGUS").toString("hex").padEnd(64, "0"));
    assert.equal(decodeString(s), "ARGUS");
    assert.equal(decodeString("0x"), null);
  });
});

// --------------------------------------------------------------------- rpc --

describe("rpc", () => {
  /** Not a contract and never meant to be: these tests drive `Rpc` itself. */
  const DEAD = "0xdead";

  /**
   * 🔴 THE ONE THAT ALREADY BIT. `rpc.arc-scan.org` answers an over-rate client
   * with `-32005`, which arrives in the JSON-RPC `error` slot exactly like a
   * revert. The first version of this tool returned it to the caller as a failed
   * `eth_call`, so a rate-limited `tokenCount()` was indistinguishable from a
   * contract that has no `tokenCount()`, and a deployer walk over 358 nonces
   * reported ZERO pads for a deployer that has created THREE. Clean report,
   * exit 0, wrong about every address.
   *
   * KILLED BY: `M3-rate-limit-is-an-answer`, which makes `isExecutionAnswer`
   * return true for everything - the original defect, restored.
   */
  it("does not treat a rate-limit as a contract's answer", () => {
    assert.equal(isExecutionAnswer({code: -32005, message: "rate limiting", data: {retry_after_seconds: 1}}), false);
    assert.equal(isExecutionAnswer({code: -32603, message: "internal error"}), false);
    assert.equal(isExecutionAnswer({code: -32000, message: "header not found"}), false);
    // A real revert, both shapes the node uses.
    assert.equal(isExecutionAnswer({code: 3, message: "execution reverted"}), true);
    assert.equal(isExecutionAnswer({code: -32000, message: "x", data: "0x08c379a0"}), true);
  });

  /**
   * The other half: a rate-limited `eth_call` must not come back as `ok: false`,
   * which is what the caller reads as "the contract refused".
   *
   * KILLED BY: `M3` as well - with the classifier broken, `call()` returns
   * `{ok:false}` and this assertion fails.
   */
  it("raises rather than answering when a call could not be made", async () => {
    const r = fakeRpc(
      chainOf([
        unboundFake("rpc-rate-limited", DEAD, "the transport classifier under test never reads the address or the selector", () => ({
          error: {code: -32005, message: "rate limiting"},
        })),
      ]),
      {retries: 0}
    );
    await assert.rejects(() => r.call(DEAD, "0x1234"), /-32005/);
  });

  it("returns a revert as an answer, not as an exception", async () => {
    const r = fakeRpc(
      chainOf([
        unboundFake("rpc-reverting", DEAD, "the transport classifier under test never reads the address or the selector", () => ({
          error: {code: 3, message: "execution reverted", data: "0x08c379a0"},
        })),
      ])
    );
    const out = await r.call(DEAD, "0x1234");
    assert.equal(out.ok, false);
    assert.equal(out.code, 3);
  });

  it("hides a keyed endpoint's credential when printing itself", () => {
    const r = new Rpc("https://example.invalid/v2/SECRETKEY");
    assert.equal(r.safeUrl, "https://example.invalid/…");
    assert.ok(!r.safeUrl.includes("SECRETKEY"));
  });

  // ------------------------------------------------------------- failover --

  /**
   * Replace `fetch` for one test. No socket is opened, so this stays inside the
   * suite's rule against reaching the network while still driving the REAL
   * `send`, which is the only place rotation happens.
   */
  function withFetch(handler, run) {
    const original = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const body = handler(String(url), JSON.parse(init.body));
      return {ok: true, status: 200, text: async () => JSON.stringify(body)};
    };
    return run().finally(() => { globalThis.fetch = original; });
  }

  const PRIMARY = "https://primary.invalid/rpc";
  const RESERVE = "https://reserve.invalid/rpc";

  it("splits an endpoint list and keeps its order", () => {
    assert.deepEqual(parseEndpoints("https://a.invalid, https://b.invalid"), ["https://a.invalid", "https://b.invalid"]);
    // A newline-separated list, the shape a multi-line Railway variable takes.
    const NL = String.fromCharCode(10);
    assert.deepEqual(parseEndpoints(`https://a.invalid${NL}  https://b.invalid`), ["https://a.invalid", "https://b.invalid"]);
    // A duplicate is not a second chance at the same outage.
    assert.deepEqual(parseEndpoints("https://a.invalid, https://a.invalid"), ["https://a.invalid"]);
    assert.deepEqual(parseEndpoints("https://only.invalid"), ["https://only.invalid"]);
    assert.throws(() => parseEndpoints("ftp://a.invalid"), /not an http\(s\) URL/);
    assert.throws(() => parseEndpoints(""), /not an http\(s\) URL/);
  });

  /**
   * 🔴 THE OUTAGE THIS WAS WRITTEN FOR. On 2026-09-14 the production fee keeper
   * had not completed a run in 27 consecutive attempts, every one abandoned in
   * discovery with `-32603 ... could not complete this request` from the single
   * configured endpoint, which was measured refusing 69% of requests that hour.
   * A reserve endpoint answering 300 of 300 was available the whole time.
   *
   * KILLED BY: making `_rotate` return false unconditionally - the transport
   * then exhausts its retries on the failing primary, exactly as it used to.
   */
  it("moves to a reserve endpoint when the primary will not answer", async () => {
    const seen = [];
    const r = new Rpc(`${PRIMARY}, ${RESERVE}`, {minIntervalMs: 0});
    await withFetch((url, req) => {
      seen.push(url);
      if (url === PRIMARY) return {jsonrpc: "2.0", id: req.id, error: {code: -32603, message: "could not complete this request"}};
      return {jsonrpc: "2.0", id: req.id, result: "0x13b2"};
    }, async () => {
      assert.equal(await r.send("eth_chainId", []), "0x13b2");
    });
    assert.equal(seen[0], PRIMARY, "the first endpoint is still tried first");
    assert.ok(seen.includes(RESERVE), "the reserve was reached");
    assert.equal(r.url, RESERVE, "and traffic stays there");
    assert.ok(r.rotations >= 1);
  });

  /**
   * A REVERT IS DATA AND MUST NOT COST A FAILOVER. Rotating on an execution
   * answer would spread one launch's reads across endpoints for no reason, and
   * would make a contract that genuinely lacks a function look like an outage.
   *
   * KILLED BY: rotating on every `body.error` rather than only on failures.
   */
  it("does not rotate when the EVM ran and refused", async () => {
    const r = new Rpc(`${PRIMARY}, ${RESERVE}`, {minIntervalMs: 0});
    await withFetch((url, req) => ({jsonrpc: "2.0", id: req.id, error: {code: 3, message: "execution reverted"}}), async () => {
      await assert.rejects(() => r.send("eth_call", []), /execution reverted/);
    });
    assert.equal(r.url, PRIMARY);
    assert.equal(r.rotations, 0);
  });

  /**
   * One endpoint must behave exactly as it did before this change, because
   * every deployment that sets a single `ARC_RPC_URL` is relying on it.
   */
  it("still exhausts and raises when there is nowhere to fail over to", async () => {
    const r = new Rpc(PRIMARY, {minIntervalMs: 0, retries: 1});
    let calls = 0;
    await withFetch((url, req) => {
      calls++;
      return {jsonrpc: "2.0", id: req.id, error: {code: -32603, message: "could not complete this request"}};
    }, async () => {
      await assert.rejects(() => r.send("eth_chainId", []), /-32603/);
    });
    assert.equal(calls, 2, "one attempt plus one retry");
    assert.equal(r.rotations, 0);
  });

  /**
   * A caller asking for few retries beside several endpoints means "do not sit
   * on a failing host", not "never reach the reserves".
   */
  it("gives every endpoint at least one attempt however few retries were asked for", () => {
    const r = new Rpc("https://a.invalid, https://b.invalid, https://c.invalid, https://d.invalid", {retries: 1});
    assert.ok(r.retries >= 3, `retries ${r.retries} must cover four endpoints`);
  });

  /**
   * 🔴 THE FAILOVER RETIRED ITS TWO HEALTHY HOSTS AND KEPT THE BROKEN ONE.
   *
   * Retirement counted `failures`, which accumulates over a whole run and was
   * never reset by an answer, so an endpoint was set aside on its fourth failure
   * however many thousand successes surrounded them. The host carrying the
   * traffic reaches four failures FIRST, so the transport retired the best
   * endpoint first and left the run on whichever had been used least. Measured
   * on a real discovery pass against warp / arcorigin / arc-scan, 1,688 calls:
   *
   *     warp       1098/1102 ok  RETIRED
   *     arcorigin   301/305  ok  RETIRED
   *     arc-scan    163/281  ok  (kept, and the pass died on it)
   *
   * KILLED BY: restoring `h.failures >= this.retireAfter` in `_penalise`, or
   * dropping either `_credit` call from `_send`.
   */
  it("retires the endpoint that keeps failing, not the one that does the work", async () => {
    // PRIMARY answers almost everything and fails every fifth call. RESERVE
    // never answers at all. Only one of those is a dead host.
    let n = 0;
    const r = new Rpc(`${PRIMARY}, ${RESERVE}`, {retries: 8});
    await withFetch(
      (url) => {
        if (url === RESERVE) return {jsonrpc: "2.0", id: 1, error: {code: -32603, message: "reserve is down"}};
        n++;
        return n % 5 === 0
          ? {jsonrpc: "2.0", id: 1, error: {code: -32005, message: "rate limited"}}
          : {jsonrpc: "2.0", id: 1, result: "0x1"};
      },
      async () => {
        for (let i = 0; i < 40; i++) assert.equal(await r._send("eth_call", []), "0x1");
      }
    );

    const primary = r.health.find((h) => h.url === PRIMARY);
    const reserve = r.health.find((h) => h.url === RESERVE);
    // The primary took more than `retireAfter` failures in total and must still
    // be carrying the run, because it never failed `retireAfter` times in a row.
    assert.ok(primary.failures >= r.retireAfter, `primary only failed ${primary.failures} times; the test proves nothing`);
    assert.equal(primary.retired, false, "the endpoint answering 80% of calls was retired");
    assert.equal(reserve.retired, true, "the endpoint answering nothing was kept");
    assert.equal(r.url, PRIMARY, "the run did not end up back on the healthy endpoint");
  });

  /**
   * A node that RAN the EVM and refused is a node that is working, so a revert
   * has to clear the retirement streak exactly as a result does. One endpoint
   * and no retries, so each `_send` is a single attempt and the streak is
   * readable between them.
   *
   * KILLED BY: dropping `this._credit(index)` from the `isExecutionAnswer`
   * branch of `_send`.
   */
  it("counts an execution revert as the endpoint being alive", async () => {
    const r = new Rpc(PRIMARY, {retries: 0});
    let mode = "fail";
    await withFetch(
      () =>
        mode === "fail"
          ? {jsonrpc: "2.0", id: 1, error: {code: -32603, message: "could not complete"}}
          : {jsonrpc: "2.0", id: 1, error: {code: 3, message: "execution reverted"}},
      async () => {
        await assert.rejects(() => r._send("eth_call", []), /could not complete/);
        assert.equal(r.health[0].consecutive, 1, "a transport-level refusal must count against the endpoint");

        mode = "revert";
        await assert.rejects(() => r._send("eth_call", []), /execution reverted/);
      }
    );
    assert.equal(r.health[0].consecutive, 0, "a revert left the endpoint carrying a failure streak it did not earn");
    // And the run total still remembers the one real failure, because that is
    // the number the report prints.
    assert.equal(r.health[0].failures, 1);
  });
});

// ---------------------------------------------------------------- discover --

describe("discover", () => {
  const PAD = "0x0f1c7cb26d6cd36bd4189e41947658b39437587a";
  const TOKEN = "0xece5ca8bf9220718e5727754026757512212cb3c";
  const LOCKER = "0x52aecd78ce71a40f8ddee8db02b63ae9f6ef62f3";

  /**
   * KILLED BY: `M4-pad-kind-one-sided`, which returns "v3" for anything whose
   * `poolManager()` reverts. A PoolManager, a treasury EOA and any contract with
   * a `tokenCount()` then all read as a v3 pad.
   */
  it("refuses to call something a pad on one negative alone", async () => {
    // tokenCount answers, poolManager reverts, lockerTreasuryBps reverts.
    //
    // DELIBERATELY UNBOUND, and this is the one case where that is the RIGHT
    // answer rather than a gap: the subject is a contract that is NOT a pad,
    // which is precisely what is under test. Binding it to a pad artifact would
    // assert the opposite of the premise.
    const r = fakeRpc(
      chainOf([
        unboundFake("padkind-not-a-pad", PAD, "stands in for a contract that answers tokenCount() and is NOT a pad - the case under test", (data) => {
          if (data.startsWith(SEL.tokenCount)) return {result: ret(w(1))};
          return {error: {code: 3, message: "execution reverted"}};
        }),
      ])
    );
    const k = await padKind(r, PAD);
    assert.equal(k.kind, "not-a-pad");
  });

  it("calls it v4 when poolManager answers and v3 when the split does", async () => {
    const v4 = fakeRpc(
      chainOf([
        contractFake("padkind-v4", "ArgusV4Portal", PAD, {
          answers: {
            [SEL.tokenCount]: {result: ret(w(1))},
            [SEL.poolManager]: {result: ret(aWord("0x8366a39cc670b4001a1121b8f6a443a643e40951"))},
            // The hookless half of the second, two-sided probe. `poolManager()`
            // stopped being a whole answer when `ArgusV4HookedPortal` shipped
            // publishing it too; see `padKind` and `the hooked line` below.
            [SEL.lockerTreasuryBps]: {result: ret(w(1000))},
          },
          // And its other direction, asserted against the artifact rather than
          // typed: `ArgusV4Portal` must NOT declare `splitterImpl()`.
          //
          // `LAUNCH_STRUCT_WORDS()` joins it, and for the same reason
          // `poolManager()` sits in the v3 fake's `reverts:` below: `padKind`
          // fires all three v4 probes in ONE round trip, before it knows which
          // of the two v4 shapes it is looking at, and reads each revert as an
          // answer. That is a deliberate capability probe, not a stray call -
          // and putting it here asserts the premise it rests on, that the
          // HOOKLESS Portal genuinely lacks the constant. If it ever grows one,
          // this fake breaks rather than the verdict quietly changing.
          reverts: [SEL.splitterImpl, SEL.launchStructWords],
        }),
      ])
    );
    assert.equal((await padKind(v4, PAD)).kind, "v4");

    // `poolManager()` sits in `reverts:` rather than being written as a revert
    // step, so the artifact check runs the other way: `ArgusPortal` must NOT
    // declare it. The v3 verdict is the ABSENCE of that function, and this is
    // now the compiled statement of it rather than a hand-typed one.
    const v3 = fakeRpc(
      chainOf([
        contractFake("padkind-v3", "ArgusPortal", PAD, {
          answers: {
            [SEL.tokenCount]: {result: ret(w(1))},
            [SEL.lockerTreasuryBps]: {result: ret(w(1000))},
          },
          reverts: [SEL.poolManager],
        }),
      ])
    );
    assert.equal((await padKind(v3, PAD)).kind, "v3");
  });

  /**
   * 🔴 BOTH LINES ANSWER `launches(address)` = 0x1f2d8550 AND RETURN DIFFERENT
   * STRUCTS. Ten words on v3 with the locker eighth; five on v4 with the locker
   * fourth. Reading a v3 return at the v4 offset yields `tokenIsToken0` AS AN
   * ADDRESS - `0x…001` or `0x…000` - which is not a contract, so the keeper
   * would simulate `collect()` against it, get a revert, and report "this
   * launch has no fees" forever.
   *
   * KILLED BY: `M5-launch-word-count-unchecked`, which drops the length check.
   */
  it("refuses a launch struct whose word count does not match the line", async () => {
    const fiveWords = ret(aWord(TOKEN), w(0), w(1), aWord(LOCKER), w(7193));
    const padReturning = (id, contract, words) =>
      fakeRpc(chainOf([contractFake(id, contract, PAD, {answers: {[SEL.launches]: {result: words}}})]));

    const asV3 = await readLaunch(padReturning("launch-v3-pad", "ArgusPortal", fiveWords), PAD, "v3", TOKEN);
    assert.equal(asV3.ok, false);
    assert.match(asV3.why, /5 words/);
    assert.match(asV3.why, /knows 10/, "the refusal must name what it CAN decode, or it is unactionable");

    const asV4 = await readLaunch(padReturning("launch-v4-pad", "ArgusV4Portal", fiveWords), PAD, "v4", TOKEN);
    assert.equal(asV4.ok, true);
    assert.equal(asV4.locker, LOCKER);
  });

  it("reads the v3 locker from word 8 and the v4 locker from word 3", async () => {
    assert.equal(shape("v3", 10).lockerWord, 8);
    assert.equal(shape("v4", 5).lockerWord, 3);
    assert.deepEqual(LAUNCH_WIDTHS.v3, [10]);
    assert.deepEqual(LAUNCH_WIDTHS.v4, [5]);
    const tenWords = ret(
      aWord("0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4"), w(403400), w(372200), w(0), w(1),
      aWord("0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02"),
      aWord("0x863a810de5d1b9ab8e853dbb6218fabfa5fc6d61"), w(0), aWord(LOCKER), w(6978)
    );
    const L = await readLaunch(
      fakeRpc(chainOf([contractFake("launch-v3-tenwords", "ArgusPortal", PAD, {answers: {[SEL.launches]: {result: tenWords}}})])),
      PAD,
      "v3",
      TOKEN
    );
    assert.equal(L.ok, true);
    assert.equal(L.locker, LOCKER);
    assert.equal(L.tracker, null, "a zero tracker must read as null, not as 0x0");
    assert.equal(L.positionId, 6978n);
  });
});

// --------------------------------------------------------------- economics --

describe("economics", () => {
  /**
   * 🔴 THE COMPOSITION, AND THE MISTAKE IT ALREADY MADE. `test_B1` measured the
   * fork per-holder cost against recipients with NO USDC balance, so the fork
   * figure embeds `forkTransferCold` and only that. The correction therefore
   * always subtracts `forkTransferCold`. Pairing warm-with-warm - which the
   * first version did - corrects a measurement that was never taken and
   * OVERSTATES the realistic case by 16,014 gas, 25.8%: 78,156 instead of
   * 62,142. Overstating errs safe and is still wrong, because the keeper then
   * declines holders it could afford and calls the omission thrift.
   *
   * KILLED BY: `M6-shim-correction-pairs-warm-with-warm`.
   */
  it("corrects the fork figure by subtracting what the fork actually measured", () => {
    assert.equal(shimCorrection(false), GAS.shim.liveTransferCold - GAS.shim.forkTransferCold);
    assert.equal(shimCorrection(true), GAS.shim.liveTransferWarm - GAS.shim.forkTransferCold);
    assert.equal(perHolderGasV4("QUOTE", false), 87_630n);
    assert.equal(perHolderGasV4("QUOTE", true), 62_142n);
    // IN_KIND takes no correction at all: the payout asset is the launch token,
    // an ordinary ERC-20 that revm prices exactly.
    assert.equal(perHolderGasV4("IN_KIND"), GAS.v4.distributePerHolderInKind);
  });

  /**
   * Q1. The answer, held as an assertion so a chain or contract change breaks it.
   *
   * KILLED BY: `M7-batch-ignores-the-chain`, which drops the block-limit term.
   * A per-holder cost high enough to overflow a block then returns 200 anyway.
   */
  it("names which constraint binds the batch size, and MAX_BATCH binds today", () => {
    const p = batchPlan({
      holderCount: 1000,
      perHolderGas: perHolderGasV4("QUOTE", false),
      fixedGas: GAS.v4.distributeFixedFork,
    });
    assert.equal(p.size, 200);
    assert.equal(p.binding, "contract MAX_BATCH");
    assert.equal(p.maxBatchFits, true);
    assert.equal(p.byChain, 342);

    // And the other direction: a per-holder cost that does NOT fit must report
    // the chain as the binding constraint rather than quietly returning 200.
    const fat = batchPlan({holderCount: 1000, perHolderGas: 400_000n, fixedGas: 0n, blockShareBps: 10_000});
    assert.ok(fat.size < 200, `expected the chain to bind, got ${fat.size}`);
    assert.equal(fat.binding, "chain block gas limit");
    assert.equal(fat.maxBatchFits, false);
  });

  /**
   * Q2, and the sharp end of it: the floor a creator would need can EXCEED the
   * cap the tracker enforces, and then no floor works at all.
   *
   * KILLED BY: `M8-min-share-ignores-the-cap`, which returns the raw floor and
   * never reports `reachable: false`. A creator would then be handed a
   * `minimumShareBalance` the tracker silently clips to a tenth of it.
   */
  it("reports when no minimumShareBalance can clear the payout cost", () => {
    const C = payoutCostWei(perHolderGasV4("QUOTE", true), 40_000_000_000n);
    const supply = 10n ** 27n;

    const rich = minimumShareGuidance({potPerCrankUnits: 100n * 10n ** 18n, payoutCostUnits: C, totalSupply: supply});
    assert.equal(rich.reachable, true);
    assert.ok(rich.floorTokens <= rich.capTokens);

    const poor = minimumShareGuidance({potPerCrankUnits: 1n * 10n ** 18n, payoutCostUnits: C, totalSupply: supply});
    assert.equal(poor.reachable, false);
    assert.ok(poor.floorTokens > poor.capTokens);
    // The pot at which the CAP is exactly enough, which is the number a creator
    // actually needs: below it, the feature cannot pay for itself at this margin.
    assert.equal(poor.potNeededForCap, (10_000n * 10n * C) / 10n);
  });

  it("rounds the floor UP, because rounding down admits a holder who does not clear the bar", () => {
    // Chosen so k*C*supply is not divisible by R.
    const g = minimumShareGuidance({
      potPerCrankUnits: 3n,
      payoutCostUnits: 1n,
      totalSupply: 1000n,
      margin: 1,
      maxMinimumShareBps: 10_000,
    });
    assert.equal(g.floorTokens, 334n); // ceil(1000/3), not 333
  });

  /**
   * Q3. The refusal that has no override.
   *
   * KILLED BY: `M9-crank-at-a-loss`, which removes the `value < cost` branch. A
   * dead launch is then cranked forever, spending more gas than it harvests -
   * the failure the two zero-harvest cranks among the 74 observed on ARCASH
   * would have become if the pad had stopped trading.
   */
  it("never cranks a harvest that is worth less than its own gas", () => {
    const d = collectDecision({
      quoteValueNative18: 1_000_000_000_000_000n, // 0.001 USDC
      gasEstimate: 211_613n,
      gasPriceWei: 25_000_000_000n, // cost 0.00529 USDC
      secondsSinceLastCollect: 90 * 86400,
      maxIdleSeconds: 3600,
    });
    assert.equal(d.act, false);
    assert.match(d.reason, /below its own gas cost/);
  });

  it("cranks on value, and on staleness only when the harvest still clears its cost", () => {
    const base = {gasEstimate: 211_613n, gasPriceWei: 25_000_000_000n};
    const cost = 211_613n * 25_000_000_000n;

    const rich = collectDecision({...base, quoteValueNative18: cost * 200n, secondsSinceLastCollect: 0});
    assert.equal(rich.act, true);

    const thinFresh = collectDecision({...base, quoteValueNative18: cost * 5n, secondsSinceLastCollect: 60, maxIdleSeconds: 3600});
    assert.equal(thinFresh.act, false);

    const thinStale = collectDecision({...base, quoteValueNative18: cost * 5n, secondsSinceLastCollect: 7200, maxIdleSeconds: 3600});
    assert.equal(thinStale.act, true);

    // A harvest just above cost but under the stale multiple stays held even
    // when ancient: the floor is not bypassed by time.
    const dust = collectDecision({...base, quoteValueNative18: cost + 1n, secondsSinceLastCollect: 10n ** 6n, maxIdleSeconds: 3600});
    assert.equal(dust.act, false);
  });

  /**
   * 🔴 "NO QUOTE ACCRUED" AND "NOTHING ACCRUED" ARE DIFFERENT FACTS. A harvest
   * can return zero quote and a real token amount, which `collect()` burns. The
   * refusal must say which it is - the same field-meaning conflation this
   * engagement wrote up once already.
   *
   * KILLED BY: `M10-zero-quote-reads-as-nothing`.
   */
  it("says WHY a zero-value harvest is being skipped", () => {
    const d = collectDecision({quoteValueNative18: 0n, gasEstimate: 1n, gasPriceWei: 1n, secondsSinceLastCollect: 0});
    assert.equal(d.act, false);
    assert.match(d.reason, /QUOTE/);
    assert.match(d.reason, /no price/);
  });

  /**
   * 🔴 A HOLDER THE KEEPER WILL NOT PAY MUST COME BACK IN A LIST, NOT VANISH.
   *
   * KILLED BY: `M11-skips-are-dropped`, which returns only the payable set. The
   * keeper then prints a clean report while declining the same addresses on
   * every tick forever.
   */
  it("returns every holder it declines to pay, with a reason", () => {
    const cost = 62_142n * 25_000_000_000n;
    const {pay, skip} = selectPayable(
      [
        {address: "0xa", owedNative18: cost * 10n},
        {address: "0xb", owedNative18: cost / 2n},
        {address: "0xc", owedNative18: 0n},
      ],
      {perHolderGas: 62_142n, gasPriceWei: 25_000_000_000n}
    );
    assert.equal(pay.length, 1);
    assert.equal(skip.length, 2);
    assert.ok(skip.every((s) => typeof s.why === "string" && s.why.length > 0));
  });

  it("formats native 18dp as USDC without inventing a price", () => {
    assert.equal(usdc(10_441_422_000_000_000_000n), "10.441422");
    assert.equal(usdc(0n), "0.000000");
  });
});

// ----------------------------------------------------------------- holders --

describe("holders", () => {
  /**
   * KILLED BY: `M12-holders-from-the-to-side-only`. A holder who received their
   * balance before the scan window and only appears as a `from` is then never
   * paid, and the omission is silent.
   */
  it("takes both sides of every Transfer", async () => {
    const A = "0x1111111111111111111111111111111111111111";
    const B = "0x2222222222222222222222222222222222222222";
    // No contract is bound, deliberately: the scan reads LOGS and must make no
    // `eth_call` at all. `chainOf` fails by name if it ever starts making one,
    // which is a statement the positional script it replaces could not make.
    const r = fakeRpc(
      chainOf([], {
        logs: [
          {topics: ["0xt", "0x" + aWord(A), "0x" + aWord(B)], data: "0x"},
          {topics: ["0xt", "0x" + aWord(B), "0x" + "0".repeat(64)], data: "0x"},
        ],
      })
    );
    const {candidates} = await scanHolderCandidates(r, "0xtoken", 0n, 100n);
    assert.deepEqual(candidates.sort(), [A, B].sort());
    // The zero address is never a holder.
    assert.ok(!candidates.includes("0x0000000000000000000000000000000000000000"));
  });

  /**
   * 🔴 THE SCALES. v3 pays native 18dp; v4 QUOTE is denominated in the payout
   * asset's own 6dp. Confusing them is a 1e12 error, and `test_D2` in
   * `test/fork/KeeperEconomics.t.sol` pins the contract side of the same fact.
   *
   * KILLED BY: `M13-scale-ignored`, which returns the raw figure unscaled. Every
   * v4 holder then looks 1e12 times poorer than they are and none clears the
   * payout bar, so the keeper pays nobody and reports it as thrift.
   */
  it("scales a payout figure to native 18dp from its own decimals", () => {
    assert.equal(toNative18(100_000_000n, 6), 100_000_000_000_000_000_000n);
    assert.equal(toNative18(5n, 18), 5n);
    assert.throws(() => toNative18(1n, 24), /decimals/);
  });

  /**
   * KILLED BY: `M14-skip-ledger-resets-first-seen`, which stamps `firstSeen` on
   * every tick. Nothing ever escalates, so a holder declined for a year is
   * declined silently - the exact failure the ledger exists to prevent.
   */
  it("remembers when it first declined a holder, and escalates", () => {
    const skips = [{address: "0xAAA", owedNative18: 1n, why: "dust"}];
    const t0 = 1_000_000;
    let {state} = updateSkipLedger(undefined, {tracker: "0xTR", skips, now: t0});
    const later = updateSkipLedger(state, {tracker: "0xTR", skips, now: t0 + 20 * 86400});
    assert.equal(later.escalate.length, 1);
    assert.equal(later.escalate[0].times, 2);
    assert.equal(later.state["0xtr"]["0xaaa"].firstSeen, t0);

    // A holder who stops being skipped is dropped rather than carried.
    const cleared = updateSkipLedger(later.state, {tracker: "0xTR", skips: [], now: t0 + 21 * 86400});
    assert.equal(Object.keys(cleared.state["0xtr"]).length, 0);
    assert.equal(cleared.escalate.length, 0);
  });
});

// -------------------------------------------------------------------- plan --

describe("plan", () => {
  /**
   * 🔴 ROUGHLY ONE LAUNCHED TOKEN IN FIVE SORTS BELOW `0x3600`, AND BOTH LIVE
   * ARC LAUNCHES DEMONSTRATE IT IN OPPOSITE DIRECTIONS: `ARGUS` has USDC as
   * currency0 and `ARCASH` does not. The two legs carry different SCALES - 6dp
   * quote, 18dp token - so picking the wrong one reads a token amount as a quote
   * amount and is wrong by about 1e12.
   *
   * KILLED BY: `M15-assume-quote-is-token0`.
   */
  it("reads the pair ordering rather than assuming it, on both lines", async () => {
    const LOCKER = "0x1cc0000000000000000000000000000000000001";
    const v4Locker = (v) =>
      fakeRpc(chainOf([contractFake("quoteside-v4-locker", "ArgusV4FeeLocker", LOCKER, {answers: {[SEL.quoteIsToken0]: {result: ret(w(v))}}})]));

    assert.deepEqual((await quoteSide(v4Locker(1), "v4", LOCKER)).quoteIsToken0, true);
    assert.equal((await quoteSide(v4Locker(0), "v4", LOCKER)).quoteIsToken0, false);

    // v3 goes locker -> pool -> token0(). TWO subjects, and the second one is
    // third-party: `IUniswapV3Pool` is an INTERFACE this repository declares, so
    // binding to it is the same constraint the Solidity side gets from a
    // declared interface - weaker than binding to an implementation we compile,
    // and said out loud rather than left to be assumed.
    const USDC = "0x3600000000000000000000000000000000000000";
    const v3Chain = (pool, token0) =>
      fakeRpc(
        chainOf([
          contractFake("quoteside-v3-locker", "ArgusFeeLocker", LOCKER, {answers: {[SEL.lockerPool]: {result: ret(aWord(pool))}}}),
          contractFake("quoteside-v3-pool", "IUniswapV3.sol:IUniswapV3Pool", pool, {
            answers: {[sig4("token0()")]: {result: ret(aWord(token0))}},
          }),
        ])
      );

    const s = await quoteSide(v3Chain("0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02", USDC), "v3", LOCKER);
    assert.equal(s.quoteIsToken0, true);
    assert.match(s.from, /token0/);

    const v3rev = v3Chain("0x7dbcec05f12b14e21a79a0dc15ea9859322a4ab2", "0x0bffa97f774824e9da843699aedd2835cb1b8022");
    assert.equal((await quoteSide(v3rev, "v3", LOCKER)).quoteIsToken0, false);
  });
});

// -------------------------------------------------------------------- send --

describe("send", () => {
  /**
   * 🔴 THE DEFAULT IS DRY RUN AND THE FLAG IS THE EXCEPTION.
   *
   * KILLED BY: `M16-armed-by-default`, which arms whenever a key is present.
   */
  it("is not armed without --send", () => {
    assert.equal(armed({send: false, account: "k"}).armed, false);
    assert.equal(armed({send: false}).armed, false);
  });

  /**
   * KILLED BY: `M17-arm-without-a-key`, which returns `{armed: true}` with no
   * key source. Every action then prints "would send" and sends nothing, which
   * is byte-identical to a dry run - two very different states, one output.
   */
  it("refuses to arm without a key source rather than failing later", () => {
    assert.throws(() => armed({send: true}), /no key source/);
    delete process.env.KEEPER_TEST_KEY_ABSENT;
    assert.throws(() => armed({send: true, keyEnv: "KEEPER_TEST_KEY_ABSENT"}), /no key source/);
  });

  it("never puts key material in the printable flags", () => {
    process.env.KEEPER_TEST_KEY = "0x" + "11".repeat(32);
    const f = walletFlags({keyEnv: "KEEPER_TEST_KEY"});
    assert.ok(f.real.includes(process.env.KEEPER_TEST_KEY));
    assert.ok(!f.shown.join(" ").includes("1111"));
    assert.equal(f.shown.join(" "), '--private-key "$KEEPER_TEST_KEY"');
    delete process.env.KEEPER_TEST_KEY;
  });
});

// ------------------------------------------------------------------- entry --


// ------------------------------------------- the silent-failure class, closed --

/**
 * THE THREE DEFECTS THE AUDIT FOUND, AND THE CONTROL FOR EACH.
 *
 * 🔴 THIS IS THE SAME DEFECT CLASS FIVE TIMES IN ONE TOOL: a value that could
 * not be obtained written into the same field, with the same type, as a value
 * that was obtained and happened to be empty. Twice the build found it itself
 * (the RPC layer reading `-32005` as a contract's answer; an unanchored `lib/`
 * in `.gitignore` staging 4 of 11 files). Three more times an audit found it.
 * Every test below asserts the REFUSAL, and every one is paired with a positive
 * control asserting that the genuinely-empty case still reads as empty - because
 * a fix that turns every zero into a problem has not distinguished them either,
 * it has only moved which of the two facts is unreachable.
 */
describe("silent failure - the discovery layer", () => {
  const TRACKER = "0x4444444444444444444444444444444444444444";
  const TOKEN = "0x70ce000000000000000000000000000000000001";
  const ZEROW = "0x" + "0".repeat(64);

  /** The three ERC-20 reads `readTokenParts` makes on either line. */
  const TOKEN_BASICS = {
    [SEL.symbol]: {result: ret(w(32), w(4), Buffer.from("KEEP").toString("hex").padEnd(64, "0"))},
    [SEL.decimals]: {result: ret(w(18))},
    [SEL.totalSupply]: {result: ret(w(10n ** 27n))},
  };

  /**
   * F-3. A `rewardTracker()` that REVERTS used to be indistinguishable from one
   * that answered `address(0)`, so `planDistribute` printed a literal false
   * statement about chain state - "this launch has no reward tracker (tracker ==
   * address(0))" - with `ok: true` and exit 0, on the exact field this
   * engagement's central finding rests on.
   *
   * KILLED BY: `M18-a-failed-read-is-address-zero`.
   */
  it("refuses to call a failed rewardTracker() read an address(0)", async () => {
    // symbol, decimals, totalSupply answer; rewardTracker() REVERTS; rewardMode answers.
    //
    // `rewardTracker()` is in `answers:` and not in `reverts:` on purpose: the
    // real token DOES declare it, and the fact under test is a call that reverts
    // on a function that exists. The two are different chain states and the
    // artifact check keeps them apart.
    const rpc = fakeRpc(
      chainOf([
        contractFake("token-tracker-unreadable", "ArgusV4LaunchToken", TOKEN, {
          answers: {
            ...TOKEN_BASICS,
            [SEL.rewardTracker]: {error: {code: 3, message: "execution reverted", data: "0x"}},
            [SEL.rewardMode]: {result: ret(w(1))},
          },
        }),
      ])
    );
    const parts = await readTokenParts(rpc, "v4", TOKEN);
    assert.equal(parts.tracker, null, "the value is still null");
    assert.ok(parts.trackerUnreadable, "but the row must carry WHY it is null");
    assert.equal(parts.readProblems.length, 1);

    const plan = await planDistribute(fakeRpc(chainOf([])), {kind: "v4", token: TOKEN, ...parts}, {}, async () => {
      throw new Error("planDistribute must refuse before it reads holders");
    });
    assert.equal(plan.ok, false, "an unread tracker must be a PROBLEM, not a clean 'no tracker'");
    assert.match(plan.why, /COULD NOT BE READ/);
    assert.doesNotMatch(plan.why, /this launch has no reward tracker/);
  });

  /** THE POSITIVE CONTROL for the test above. A real `address(0)` must still read
   *  as "no tracker" and must still be `ok: true` - otherwise the fix has merely
   *  swapped which of the two facts is unreachable. */
  it("still reports a genuine address(0) tracker as an ordinary absence", async () => {
    const rpc = fakeRpc(
      chainOf([
        contractFake("token-tracker-zero", "ArgusV4LaunchToken", TOKEN, {
          answers: {
            ...TOKEN_BASICS,
            [SEL.rewardTracker]: {result: ret(ZEROW.slice(2))}, // a GENUINE address(0)
            [SEL.rewardMode]: {result: ret(w(1))},
          },
        }),
      ])
    );
    const parts = await readTokenParts(rpc, "v4", TOKEN);
    assert.equal(parts.tracker, null);
    assert.equal(parts.trackerUnreadable, null, "address(0) is an ANSWER and must not carry a why");
    assert.equal(parts.readProblems.length, 0);

    const plan = await planDistribute(fakeRpc(chainOf([])), {kind: "v4", token: TOKEN, ...parts}, {}, async () => {
      throw new Error("must not read holders when there is no tracker");
    });
    assert.equal(plan.ok, true);
    assert.equal(plan.act, false);
    assert.match(plan.why, /no reward tracker \(tracker == address\(0\)\)/);
  });

  /**
   * F-6. `planSync` reported EVERY revert as "nothing unaccounted", `ok: true`.
   * Four structurally different reverts produced identical output, and the
   * discriminator existed in three forms and was used in none.
   *
   * KILLED BY: `M19-every-revert-is-nothing-deposited`.
   */
  it("tells NothingDeposited() apart from every other revert", async () => {
    const launch = {kind: "v4", symbol: "KEEP", tracker: TRACKER};
    const rev = (data) =>
      fakeRpc(
        chainOf([
          contractFake("sync-tracker", "ArgusV4RewardTracker", TRACKER, {
            answers: {[SEL.syncDeposit]: {error: {code: 3, message: "execution reverted", data}}},
          }),
        ])
      );

    const ok = await planSync(rev(NOTHING_DEPOSITED), launch, {});
    assert.equal(ok.ok, true, "the ordinary answer must stay ordinary");
    assert.equal(ok.act, false);
    assert.equal(ok.revertKind, "NothingDeposited");

    // Three reverts that are NOT the ordinary answer. Each must be a problem.
    const others = [
      ["a reentrancy guard", sig4("ReentrancyGuardReentrantCall()")],
      ["an error nobody has ever seen", "0xdeadbeef"],
      ["a bare revert with no data at all", "0x"],
    ];
    for (const [label, data] of others) {
      const r = await planSync(rev(data), launch, {});
      assert.equal(r.ok, false, `${label} must NOT read as "nothing unaccounted"`);
      assert.match(r.why, /NOT NothingDeposited/);
    }
  });

  /**
   * F-1, THE SEVERE ONE. `keeper.mjs` advanced `deployerHighWater` after every
   * run and nothing persisted the pads the walk found, so a pad discovered at
   * nonce N was reported once with exit 1 and then absent from every run after,
   * with ZERO problems and exit 0. The cache was load-bearing and the root of
   * trust was not.
   *
   * TWO RUNS, ONE CHAIN STATE, NOTHING CHANGING BETWEEN THEM. Run 2 starts from
   * the high-water mark run 1 wrote, exactly as the real keeper does.
   *
   * KILLED BY: `M20-the-walk-forgets-what-it-finds`.
   */
  it("still reports a discovered pad on the SECOND run, with nothing changed on chain", async () => {
    const DEPLOYER = "0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4";
    const PAD = contractAddress(DEPLOYER, 2);
    // A chain with exactly one pad, at nonce 2 of a deployer whose nonce is 3.
    //
    // `noCodeDefault: true` is the ONE place it is set, and it is the walk's own
    // premise rather than a convenience: probing addresses that hold no contract
    // is exactly what a nonce walk does, so an unbound address here means "no
    // contract" and not "nobody modelled this".
    const chain = chainOf(
      [
        contractFake("walk-v3-pad", "ArgusPortal", PAD, {
          answers: {
            [SEL.tokenCount]: {result: ret(w(0))},
            [SEL.lockerTreasuryBps]: {result: ret(w(100))},
            [SEL.argusFeeBps]: {result: ret(w(100))},
            // `readPadLaunches` probes `launches(address(0))` for the pad's ABI
            // width before it reads any token, INCLUDING on a pad with
            // `tokenCount() == 0` - which is this one, and which is the case the
            // probe exists for. The fidelity harness caught this fake not
            // answering it the moment the probe was added, which is the harness
            // doing precisely its job.
            [SEL.launches]: {result: ret(...Array.from({length: 10}, () => w(0)))},
          },
          reverts: [SEL.poolManager],
        }),
      ],
      {nonce: {[DEPLOYER.toLowerCase()]: 3}, noCodeDefault: true}
    );
    const seed = {pads: [], deployers: [DEPLOYER]};

    const state = {};
    const run1 = await discover(fakeRpc(chain), seed, state);
    assert.equal(run1.pads.length, 1, "run 1 did not find the pad");
    assert.equal(run1.problems.filter((p) => p.includes(PAD)).length, 1, "run 1 did not report it");

    // Exactly what `keeper.mjs` writes between runs.
    state.deployerHighWater = {};
    for (const wk of run1.walks) state.deployerHighWater[wk.deployer.toLowerCase()] = wk.nonce;
    state.discoveredPads = run1.discoveredPads;
    assert.deepEqual(state.deployerHighWater, {[DEPLOYER.toLowerCase()]: 3}, "the high-water mark must advance");

    const run2 = await discover(fakeRpc(chain), seed, state);
    assert.equal(run2.pads.length, 1, "RUN 2 FORGOT THE PAD: the walk started past it and nothing remembered it");
    assert.equal(
      run2.problems.filter((p) => p.includes(PAD)).length,
      1,
      "run 2 found the pad but stopped reporting it: a live pad absent from the seed is a STANDING problem"
    );
    assert.ok(run2.discoveredPads[PAD.toLowerCase()], "run 2 must carry the pad forward for run 3");
  });
});

// ------------------------------------------------- the IN_KIND stranding trap --

/**
 * §10.5's proposed funding fix works in QUOTE and DESTROYS THE MONEY in IN_KIND.
 * Both contracts are frozen, so the keeper's only available move is to see the
 * trap and refuse to spring it.
 *
 * 🔴 THE MOCK BELOW IS DERIVED FROM THE COMPILED ARTIFACT, NOT WRITTEN BY HAND,
 * AND THAT IS THE POINT OF THIS BLOCK.
 *
 * These tests were green for the whole life of the defect they exist to catch.
 * The probe sent `rewardMode()`; `ArgusV4RewardTracker` has no such function.
 * The tests passed anyway because the hand-written fake answered `rewardMode()`
 * on the creator address - so the suite exercised the refusal against a contract
 * that does not exist, while a real tracker fell through the branch that does
 * NOT refuse. A mock that answers a selector its subject does not have is not a
 * weak test; it is a false witness, and it vouched for a dead instrument through
 * one prover, one mutation and one review.
 *
 * So `contractFake("ArgusV4RewardTracker", ...)` reads
 * `out/ArgusV4RewardTracker.sol/…json` and refuses at CONSTRUCTION to answer a
 * selector the real contract does not declare, and refuses at ANSWER TIME to
 * turn one into a revert - it raises a NAMED FAILURE carrying the contract and
 * the selector instead. The named failure is the part that changed in this
 * round: a revert is what the chain does, but it is also exactly the ambiguity
 * the defect lived in, and a test double is allowed to be louder than the chain.
 *
 * That the chain reverts at all rests on one artifact fact `contractFake`
 * asserts for every subject: the ABI carries no `fallback`, so an unknown
 * selector has nowhere to land.
 */
describe("the IN_KIND stranding trap", () => {
  const LOCKER = "0x1cc0000000000000000000000000000000000001";
  const TRACKER = "0x4444444444444444444444444444444444444444";
  const EOA = "0xeeee000000000000000000000000000000000001";
  const PLAIN = "0xc0de000000000000000000000000000000000001";
  const HALF = "0xbabe000000000000000000000000000000000001";

  const REVERT = {error: {code: 3, message: "execution reverted", data: "0x"}};

  /**
   * The chain under test. `creator` is the locker's creator slot; `shape` says
   * what sort of thing sits there.
   *
   *   "tracker" - BOUND to `ArgusV4RewardTracker`. A selector the compiled
   *               contract does not declare - `rewardMode()` above all - is a
   *               NAMED FAILURE, not a revert, so a probe that cannot be made
   *               can no longer pass for a contract that answered no.
   *   "plain"   - a contract that is not a tracker: reverts on both getters
   *   "half"    - answers `mode()` and nothing else. The two-sidedness control:
   *               refusing this one would brick a healthy launch
   *   "eoa"     - no code at all
   *
   * 🔴 THE LOCKER SIDE IS NOW BOUND TOO. Before this round only the creator
   * side was, so `creator()` and `claimableNative18()` were still hand-written
   * against `ArgusV4FeeLocker` and nothing checked them - half a fix wearing the
   * whole fix's comment.
   *
   * The three non-tracker shapes are DELIBERATELY unbound and each says why:
   * they stand in for contracts that are not ours, which is the entire content
   * of the controls they serve. Binding them to an artifact would assert the
   * opposite of what they exist to show.
   */
  const routeChain = (creator, mode, shape) => {
    const locker = contractFake("route-locker", "ArgusV4FeeLocker", LOCKER, {
      answers: {
        [SEL.creator]: {result: ret(aWord(creator))},
        [SEL.claimableNative18]: {result: ret(w(7n * 10n ** 18n))},
      },
      // 🔴 A DELIBERATE CAPABILITY PROBE, and the artifact check runs the other
      // way here: this asserts the frozen locker genuinely LACKS claim(address).
      // `probeClaimRoute` reads the empty revert as "this predates the
      // permissionless claim", and that reading is only sound while the
      // contract has no fallback to swallow the call. It has a receive(), which
      // matches empty calldata only, and no fallback - so a selector it does
      // not declare reverts with no data. The day a locker grows a fallback,
      // this fake breaks and tells somebody.
      reverts: [SEL.claimFor],
    });

    let slot;
    if (shape === "tracker") {
      slot = contractFake("route-tracker", "ArgusV4RewardTracker", creator, {
        answers: {
          [SEL.trackerMode]: {result: ret(w(mode))},
          [SEL.payoutAsset]: {result: ret(aWord(TRACKER))},
        },
      });
    } else if (shape === "half") {
      slot = unboundFake(
        "route-half",
        creator,
        "an arbitrary contract that answers mode() and nothing else; no contract in src/ has that shape and that is the point",
        (data) => (data.slice(0, 10) === SEL.trackerMode ? {result: ret(w(mode))} : REVERT)
      );
    } else if (shape === "eoa") {
      slot = noCodeAt("route-eoa", creator);
    } else {
      slot = unboundFake(
        "route-plain",
        creator,
        "an arbitrary contract creator - a multisig, a treasury, a splitter - that is not a reward tracker",
        () => REVERT
      );
    }
    return chainOf([locker, slot]);
  };

  // --- the mock's own honesty, checked against the artifact -----------------

  /**
   * THE CONTROL THAT WOULD HAVE CAUGHT THE DEFECT, AND THE ONE THIS BLOCK
   * LACKED. It asserts the shape of the real contract rather than of the fake:
   * the tracker answers `mode()` and `payoutAsset()` and does NOT answer
   * `rewardMode()`. If the tracker ever grows a `rewardMode()`, this fails and
   * says so instead of the probe quietly starting to work for a new reason.
   */
  it("probes a getter the real tracker actually has", () => {
    const abi = contractAbi("ArgusV4RewardTracker");
    const fns = new Set(abi.filter((e) => e.type === "function").map((e) => e.name));

    assert.ok(fns.has("mode"), "ArgusV4RewardTracker must declare mode()");
    assert.ok(fns.has("payoutAsset"), "ArgusV4RewardTracker must declare payoutAsset()");
    assert.ok(!fns.has("rewardMode"), "the tracker has grown a rewardMode(); this probe's premise has changed");

    const answerable = surfaceOf("ArgusV4RewardTracker").sels;
    assert.ok(answerable.has(SEL.trackerMode), "the probe must send a selector the tracker answers");
    assert.ok(!answerable.has(SEL.rewardMode), "rewardMode() is the TOKEN's getter and the tracker cannot answer it");
    // And the other half of the same fact, from the token's side: `rewardMode()`
    // is real, it just lives somewhere else. An absence is only a finding if the
    // measurement could have detected a presence.
    assert.ok(
      surfaceOf("ArgusV4LaunchToken").sels.has(SEL.rewardMode),
      "rewardMode() must exist on ArgusV4LaunchToken, or this is not a misdirected probe but a dead selector"
    );
    assert.notEqual(SEL.trackerMode, SEL.rewardMode, "two different getters, two different selectors");

    // And the reason an unanswerable selector is a REVERT rather than empty
    // success, which is what makes the fake above faithful.
    assert.ok(
      !abi.some((e) => e.type === "fallback"),
      "the tracker has gained a fallback(); an unknown selector no longer reverts and this fake is now wrong"
    );
  });

  // --- the refusal, and every control that keeps it honest ------------------

  /** KILLED BY: `M21-in-kind-creator-does-not-strand`, `M26-probe-the-tokens-getter`. */
  it("sees an IN_KIND reward tracker sitting in a locker's creator slot", async () => {
    // The transport is held rather than passed inline, because what this test
    // has to prove is not only the verdict but that the keeper ASKED for it.
    const rpc = fakeRpc(routeChain(TRACKER, 2, "tracker"));
    const r = await inspectCreatorRoute(rpc, {locker: LOCKER, kind: "v4", symbol: "KEEP"});
    assert.equal(r.strands, true, "an IN_KIND tracker as creator MUST be flagged as stranding");

    // 🔴 THE ASSERTION THAT MAKES THIS A TEST OF A PROBE RATHER THAN OF A
    // CONSTANT. `M57-claim-probe-never-asks` hardcodes the old generation, and
    // every other assertion in this test passes under it, because "predates
    // claim(address)" is exactly what the hardcoded answer says. The only thing
    // that separates measuring from assuming is whether the call went out.
    const probed = rpc.sent.some(
      (c) => c.method === "eth_call" && String(c.params?.[0]?.data ?? "").startsWith(SEL.claimFor)
    );
    assert.ok(probed, "the keeper must ASK the chain whether claim(address) exists, not assume it does not");
    assert.equal(r.ok, false, "and it must be a problem, so the run exits non-zero");
    assert.equal(r.route, "tracker-in-kind");
    // The refusal has to NAME the reason. An operator reading `strands: true`
    // with no sentence beside it cannot make the call §9.6 leaves to them.
    assert.match(r.why, /IN_KIND REWARD TRACKER/);
    assert.match(r.why, /CANNOT BE DELIVERED/);
    assert.match(r.why, /will NOT crank collect\(\)/);
    assert.equal(r.parkedNative18, 7n * 10n ** 18n, "the amount already stranded must be reported, not just the risk");

    // 🔴 THE REFUSAL NOW HAS TO NAME WHICH GENERATION IT MEASURED, because the
    // sentence it used to carry - "claim() pays msg.sender and the tracker
    // cannot call it" - was a claim about deployed bytecode that nothing
    // checked. It happened to be true of every splitter alive when it was
    // written. This asserts the probe RAN and reported the old shape, rather
    // than the refusal being reached by assumption.
    assert.equal(r.claimSelector, "claim()", "the refusal must say which claim it found, not assume one");
    assert.equal(r.claimable, false);
    assert.match(r.why, /predates claim\(address\)/);
  });

  /** 🔴 THE TEST THAT TURNS ITSELF ON, and it is written this way because the
   *  fake refuses to answer a selector the compiled contract does not declare.
   *
   *  `claim(address)` is on `ArgusV4HookedSplitter` in PR #44 and on NOTHING
   *  else. `ArgusV4FeeLocker` - the creator subject on the hookless v4 line -
   *  does not have it and is not getting it, so the stranding trap survives
   *  there whatever #44 does. That asymmetry is the finding, and this asserts
   *  it rather than describing it.
   *
   *  So the assertion follows the ARTIFACT. While the splitter lacks the
   *  function, this pins the honest fact that the probe reports the old
   *  generation. The day #44 lands and `forge build` runs, the same test
   *  switches to demanding crank-and-claim, with no edit. A test that had to be
   *  remembered on merge day is a test that will not be. */
  it("follows the shipped splitter: refuses while claim(address) is absent, claims once it lands", () => {
    const splitterAbi = contractAbi("ArgusV4HookedSplitter");
    const hasClaimFor = splitterAbi.some(
      (e) => e.type === "function" && e.name === "claim" && e.inputs.length === 1 && e.inputs[0].type === "address"
    );
    const lockerAbi = contractAbi("ArgusV4FeeLocker");
    const lockerHasClaimFor = lockerAbi.some(
      (e) => e.type === "function" && e.name === "claim" && e.inputs.length === 1 && e.inputs[0].type === "address"
    );

    // 🔴 THE ASYMMETRY IS ASSERTED, NOT ASSUMED. If the locker ever grows
    // claim(address) this fails, and it should: the hookless line's refusal
    // would then be wrong for the same reason the hooked one's was.
    assert.equal(
      lockerHasClaimFor,
      false,
      "ArgusV4FeeLocker gained claim(address): the hookless line's stranding refusal now needs the same probe"
    );

    if (!hasClaimFor) {
      // Today. The keeper must reach the refusal by MEASURING the old shape.
      assert.ok(
        splitterAbi.some((e) => e.type === "function" && e.name === "claim" && e.inputs.length === 0),
        "the splitter carries neither claim() nor claim(address): the keeper has no payout route to reason about at all"
      );
      return;
    }

    // After PR #44. The probe finds the function, so the plan must crank and
    // claim rather than refuse, and it must name who it is claiming for.
    assert.ok(
      !splitterAbi.some((e) => e.type === "function" && e.name === "claim" && e.inputs.length === 0),
      "both claim() and claim(address) are declared: PR #44 REPLACES the first, and two live payout selectors " +
        "means probeClaimRoute's one-or-the-other reasoning no longer holds"
    );
  });

  /** THE POSITIVE CONTROL. A QUOTE tracker in the same slot is the fix WORKING,
   *  and must not be refused - otherwise the guard has only learned to say no. */
  it("does NOT refuse a QUOTE tracker in the same slot", async () => {
    const r = await inspectCreatorRoute(fakeRpc(routeChain(TRACKER, 1, "tracker")), {locker: LOCKER, kind: "v4", symbol: "KEEP"});
    assert.equal(r.strands, false);
    assert.equal(r.ok, true);
    assert.equal(r.route, "tracker-quote");
  });

  /** THE SECOND CONTROL. The common case - an EOA creator - must be cheap and silent. */
  it("calls an ordinary EOA creator an ordinary EOA creator", async () => {
    const r = await inspectCreatorRoute(fakeRpc(routeChain(EOA, 0, "eoa")), {locker: LOCKER, kind: "v4", symbol: "KEEP"});
    assert.equal(r.route, "eoa");
    assert.equal(r.strands, false);
    assert.equal(r.ok, true);
  });

  /**
   * THE THIRD CONTROL, AND THE ONE THE OLD BLOCK DID NOT HAVE. A healthy
   * creator that is a CONTRACT - a multisig, a treasury, a splitter - must be
   * cranked, not refused. Without this, "refuses an IN_KIND tracker" is equally
   * consistent with "refuses anything with code", which would stop the keeper
   * on every contract-held launch on the pad.
   */
  it("does NOT refuse an ordinary contract creator", async () => {
    const r = await inspectCreatorRoute(fakeRpc(routeChain(PLAIN, 0, "plain")), {locker: LOCKER, kind: "v4", symbol: "KEEP"});
    assert.equal(r.route, "contract");
    assert.equal(r.strands, false);
    assert.equal(r.ok, true, "a contract creator that is not a tracker must not stop the crank");
    assert.match(r.why, /is not a reward tracker/);
    assert.match(r.why, /mode\(\) does not answer/);
  });

  /** THE FOURTH CONTROL: two-sidedness, which is 151 bytes of the Solidity gate
   *  §6.3 priced and is free here. A contract answering ONLY `mode()` is not a
   *  tracker, and refusing it would brick a legitimate launch. */
  it("does NOT refuse a contract that answers only one of the two getters", async () => {
    const r = await inspectCreatorRoute(fakeRpc(routeChain(HALF, 2, "half")), {locker: LOCKER, kind: "v4", symbol: "KEEP"});
    assert.equal(r.route, "contract", "a half-answering contract is not a tracker");
    assert.equal(r.strands, false);
    assert.equal(r.ok, true);
    assert.match(r.why, /payoutAsset\(\) does not answer/);
  });

  /** The refusal must reach the DECISION, not merely the report. */
  it("refuses to plan a collect against a stranding route", async () => {
    const harvestingLocker = () => {
      const r = fakeRpc(
        chainOf([
          contractFake("collect-locker", "ArgusV4FeeLocker", LOCKER, {
            answers: {
              [SEL.quoteIsToken0]: {result: ret(w(1))},
              [SEL.collect]: {result: ret(w(500n * 10n ** 6n), w(0))},
            },
          }),
        ])
      );
      r.estimateGas = async () => ({ok: true, gas: 200_000n});
      return r;
    };

    const rpc = harvestingLocker();
    const launch = {locker: LOCKER, kind: "v4", symbol: "KEEP", token: "0xtoken"};
    const ctx = {gasPriceWei: 40n * 10n ** 9n, maxIdleSeconds: 21600, gasBudgetMultiple: 100n};

    const refused = await planCollect(rpc, launch, {...ctx, creatorRoute: {strands: true, route: "tracker-in-kind", why: "stranded"}});
    assert.equal(refused.act, false, "a harvest 2500x its gas cost must STILL be refused when it strands");
    assert.equal(refused.ok, false);

    // The control: identical harvest, non-stranding route, and it cranks.
    const allowed = await planCollect(harvestingLocker(), launch, {
      ...ctx,
      creatorRoute: {strands: false, route: "eoa", why: "eoa"},
    });
    assert.equal(allowed.ok, true);
    assert.equal(allowed.act, true, "the identical harvest on a safe route must still crank");
  });

  /**
   * THE END-TO-END STATEMENT, and the one sentence the old block could not say:
   * drive the WHOLE probe against a fake that answers exactly what the real
   * tracker answers, and show the two verdicts differ ONLY by the mode. Same
   * transport, same shape, same everything - `mode()` returns 2 in one and 1 in
   * the other. If the probe ever again sends a selector the tracker lacks, BOTH
   * fall to "contract" and this fails.
   */
  it("separates IN_KIND from QUOTE on a fake that answers only what the real tracker answers", async () => {
    const inKind = await inspectCreatorRoute(fakeRpc(routeChain(TRACKER, 2, "tracker")), {locker: LOCKER, kind: "v4", symbol: "KEEP"});
    const quote = await inspectCreatorRoute(fakeRpc(routeChain(TRACKER, 1, "tracker")), {locker: LOCKER, kind: "v4", symbol: "KEEP"});

    assert.equal(inKind.creatorIsRewardTracker, true, "the probe did not recognise a real-shaped tracker at all");
    assert.equal(quote.creatorIsRewardTracker, true);
    assert.equal(inKind.creatorRewardMode, 2);
    assert.equal(quote.creatorRewardMode, 1);
    assert.notEqual(inKind.strands, quote.strands, "the verdict must turn on the mode and on nothing else");
  });
});

// --------------------------------------------------- the race, made not-inert --

/**
 * F-7. The pre-send re-simulation checked `recheck.ok` and nothing else. But a
 * `collect()` on an already-harvested position SUCCEEDS and returns `(0,0)`, so
 * for the one crank that genuinely races - and two other keepers race it on this
 * pad today - the guard could never fire.
 */
describe("the race", () => {
  const LOCKER = "0x1cc0000000000000000000000000000000000001";
  const COST = 200_000n * 40n * 10n ** 9n;

  /** KILLED BY: `M22-recheck-reads-only-ok`. */
  it("sees a lost collect race, which an ok-only recheck cannot", () => {
    const action = {action: "collect", quoteIsToken0: true, cost: COST, locker: LOCKER};
    // A harvested position: succeeds, returns (0,0). `ok` is TRUE here.
    const lost = recheckVerdict(action, {ok: true, ret: ret(w(0), w(0))});
    assert.equal(lost.send, false, "an ok-only recheck sends this; that is the defect");
    assert.match(lost.why, /another keeper harvested/);

    // The control: still worth taking, and it goes.
    const won = recheckVerdict(action, {ok: true, ret: ret(w(500n * 10n ** 6n), w(0))});
    assert.equal(won.send, true);
  });

  /**
   * TWO INSTANCES, ONE LOCKER, ONE SHARED CHAIN. Instance A's send flips the
   * position to harvested; instance B then re-simulates and must decline. This
   * is the shape the fix exists for and it is driven end to end - the send is
   * injected, so NOTHING is broadcast on any network.
   */
  it("two keepers against the same locker: the loser declines instead of burning gas", async () => {
    let harvested = false;
    const shared = {
      calls: 0,
      async call() {
        return harvested
          ? {ok: true, ret: ret(w(0), w(0))}
          : {ok: true, ret: ret(w(500n * 10n ** 6n), w(0))};
      },
    };
    const plannedByBoth = () => ({
      action: "collect",
      ok: true,
      act: true,
      locker: LOCKER,
      quoteIsToken0: true,
      cost: COST,
      calldata: SEL.collect,
    });
    const sends = [];
    const fakeSend = ({to}) => {
      harvested = true; // the winner's transaction lands
      sends.push(to);
      return {transactionHash: "0xwinner", gasUsed: "266263", logs: []};
    };

    const problemsA = [];
    const a = plannedByBoth();
    await broadcast({actions: [a], rpc: shared, url: "http://x", rpcEnvName: "R", flags: {real: [], shown: []}, quiet: true, problems: problemsA, send: fakeSend});

    const problemsB = [];
    const b = plannedByBoth();
    await broadcast({actions: [b], rpc: shared, url: "http://x", rpcEnvName: "R", flags: {real: [], shown: []}, quiet: true, problems: problemsB, send: fakeSend});

    assert.equal(a.receipts.length, 1, "instance A should have sent");
    assert.equal(b.receipts.length, 0, "INSTANCE B BROADCAST A CRANK THAT WOULD HARVEST NOTHING");
    assert.equal(sends.length, 1, "exactly one transaction between two instances");
    assert.match(b.skipped[0], /another keeper harvested/);
  });

  /** `syncDeposit()` is the ONLY one of the three that reverts on a lost race,
   *  and that revert is ordinary rather than a fault. */
  it("treats a lost syncDeposit race as ordinary and any other revert as a problem", () => {
    const action = {action: "syncDeposit", tracker: "0x44"};
    const raced = recheckVerdict(action, {ok: false, data: NOTHING_DEPOSITED, err: "execution reverted"});
    assert.equal(raced.send, false);
    assert.equal(raced.problem, undefined, "losing this race is not a fault");

    const broken = recheckVerdict(action, {ok: false, data: "0xdeadbeef", err: "execution reverted"});
    assert.equal(broken.send, false);
    assert.ok(broken.problem, "an unexpected revert here MUST be a problem");
  });

  /**
   * F-14. A `distribute` that pays nobody used to be indistinguishable from one
   * that paid everybody: `paidCount` is a return value, a receipt does not carry
   * one, and `TOPIC.paid`/`TOPIC.payFailed` were declared and referenced nowhere.
   *
   * KILLED BY: `M23-a-receipt-is-proof-of-payment`.
   */
  it("reads Paid/PayFailed off the receipt instead of trusting status 1", () => {
    const {TOPIC} = require_topics();
    const action = {action: "distribute"};
    const paidNobody = receiptOutcome(action, {logs: []});
    assert.equal(paidNobody.problem, true, "a batch that emitted nothing must be a problem");
    assert.match(paidNobody.why, /paid NOBODY/);

    const allParked = receiptOutcome(action, {logs: [{topics: [TOPIC.payFailed]}, {topics: [TOPIC.payFailed]}]});
    assert.equal(allParked.problem, true);
    assert.match(allParked.why, /PARKED/);

    const paid = receiptOutcome(action, {logs: [{topics: [TOPIC.paid]}, {topics: [TOPIC.paid]}]});
    assert.equal(paid.problem, undefined);
    assert.equal(paid.paid, 2);

    // A receipt with NO logs array at all: unknown, and it says so rather than 0.
    const unknown = receiptOutcome(action, {});
    assert.equal(unknown.paid, null);
    assert.match(unknown.why, /UNKNOWN/);
  });

  /**
   * F-15. The recheck sat outside any try/catch and `saveJson`/`printReport` are
   * downstream of the loop, so a transport death there unwound the run and lost
   * the receipts of everything already broadcast.
   */
  it("survives an RPC death mid-loop and keeps the record of what it already sent", async () => {
    let n = 0;
    const dying = {
      async call() {
        n++;
        if (n === 1) return {ok: true, ret: ret(w(500n * 10n ** 6n), w(0))};
        throw new Error("transport failed after 5 attempts");
      },
    };
    const actions = [
      {action: "collect", ok: true, act: true, locker: "0xa", quoteIsToken0: true, cost: 0n, calldata: SEL.collect},
      {action: "collect", ok: true, act: true, locker: "0xb", quoteIsToken0: true, cost: 0n, calldata: SEL.collect},
    ];
    const problems = [];
    await broadcast({
      actions, rpc: dying, url: "http://x", rpcEnvName: "R", flags: {real: [], shown: []}, quiet: true, problems,
      send: () => ({transactionHash: "0xsent", gasUsed: "1", logs: []}),
    });
    assert.equal(actions[0].receipts.length, 1, "the first send's receipt was lost");
    assert.equal(actions[1].receipts.length, 0);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /1 transaction\(s\) earlier in this run WERE sent/);
  });
});

// ------------------------------------------------- F-9: the IN_KIND bound --

describe("the IN_KIND batch bound", () => {
  /**
   * 🔴 SIZING AND PRICING ARE DIFFERENT QUESTIONS. `ARC_KEEPER_REPORT.md` §3
   * claimed the per-holder cost is "genuinely bounded, which is why 200 is safe
   * rather than merely observed-safe". True for QUOTE, whose payout asset is a
   * precompile. FALSE for IN_KIND, whose payout asset is the launch token: its
   * `_update` runs two `SHARE_SYNC_GAS`-capped share updates, so the structural
   * ceiling is 290,609 gas a holder - MEASURED in
   * `test/fork/KeeperInKindBound.t.sol` against a tracker that burns everything
   * it is given - and 200 of those need 58,151,360 against a 30,000,000 block.
   *
   * KILLED BY: `M24-in-kind-sizes-on-the-observation`.
   */
  it("sizes an IN_KIND batch on the bound and a QUOTE batch on MAX_BATCH", () => {
    const quote = batchPlan({
      holderCount: 1000,
      perHolderGas: perHolderGasV4("QUOTE", true),
      sizingGas: perHolderSizingGasV4("QUOTE", true),
      fixedGas: GAS.v4.distributeFixedFork,
    });
    assert.equal(quote.size, 200, "QUOTE is bound-safe at MAX_BATCH and must stay there");
    assert.equal(quote.binding, "contract MAX_BATCH");
    assert.equal(quote.sizedOnABound, false);

    const inKind = batchPlan({
      holderCount: 1000,
      perHolderGas: perHolderGasV4("IN_KIND"),
      sizingGas: perHolderSizingGasV4("IN_KIND"),
      fixedGas: GAS.v4.distributeFixedFork,
    });
    assert.equal(inKind.sizedOnABound, true);
    assert.ok(inKind.size < 200, "IN_KIND MUST NOT be batched at 200");
    assert.equal(inKind.size, 61, "the 60% courtesy budget binds first for IN_KIND");
    assert.equal(inKind.byChain, 103, "and even the chain would take only 103");
    assert.equal(inKind.maxBatchFits, false, "200 IN_KIND payouts do not fit an Arc block under the bound");
    assert.ok(inKind.maxBatchGas > 30_000_000n);
  });

  /** The bound must be ABOVE the observation, or it is not a bound. */
  it("keeps the observed cost as the price and the ceiling as the size", () => {
    assert.ok(perHolderSizingGasV4("IN_KIND") > perHolderGasV4("IN_KIND"));
    assert.equal(perHolderSizingGasV4("QUOTE", true), perHolderGasV4("QUOTE", true));
  });
});

// ----------------------------------------------------- maxIdle, derived --

describe("the creator-facing floor, in units a creator can act on", () => {
  /**
   * 🔴 THE 1,000x ERROR, AND THE UNIT CONFUSION THAT PRODUCED IT.
   * `ARC_KEEPER_REPORT.md` §4.4 glossed `10*C*supply/R` = 2.49e23 base units as
   * "249 million tokens". It is 248,568 tokens: a 1e27-base-unit supply at 18
   * decimals is ONE BILLION whole tokens, and 0.0249% of a billion is a quarter
   * of a million, not a quarter of a billion. The sentence also contradicted the
   * report's own table three paragraphs above it, which gives 2.49e5.
   *
   * A creator following it literally would set 2.49e26 base units - 24.9% OF
   * SUPPLY - and `MAX_MINIMUM_SHARE_BPS` would silently clamp them back to 10
   * bps, which is exactly why nobody would notice.
   */
  it("reports the floor in base units AND in whole tokens, which are 1e18 apart", () => {
    const C = 62_142n * 40n * 10n ** 9n; // v4 QUOTE, warm recipient, 40 gwei
    const g = minimumShareGuidance({
      potPerCrankUnits: 100n * 10n ** 18n,
      payoutCostUnits: C,
      totalSupply: 10n ** 27n,
      margin: 10,
    });
    assert.equal(g.reachable, true);
    assert.equal(g.floorTokens, 248_568_000_000_000_000_000_000n, "the formula's output is BASE UNITS");
    assert.equal(g.floorWholeTokens, 248_568, "and it is 248,568 whole tokens, not 249 million");
    assert.equal(g.shareFractionPpm, 248, "248 ppm = 0.0249% of supply");
  });

  /** A floor under 1 bps reported as `0` bps reads to a creator as "no floor at
   *  all" - the opposite of the truth. Every REACHABLE floor is under the 10 bps
   *  cap by definition, so sub-bps is the normal case, not an edge one. */
  it("does not truncate a sub-bps floor to zero", () => {
    const C = 62_142n * 40n * 10n ** 9n;
    const g = minimumShareGuidance({
      potPerCrankUnits: 575_856_000_000_000_000_000n, // the worked example: $575.86/crank
      payoutCostUnits: C,
      totalSupply: 10n ** 27n,
      margin: 10,
    });
    assert.equal(g.reachable, true);
    assert.equal(g.shareFractionBps, 0, "bps truncates, which is why it cannot be the only unit offered");
    assert.equal(g.shareFractionPpm, 43, "43 ppm = 0.0043% of supply, and it is NOT zero");
    assert.equal(g.floorWholeTokens, 43_164);
  });
});

describe("maxIdle, derived rather than admitted", () => {
  /**
   * The band in which `--max-idle` decides anything: `[2C, 100C)`, which divided
   * by the idle window is a statement about the launch's ACCRUAL RATE. At the
   * measured live v3 collect cost and 6h, that is $0.002788-$0.139402/hour at 40
   * gwei. Both live Arc launches are 58x and 191x above it.
   *
   * KILLED BY: `M25-max-idle-band-ignores-the-multiple`.
   */
  it("computes the band, and says a live launch sits above it", () => {
    const b = maxIdleBand({
      gasEstimate: 209_103n,
      gasPriceWei: 40n * 10n ** 9n,
      maxIdleSeconds: 21_600,
      accrualPerHourNative18: 8_060_000_000_000_000_000n, // 8.06 USDC/h, measured on ARGUS
    });
    assert.equal(usdc(b.lo), "0.016728");
    assert.equal(usdc(b.hi), "0.836412");
    assert.equal(usdc(b.accrualLo), "0.002788");
    assert.equal(usdc(b.accrualHi), "0.139402");
    assert.equal(b.decides, false, "maxIdle is inert on a launch this productive");
    assert.ok(b.multipleAboveBand > 50);
    // The cost of the product decision, bounded.
    assert.equal(b.maxStaleCranksPerDay, 4);
    assert.equal(usdc(b.maxStaleCostPerDay), "0.033456");
  });

  /** THE CONTROL: a near-dead pad IS inside the band, so the band is not vacuous. */
  it("says a near-dead pad is inside the band", () => {
    const b = maxIdleBand({
      gasEstimate: 209_103n,
      gasPriceWei: 40n * 10n ** 9n,
      maxIdleSeconds: 21_600,
      accrualPerHourNative18: 50_000_000_000_000_000n, // $0.05/h
    });
    assert.equal(b.decides, true, "the band must be reachable, or it explains nothing");
    assert.equal(b.multipleAboveBand, null, "a launch inside the band is not 'above' it by 0");
  });

  /** The accrual rate is measured off the locker's own history, and it refuses
   *  to invent one from a single log. */
  it("refuses to derive an accrual rate from one harvest", () => {
    assert.equal(accrualPerHour([], true), null);
    assert.equal(accrualPerHour([{blockNumber: "0x1", data: ret(w(1), w(0))}], true), null);
    const two = accrualPerHour(
      [
        {blockNumber: "0x0", data: ret(w(999n * 10n ** 6n), w(0))}, // EXCLUDED: accrued before the window
        {blockNumber: "0x" + (7_115n).toString(16), data: ret(w(10n ** 6n), w(0))},
      ],
      true
    );
    // 7,115 blocks x 0.506s = 3,600.19s = 1.0000528 h, so 1 USDC of harvest is
    // 0.999947 USDC/hour. The 999 USDC in the FIRST log is excluded: it accrued
    // over a span whose start is outside the window, and counting it would
    // attribute an unknown period's fees to a known one.
    assert.equal(usdc(two), "0.999947");
  });
});

describe("keeper entry point", () => {
  /**
   * Importing the CLI must not run it. `wallets.mjs` elsewhere in this
   * repository did NOT guard its entry point until a test suite existed, and the
   * first import in that suite ran the tool.
   */
  it("imports without reaching the network", async () => {
    const before = process.env.ARC_RPC_URL;
    delete process.env.ARC_RPC_URL;
    const m = await import("./keeper.mjs");
    assert.equal(typeof m.parseArgs, "function");
    if (before !== undefined) process.env.ARC_RPC_URL = before;
  });

  it("parses the flags that decide whether anything is sent", async () => {
    const {parseArgs} = await import("./keeper.mjs");
    assert.equal(parseArgs([]).send, false);
    assert.equal(parseArgs(["--send"]).send, true);
    assert.equal(parseArgs(["--key", "MY_VAR"]).keyEnv, "MY_VAR");
    assert.equal(parseArgs(["--gas-budget", "250"]).gasBudgetMultiple, 250n);
    assert.deepEqual(parseArgs(["--nope"]), {bad: "--nope"});
  });
});

// --------------------------------------------------- the roster, measured --

/**
 * WHY THIS BLOCK IS LAST AND WHY IT ASSERTS AN EXACT SET.
 *
 * The finding that produced this round put the number of hand-written RPC
 * routers at fifteen. Nothing in the tree could confirm or refute that: the
 * number came from reading the file, the file has no roster, and one grep of it
 * returns seven. A count nobody can reproduce drifts, and a count that drifts
 * silently is how a fake ends up standing in for a contract nobody checked.
 *
 * So every double registers itself, this asserts the whole inventory, and adding
 * one without listing it here fails. The set is deliberately spelled out rather
 * than counted: a number tells you something changed, a set tells you what.
 *
 * `ROUTERS` fills as the tests above run, which is why this must stay at the
 * bottom of the file - `node --test` runs a file's suites in source order.
 */
// ------------------------------------------------- the third line, hooked --

/**
 * THE HOOKED LINE IS A THIRD LINE AND NOT A VARIANT OF THE SECOND.
 *
 * `ArgusV4HookedPortal` answers `poolManager()` exactly as `ArgusV4Portal` does,
 * so the discriminator that had separated v3 from v4 for this tool's whole life
 * classified it `v4` - and `readLaunch` then refused every token on it, because
 * its `Launch` struct is NINE words against the five a v4 pad must return. That
 * refusal is the CORRECT behaviour of a guard doing its job, and it is also a
 * keeper that cannot read the only line on this chain that has a tax.
 *
 * 🔴 AND THE OBVIOUS FIX WAS THE DANGEROUS ONE. Adding the string `"v4hooked"`
 * routes every `kind === "v4"` site that was not visited onto its ELSE, and
 * every one of those elses is the v3 path. `lib/lines.mjs` carries that argument
 * in full; the tests below are the half of it that can fail.
 */
describe("the hooked line", () => {
  const PAD = "0xfa6d6ab94d60e460e977efd805d4b7912af607e2";
  const TOKEN = "0xece5ca8bf9220718e5727754026757512212cb3c";
  const LOCKER = "0x52aecd78ce71a40f8ddee8db02b63ae9f6ef62f3";
  const SPLITTER = "0x1be0734cc27e85d4f0edf59d448b591216f212ee";
  // 🔴 THE LOW 14 BITS ARE `0x2044` AND THAT IS NOT DECORATION. `ArgusV4TaxHook`'s
  // constructor asserts its own address carries the mined permission bits, so no
  // launch can exist behind a hook without them - and `readLaunch` now bounds the
  // decode on exactly that. The previous value here ended `0x0888`, which is an
  // address no hook on this chain can have: a fixture that could not exist is a
  // fixture that cannot witness the guard.
  const HOOK = "0xaaaa000000000000000000000000000000002044";
  const TRACKER = "0x4444444444444444444444444444444444444444";
  const HOLDER = "0xb0b0000000000000000000000000000000000001";

  /** The nine words a hooked pad returns, in the struct's own order. */
  const nineWords = ({positionId = 6978n, splitter = SPLITTER, locker = LOCKER} = {}) =>
    ret(
      aWord("0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4"), // 0 creator
      w(403400), //                                            1 tickStart
      w(1), //                                                 2 tokenIsToken0
      aWord(locker), //                                        3 locker
      aWord(HOOK), //                                          4 hook
      aWord(splitter), //                                      5 splitter
      w(300), //                                               6 buyTaxBps
      w(500), //                                               7 sellTaxBps
      w(positionId) //                                         8 positionId
    );

  // --- the offsets, pinned to the compiled ABI rather than to a comment -----

  /**
   * 🔴 THE ANSWER TO "DO NOT HARDCODE 8". The hooked struct was EIGHT words for
   * about an hour on 2026-09-07, carrying a single `taxBps`, before the buy and
   * sell legs were split and it became nine. A keeper pinned to a number in a
   * comment would have read `positionId` out of `sellTaxBps` and reported it as
   * a position, with `ok: true`.
   *
   * So the table is not merely pinned to a width - every offset it names is
   * checked against the ARTIFACT'S OUTPUT NAME at that index, for all three
   * lines. The next struct change is then a named red test at build time rather
   * than a wrong number at run time. A `null` offset asserts nothing, because
   * `null` here means "this keeper does not read that field", which is a
   * different fact from "the struct does not have it" - v3's `tokenIsToken0`
   * really is at word 3 and really is not read, on purpose (`quoteSide` derives
   * the ordering from the pool instead, and says why).
   *
   * 🔴 AND THERE IS NO `UNPINNABLE` LIST, WHICH IS A CONSEQUENCE OF THE SHAPE
   * TABLE RATHER THAN A RELAXATION. A draft of this merge carried one, because
   * a table with ONE width per line has to excuse the nine-word Portal: it is
   * live on `0x7A17Ab01…` and `src/ArgusV4HookedPortal.sol` is now the ten-word
   * one, so that row had no artifact to pin against. Under `SHAPES` the nine-
   * word layout is not a line at all - it is one of three shapes on the hooked
   * line, carrying its own provenance and its own `witnessed` flag - and the
   * thing being pinned here is `abiPinnedWidth`, the width THIS TREE compiles.
   * Every kind has that, so every kind is pinned and the completeness assertion
   * is `PINNED === KINDS` with nothing excused.
   *
   * KILLED BY: `M28-hooked-struct-offsets-drift`.
   */
  it("pins every line's launch struct offsets to the compiled ABI, by name", () => {
    const PORTAL_OF = {v3: "ArgusPortal", v4: "ArgusV4Portal", v4hooked: "ArgusV4HookedPortal"};
    const FIELD_OF = {
      lockerWord: "locker",
      positionIdWord: "positionId",
      tokenIsToken0Word: "tokenIsToken0",
      bondedWord: "bonded",
      poolWord: "pool",
      processorWord: "processor",
      trackerWord: "tracker",
      hookWord: "hook",
      splitterWord: "splitter",
      buyTaxWord: "buyTaxBps",
      sellTaxWord: "sellTaxBps",
    };

    assert.deepEqual(Object.keys(PORTAL_OF).sort(), [...KINDS].sort(), "a line was added without pinning its struct");

    for (const [kind, ref] of Object.entries(PORTAL_OF)) {
      const fn = contractAbi(ref).find((e) => e.type === "function" && e.name === "launches");
      assert.ok(fn, `${ref} must declare launches(address)`);
      const outs = fn.outputs.map((o) => o.name);
      const L = LINES[kind];

      // 🔴 THIS PINS THE SOURCE, NOT ANY PAD. `abiPinnedWidth` is the width of
      // THIS TREE's compiled Portal; it is not, and must never again become, an
      // expectation about what a deployed Portal returns. Four hooked Portals
      // are live at three different widths and this assertion is true of none
      // of them except by coincidence.
      assert.equal(
        outs.length,
        L.abiPinnedWidth,
        `${ref}.launches returns ${outs.length} words and lines.mjs pins its compiled ABI at ` +
          `${L.abiPinnedWidth}. The struct changed; the shape for that width is now a guess.`
      );
      const S = shape(kind, outs.length);
      assert.ok(S, `${ref} compiles to ${outs.length} words and SHAPES.${kind} has no layout for it`);
      for (const [field, name] of Object.entries(FIELD_OF)) {
        const at = S[field];
        if (at === null) continue;
        assert.equal(
          outs[at],
          name,
          `SHAPES.${kind}[${outs.length}].${field} is word ${at}, where ${ref} has "${outs[at]}" and not "${name}"`
        );
      }
    }

    // The widths this keeper can decode, stated as numbers so a diff on this
    // file shows them moving. FOUR on the hooked line: three live on Arc today,
    // and Portal #6's eleven, which is not deployed. That one is pinned by name
    // in the Portal #6 block below, against a recorded copy of its compiled
    // outputs, because its source is not in this tree to be pinned here.
    assert.deepEqual(LAUNCH_WIDTHS.v4hooked, [8, 9, 10, 11], "three deployed hooked struct widths, and Portal #6's");
    assert.equal(shape("v4hooked", 9).lockerWord, 3);
    assert.equal(shape("v4hooked", 9).positionIdWord, 8, "positionId is LAST on the nine-word shape");
    assert.equal(shape("v4hooked", 10).positionIdWord, 8, "the ten-word shape appends tickBond AFTER positionId");
    assert.equal(shape("v4hooked", 10).tickBondWord, 9);
    assert.equal(shape("v4hooked", 8).positionIdWord, 7, "the eight-word shape has ONE tax leg, so positionId is one earlier");
    assert.equal(shape("v4hooked", 8).buyTaxWord, shape("v4hooked", 8).sellTaxWord,
      "the eight-word struct charges one rate on both sides; both legs must read the same word");
  });

  /**
   * 🔴 THE WIDTH IS A PROPERTY OF THE PORTAL AND THIS IS WHERE THAT IS ASSERTED.
   * Measured on Arc 5042 at head 19,850,639: 8, 9, 9 and 10 across the four live
   * hooked Portals. `lines.mjs` named one of them, so `readLaunch` refused all 17
   * launches on `0xa36c443a` - every launch on the pad that carries 17 of the
   * chain's 20 - and they reached the action planner as 17 problems and 0 plans.
   *
   * KILLED BY: `M45-pad-width-taken-from-the-line`.
   */
  it("decodes a hooked pad at the width the PAD returns, not the width the line pins", async () => {
    // The real values off Arc 5042: pad 0xa36c443a, token 0xA4824D19, at head
    // 19,850,639. Copied here so the fake is this launch and not a plausible one.
    const PADW = "0xa36c443a797771df82533b8b4a86f0affd970862";
    const TOKENW = "0xa4824d1927ccc6b562a2d3bd5f7fbec4ca045629";
    const CREATORW = "0xec57c01609cd12813f473e8cbef0e704b2a9fa62";
    const LOCKERW = "0x0c5a00ac8a885579d3b8ff89fd79e804a55d3f0e";
    const HOOKW = "0xe6d9817363fc91cd15eb0e9ceeba038913e12044";
    const SPLITTERW = "0xfe1373cdb71c8a34ea83d0f01c6fbd6d1bd131eb";
    const TRACKERW = "0x00000000000000000000000000000000000000t1".replace("t1", "11");
    const ZEROA = "0x0000000000000000000000000000000000000000";

    // Ten words, tickBond last. `launches(address(0))` returns the ZERO struct
    // at the same width, which is the whole reason the probe works on a pad with
    // no launches - so the fake answers by ARGUMENT, exactly as the chain does.
    const tenWords = ret(
      aWord(CREATORW), w(405400), w(0), aWord(LOCKERW), aWord(HOOKW), aWord(SPLITTERW),
      w(300), w(300), w(181), w(376400)
    );
    const zeroTen = ret(...Array.from({length: 10}, () => w(0)));
    const rpc = fakeRpc(chainOf([
      contractFake("bondpad", "ArgusV4HookedPortal", PADW, {
        answers: {
          [SEL.launches]: (data) =>
            data.slice(10).toLowerCase() === aWord(ZEROA)
              ? {result: zeroTen}
              : {result: tenWords},
          [SEL.tokenCount]: {result: ret(w(1))},
          // The real 0xa36c443A declares its own width, measured 2026-09-07, and
          // it AGREES with the ten-word return above. `padShape` prefers this
          // over the probe and the two must not be allowed to drift apart in a
          // fixture that claims to be this pad.
          [SEL.launchStructWords]: {result: ret(w(10))},
          // getTokens(uint256,uint256) -> address[] : offset, length, element
          [SEL.getTokens]: {result: ret(w(32), w(1), aWord(TOKENW))},
          // The ceiling `padTaxCeiling` reads off the pad. The real Portal
          // publishes 1000 and this is that number, not a convenient one.
          [SEL.maxTaxBps]: {result: ret(w(1000))},
        },
      }),
      // The launch's own parts, so `readPadLaunches` can complete. Bound to the
      // compiled artifacts, so every selector answered here is one the real
      // contract declares.
      contractFake("bondpad-token", "ArgusV4LaunchToken", TOKENW, {
        answers: {
          [SEL.symbol]: {result: ret(w(32), w(4), Buffer.from("GARC").toString("hex").padEnd(64, "0"))},
          [SEL.decimals]: {result: ret(w(18))},
          [SEL.totalSupply]: {result: ret(w(10n ** 27n))},
          [SEL.rewardTracker]: {result: ret(aWord(TRACKERW))},
          [SEL.rewardMode]: {result: ret(w(1))},
        },
      }),
      contractFake("bondpad-splitter", "ArgusV4HookedSplitter", SPLITTERW, {
        answers: {[SEL.rewardTracker]: {result: ret(aWord(TRACKERW))}},
      }),
      // 🔴 THE TEN-WORD REVISION HAS A HOOK THAT ANSWERS, so `readPadLaunches`
      // asks it - that is `hasHookBond` on this shape, and a fixture for this
      // pad is incomplete without it. The values are the live pad's, measured
      // 2026-09-07: the range is bound and the milestone has not been reached.
      contractFake("bondpad-hook", "ArgusV4TaxHook", HOOKW, {
        answers: {[SEL.bonded]: {result: ret(w(0))}, [SEL.bondBound]: {result: ret(w(1))}},
      }),
    ]));

    const probed = await padLaunchWidth(rpc, PADW);
    assert.equal(probed.ok, true);
    assert.equal(probed.words, 10, "launches(address(0)) must report the pad's own ABI width");

    // 🔴 THROUGH `readPadLaunches`, WHICH IS THE PRODUCTION PATH. Calling
    // `readLaunch` with a hand-passed width would test the decoder while
    // leaving the thing that was actually wrong - where the width comes from -
    // unexercised, and `M45` would survive.
    const padRead = await readPadLaunches(rpc, PADW, "v4hooked");
    assert.equal(padRead.ok, true, `the pad must be readable: ${padRead.why}`);
    assert.equal(padRead.launchWords, 10, "the pad's width must come from the pad");
    assert.equal(padRead.launches.length, 1);
    const L = padRead.launches[0];
    assert.equal(L.ok, true, `a ten-word hooked pad must decode, not refuse: ${L.why}`);
    assert.equal(L.locker, LOCKERW);
    assert.equal(L.hook, HOOKW);
    assert.equal(L.splitter, SPLITTERW);
    assert.equal(L.buyTaxBps, 300);
    assert.equal(L.sellTaxBps, 300);
    assert.equal(L.positionId, 181n, "positionId at word 8, not read out of tickBond");
    assert.equal(L.tickBond, 376400n);
    assert.equal(L.launchWords, 10);

    // ------------------------------------------------------------------
    // 🔴 AND THE SECOND PAD, WHICH IS THE ONE THAT MAKES THIS A MEASUREMENT.
    // ------------------------------------------------------------------
    // Ten happens to be what THIS TREE's Portal compiles to, so a keeper that
    // ignored the pad entirely and used `abiPinnedWidth` would still get the
    // bond pad right - by luck, today, until the next struct change. JOAN's
    // Portal is live at NINE. Two pads of one kind, at two widths, in one
    // assertion is the only shape of test that can tell the two apart.
    const JPAD = "0x7a17ab0106c46c0be30623f3eb7f299cc0058338";
    const JTOKEN = "0x247d016816e4ccbb2f7c4d510843c6a3b1dd8ef7";
    const JLOCKER = "0x1ae36338981ab85027a337e89845336c12d81aeb";
    const JHOOK = "0x586824bff783d6e27122c155295a890f223b2044";
    const JSPLITTER = "0x96192b3f93333d82cecf174b4ea2766fd7f670e3";
    // JOAN's real `tickStart` is NEGATIVE on chain: -402,328 as a two's
    // complement int24 inside a 256-bit word.
    const nineWordsJoan = ret(
      aWord(CREATORW), w((1n << 256n) - 402328n), w(1), aWord(JLOCKER), aWord(JHOOK),
      aWord(JSPLITTER), w(100), w(300), w(180)
    );
    const zeroNine = ret(...Array.from({length: 9}, () => w(0)));
    const jrpc = fakeRpc(chainOf([
      // 🔴 UNBOUND, AND BY LOSS RATHER THAN BY DESIGN. This is the REAL nine-word
      // `ArgusV4HookedPortal` at `0x7A17Ab01…`, which reverts
      // `LAUNCH_STRUCT_WORDS()` - measured 2026-09-07 - and that is the whole
      // reason it is the pad this test needs. Its source is gone from this tree:
      // `src/ArgusV4HookedPortal.sol` is now the ten-word Portal and its
      // artifact DECLARES that selector, so a bound double reverting it would be
      // a false witness by this suite's own rule, in the direction the rule
      // exists to catch. Re-adding the nine-word source as a frozen `legacy/`
      // copy would let this go back to being bound.
      unboundFake(
        "joanpad",
        JPAD,
        "the REAL nine-word ArgusV4HookedPortal (0x7A17Ab01…), which is live with JOAN on it and REVERTS LAUNCH_STRUCT_WORDS(); the in-tree artifact of that name is now the ten-word Portal, which declares it, so a bound double cannot model this pad",
        (data) => {
          const sel = data.slice(0, 10);
          if (sel === SEL.launches) {
            return data.slice(10).toLowerCase() === aWord(ZEROA)
              ? {result: zeroNine}
              : {result: nineWordsJoan};
          }
          if (sel === SEL.tokenCount) return {result: ret(w(1))};
          if (sel === SEL.getTokens) return {result: ret(w(32), w(1), aWord(JTOKEN))};
          if (sel === SEL.maxTaxBps) return {result: ret(w(1000))};
          // Everything else - `LAUNCH_STRUCT_WORDS()` above all - reverts, which
          // is what this Portal does on chain.
          return {error: {code: 3, message: "execution reverted", data: "0x"}};
        }
      ),
      contractFake("joanpad-token", "ArgusV4LaunchToken", JTOKEN, {
        answers: {
          [SEL.symbol]: {result: ret(w(32), w(4), Buffer.from("JOAN").toString("hex").padEnd(64, "0"))},
          [SEL.decimals]: {result: ret(w(18))},
          [SEL.totalSupply]: {result: ret(w(10n ** 27n))},
          [SEL.rewardTracker]: {result: ret(aWord(TRACKERW))},
          [SEL.rewardMode]: {result: ret(w(1))},
        },
      }),
      contractFake("joanpad-splitter", "ArgusV4HookedSplitter", JSPLITTER, {
        answers: {[SEL.rewardTracker]: {result: ret(aWord(TRACKERW))}},
      }),
    ]));

    const jpad = await readPadLaunches(jrpc, JPAD, "v4hooked");
    assert.equal(jpad.ok, true, `the nine-word JOAN pad must be readable: ${jpad.why}`);
    assert.equal(jpad.launchWords, 9, "JOAN's Portal is nine words wide, whatever this tree compiles to");
    const J = jpad.launches[0];
    assert.equal(J.ok, true, `JOAN must decode, not refuse: ${J.why}`);
    assert.equal(J.locker, JLOCKER);
    assert.equal(J.hook, JHOOK);
    assert.equal(J.splitter, JSPLITTER);
    assert.equal(J.buyTaxBps, 100, "JOAN buys at 100 bps");
    assert.equal(J.sellTaxBps, 300, "and sells at 300 - the two legs are separate on this shape");
    assert.equal(J.positionId, 180n, "positionId at word 8 of NINE, not read out of a tickBond that is not there");
    assert.equal(J.tickBond, undefined, "the nine-word shape has no bond tick and must not invent one");
    assert.equal(J.launchWords, 9);

    // The two pads are the same LINE and different WIDTHS, which is the whole
    // claim, stated as an assertion rather than left implicit in the two blocks.
    assert.notEqual(padRead.launchWords, jpad.launchWords);
    assert.equal(padRead.kind, jpad.kind);
  });

  /**
   * 🔴 THE REFUSAL, PROVEN TO FIRE. A width no shape describes must not be
   * decoded at the nearest one. This is the guard that keeps the fix from being
   * a loosening: the old code refused too much, and the failure mode of a bad
   * repair is refusing nothing.
   *
   * KILLED BY: `M46-unknown-width-falls-back-to-the-pinned-shape`.
   */
  it("refuses a pad whose launches() width no shape describes", async () => {
    const PADW = "0x00000000000000000000000000000000000000ab";
    // TWELVE, because eleven stopped being undescribed: it is Portal #6's.
    const twelve = ret(...Array.from({length: 12}, () => w(0)));
    const rpc = fakeRpc(chainOf([
      contractFake("widepad", "ArgusV4HookedPortal", PADW, {
        answers: {
          [SEL.launches]: {result: twelve},
          [SEL.tokenCount]: {result: ret(w(3))},
          // It DECLARES twelve as well as returning twelve, so the refusal below
          // is about the width being undescribed and not about the two sources
          // disagreeing - those are different refusals and this test wants the
          // first one.
          [SEL.launchStructWords]: {result: ret(w(12))},
        },
      }),
    ]));

    const sh = await padShape(rpc, PADW, "v4hooked");
    assert.equal(sh.ok, false, "a twelve-word pad must be refused");
    assert.equal(sh.words, 12, "the refusal must carry the width it saw");
    assert.match(sh.why, /12 words/);
    assert.match(sh.why, /knows 8, 9, 10, 11/, "the refusal must name every width it CAN decode");

    // And the refusal lands on the PAD, so it is stated once rather than once
    // per launch, and no launch is decoded at a guessed layout.
    const pad = await readPadLaunches(rpc, PADW, "v4hooked");
    assert.equal(pad.ok, false);
    assert.equal(pad.launches.length, 0, "not one launch may be decoded at an unknown width");
    assert.match(pad.why, /12 words/);

    // CONTROL: the identical harness at a width that IS described is accepted,
    // so the red above is about the width and not about the fake.
    const okPad = "0x00000000000000000000000000000000000000ac";
    const nine = ret(...Array.from({length: 9}, () => w(0)));
    const rpcOk = fakeRpc(chainOf([
      contractFake("ninepad", "ArgusV4HookedPortal", okPad, {
        answers: {[SEL.launches]: {result: nine}, [SEL.launchStructWords]: {result: ret(w(9))}},
      }),
    ]));
    const shOk = await padShape(rpcOk, okPad, "v4hooked");
    assert.equal(shOk.ok, true, "CONTROL FAILED: a nine-word hooked pad must be accepted");
    assert.equal(shOk.words, 9);
  });

  /**
   * A pad answers ONE width for every key it holds. Two different widths from
   * one pad is not a shape question - both are decodable - it is the pad or the
   * transport doing something this keeper cannot explain.
   *
   * KILLED BY: `M47-per-token-width-not-checked-against-the-pad`.
   */
  it("refuses a token whose width disagrees with the pad's own probe", async () => {
    const PADW = "0x00000000000000000000000000000000000000ad";
    const tenWords = ret(...Array.from({length: 10}, () => w(0)));
    const rpc = fakeRpc(chainOf([
      contractFake("mixedpad", "ArgusV4HookedPortal", PADW, {answers: {[SEL.launches]: {result: tenWords}}}),
    ]));
    // Probed as nine (what the caller believes), answering ten.
    const TOKENW = "0xece5ca8bf9220718e5727754026757512212cb3c";
    const L = await readLaunch(rpc, PADW, "v4hooked", TOKENW, 9);
    assert.equal(L.ok, false, "a token wider than the pad's probe must be refused, not decoded");
    assert.match(L.why, /returned 10 words but launches\(address\(0\)\) on the same pad returned 9/);

    // CONTROL: the same read, with the probe agreeing, decodes.
    const ok = await readLaunch(rpc, PADW, "v4hooked", TOKENW, 10);
    assert.equal(ok.ok, true, "CONTROL FAILED: the ten-word read must succeed when the probe says ten");
  });

  /**
   * The eight-word hooked shape has NO live launch anywhere on Arc, so its
   * layout rests on this repository's history alone. That is disclosed on every
   * row it decodes rather than hidden behind a table that looks equally
   * confident everywhere.
   */
  it("says out loud which struct layouts have never been decoded against a live launch", () => {
    assert.equal(shape("v4hooked", 8).witnessed, false, "0x056B278e has tokenCount 0: nothing to check it against");
    assert.equal(shape("v4hooked", 9).witnessed, true, "JOAN");
    assert.equal(shape("v4hooked", 10).witnessed, true, "0xa36c443a token 0xA4824D19");
    assert.equal(shape("v4", 5).witnessed, false, "ArgusV4Portal has never been deployed");
    assert.equal(shape("v3", 10).witnessed, true);
    for (const k of KINDS) {
      for (const wd of knownWidths(k)) {
        assert.ok(shape(k, wd).source, `SHAPES.${k}[${wd}] must say where its layout came from`);
      }
    }

    // ---------------------------------------------------------------------
    // THE TWO HOOKED REVISIONS SHARE WORDS 0..8, AND THAT IS THE ASSERTION
    // THAT MATTERS MOST HERE. `tickBond` is APPENDED rather than inserted, so a
    // reader who assumed the new word shifted `positionId` would be wrong - and
    // a reader who therefore concluded the two shapes are interchangeable would
    // be wrong in the costlier direction. They are told apart by width and by
    // nothing in the return, which is why `padShape` resolves the width before
    // anything is decoded.
    // ---------------------------------------------------------------------
    for (const f of ["lockerWord", "positionIdWord", "tokenIsToken0Word", "hookWord", "splitterWord", "buyTaxWord", "sellTaxWord"]) {
      assert.equal(
        shape("v4hooked", 10)[f],
        shape("v4hooked", 9)[f],
        `${f} must not move between the nine- and ten-word hooked shapes; tickBond is appended`
      );
    }

    // 🔴 AND `bondedWord` STAYS NULL ON THE TEN-WORD SHAPE, WHICH READS
    // BACKWARDS UNTIL YOU KNOW WHY. Word 9 is `tickBond`, an int24 PRICE;
    // `readLaunch` decodes `bondedWord` as `=== 1n`, so pointing it there would
    // report every token as "not bonded" while looking like a real read. The
    // flag lives on the HOOK, and `hasHookBond` is how it is asked.
    assert.equal(shape("v4hooked", 10).bondedWord, null, "the bond FLAG is not in this struct; word 9 is a tick");

    // 🔴 `hasHookBond` IS A PROPERTY OF THE REVISION, NOT OF THE LINE. All three
    // hooked shapes are one line and they do not agree about it: the milestone
    // arrived with the tenth word, and `0x586824bF…` - the hook behind JOAN on
    // the nine-word pad - REVERTS on `bonded()` while answering `buyTaxBps()`
    // with 100. A flag on the line would have to be true or false for all three
    // at once.
    assert.equal(shape("v4hooked", 10).hasHookBond, true);
    assert.equal(shape("v4hooked", 9).hasHookBond, false, "0x586824bF… reverts on bonded(); that hook predates the feature");
    assert.equal(shape("v4hooked", 8).hasHookBond, false);
    assert.equal(shape("v3", 10).hasHookBond, false);
    assert.equal(shape("v4", 5).hasHookBond, false);
    // The tick and the flag travel together: a shape that reads word 9 as a
    // price is exactly the shape whose hook can be asked whether it got there.
    for (const k of KINDS) {
      for (const wd of knownWidths(k)) {
        assert.equal(
          shape(k, wd).hasHookBond,
          shape(k, wd).tickBondWord !== null,
          `${k}[${wd}]: the milestone PRICE and the milestone FLAG arrived in the same revision`
        );
      }
    }

    // 🔴 THE COLLISION THAT WOULD BE SILENT. The v3 struct is the OTHER ten-word
    // one and it shares not one field meaning with the hooked ten-word shape.
    // Stated here because nothing in either RETURN separates them - `padKind`
    // settles the line from getters, and `decodeBounds` refuses a struct whose
    // words do not mean what the line's words mean.
    assert.ok(knownWidths("v3").includes(10) && knownWidths("v4hooked").includes(10), "both lines have a ten-word shape");
    assert.notEqual(
      shape("v3", 10).lockerWord,
      shape("v4hooked", 10).lockerWord,
      "and the locker is at 8 on one, 3 on the other"
    );
  });

  // --- the table refuses what it does not know ------------------------------

  /**
   * KILLED BY: `M29-unknown-line-defaults-to-v3`, which is the shape every one
   * of the nine `kind === "v4"` comparisons had: an else that is the v3 path.
   */
  it("throws on a line it does not know rather than defaulting to one it does", () => {
    assert.throws(() => line("v5"), /unknown pad line "v5"/);
    assert.throws(() => line(undefined), /unknown pad line/);
    // The control: every kind it DOES know answers, and answers differently.
    for (const k of KINDS) assert.equal(line(k).kind, k);
    assert.notEqual(line("v4").owedSel, line("v3").owedSel);
    assert.equal(line("v4hooked").owedSel, line("v4").owedSel, "the hooked tracker IS the v4 tracker");
  });

  // --- the discriminator ----------------------------------------------------

  /**
   * KILLED BY: `M30-v4-lines-not-separated`, which drops the second probe and
   * calls every v4 pad `v4` - the state this engagement started in.
   */
  it("separates the two v4 lines, in both directions", async () => {
    const hooked = fakeRpc(
      chainOf([
        contractFake("padkind-v4bond", "ArgusV4HookedPortal", PAD, {
          answers: {
            [SEL.tokenCount]: {result: ret(w(1))},
            [SEL.poolManager]: {result: ret(aWord("0x8366a39cc670b4001a1121b8f6a443a643e40951"))},
            [SEL.splitterImpl]: {result: ret(aWord(SPLITTER))},
            // The compiled Portal declares this constant, so the fake must
            // answer it rather than revert it - and the number it answers is the
            // artifact's, read out of the ABI-pinned table rather than typed.
            [SEL.launchStructWords]: {result: ret(w(LINES.v4hooked.abiPinnedWidth))},
          },
          // The other half of the verdict, asserted against the artifact: the
          // hooked Portal must NOT declare `lockerTreasuryBps()`. If it grows
          // one, this fake breaks rather than the discriminator quietly
          // becoming ambiguous.
          reverts: [SEL.lockerTreasuryBps],
        }),
      ])
    );
    const k = await padKind(hooked, PAD);
    // 🔴 ONE HOOKED KIND, AND THE DECLARATION IS EVIDENCE ON THE ROW RATHER THAN
    // THE VERDICT. An earlier draft returned `v4bond` here and made the width
    // part of the kind; three widths across four live hooked Portals is what
    // that does not survive. `padShape` turns the number into a layout.
    assert.equal(k.kind, "v4hooked");
    assert.equal(k.splitterImpl, SPLITTER);
    assert.equal(k.launchStructWords, 10, "the declaration is recorded, not discarded");

    // 🔴 THE REFUSAL, AND IT CANNOT BE BOUND. No compiled contract in this tree
    // declares BOTH getters - that is exactly the premise - so a pad answering
    // both is a hypothetical future Portal, and binding this double to an
    // artifact would assert the opposite of what it exists to show.
    const ambiguous = fakeRpc(
      chainOf([
        unboundFake(
          "padkind-v4-ambiguous",
          PAD,
          "stands in for a future v4 Portal that publishes splitterImpl() AND lockerTreasuryBps(); no compiled contract declares both, which is the premise under test",
          (data) => {
            const sel = data.slice(0, 10);
            if (sel === SEL.tokenCount) return {result: ret(w(1))};
            if (sel === SEL.poolManager) return {result: ret(aWord("0x8366a39cc670b4001a1121b8f6a443a643e40951"))};
            if (sel === SEL.splitterImpl) return {result: ret(aWord(SPLITTER))};
            if (sel === SEL.lockerTreasuryBps) return {result: ret(w(1000))};
            return {error: {code: 3, message: "execution reverted", data: "0x"}};
          }
        ),
      ])
    );
    const amb = await padKind(ambiguous, PAD);
    assert.equal(amb.kind, "not-a-pad", "a pad answering BOTH getters must be refused, not assigned to a line");
    assert.match(amb.why, /BOTH/);
  });

  /**
   * 🔴 WHERE THE WIDTH COMES FROM, WHICH `splitterImpl()` CANNOT ANSWER. All
   * three hooked revisions answer it; they differ by APPENDED WORDS, so a
   * decoder for any one of them decodes another's bytes without complaint and
   * returns a plausible `positionId`. Two independent sources settle it, and
   * this asserts all four arms.
   *
   * THE OLDER FAKES CANNOT BE BOUND, AND THAT IS THE POINT OF `unboundFake`
   * HERE. `contractFake`'s `reverts:` runs the artifact check in the opposite
   * direction - the contract must GENUINELY lack the selector - and
   * `src/ArgusV4HookedPortal.sol` is now the ten-word Portal, which declares
   * `LAUNCH_STRUCT_WORDS()`. So a bound double reverting it would be a false
   * witness by this suite's own rule. The nine-word Portal is live on chain and
   * absent from this tree; the reason is written into each double.
   *
   * 🔴 ARM 4 IS THE ONE THAT MAKES THE DECLARATION LOAD-BEARING. On today's
   * chain the probe alone gets every one of the four hooked Portals right, so a
   * keeper that ignored the declaration would still be correct - and a test that
   * only checked arms 1-3 would stay green with the declaration deleted. What
   * cannot be reproduced without it is the DISAGREEMENT: two sources, one
   * refusal, and no way to reach it with a single source.
   *
   * KILLED BY: `M52-declaration-not-asked` and `M53-width-disagreement-accepted`.
   */
  it("resolves the struct width from the declaration where it exists and the probe where it does not", async () => {
    // `declaredWords: null` reverts the selector; `probeWords: null` reverts
    // `launches`. Every other selector reverts too, so nothing here answers by
    // accident.
    const hookedAt = (id, why, declaredWords, probeWords) =>
      fakeRpc(
        chainOf([
          unboundFake(id, PAD, why, (data) => {
            const sel = data.slice(0, 10);
            if (sel === SEL.tokenCount) return {result: ret(w(1))};
            if (sel === SEL.poolManager) return {result: ret(aWord("0x8366a39cc670b4001a1121b8f6a443a643e40951"))};
            if (sel === SEL.splitterImpl) return {result: ret(aWord(SPLITTER))};
            if (sel === SEL.launchStructWords && declaredWords !== null) return {result: ret(w(declaredWords))};
            if (sel === SEL.launches && probeWords !== null) {
              return {result: ret(...Array.from({length: probeWords}, () => w(0)))};
            }
            return {error: {code: 3, message: "execution reverted", data: "0x"}};
          }),
        ])
      );

    // ARM 1: no declaration -> the PROBE. Measured on 0x7A17Ab01… and on the
    // superseded 0xfA6d6aB9…, 2026-09-07: both revert on this selector and both
    // return nine words.
    const nineRpc = hookedAt(
      "padkind-v4hooked-nineword",
      "stands in for the NINE-word ArgusV4HookedPortal (0x7A17Ab01…), which is live on chain but has no source in this tree since the ten-word Portal took the file; a bound fake cannot revert a selector the compiled artifact declares",
      null,
      9
    );
    const nine = await padKind(nineRpc, PAD);
    assert.equal(nine.kind, "v4hooked");
    assert.equal(nine.launchStructWords, null, "a selector that reverted is not an answer of zero");
    assert.match(nine.why, /LAUNCH_STRUCT_WORDS\(\) does not answer/);
    const nineShape = await padShape(nineRpc, PAD, "v4hooked");
    assert.equal(nineShape.ok, true, `the probe must stand in for the declaration: ${nineShape.why}`);
    assert.equal(nineShape.words, 9);
    assert.equal(nineShape.widthSource, "launches(address(0)) probe");
    assert.equal(nineShape.shape.positionIdWord, 8);

    // ARM 2: a declaration -> the DECLARATION, and the probe agrees with it.
    // Measured on 0xa36c443A…: LAUNCH_STRUCT_WORDS() answers 10 and
    // launches(address(0)) returns ten words.
    const tenRpc = hookedAt(
      "padkind-v4hooked-tenword",
      "stands in for the TEN-word ArgusV4HookedPortal (0xa36c443A…) answering its own LAUNCH_STRUCT_WORDS(); unbound because the sibling arms of this test must revert a selector the compiled artifact declares",
      10,
      10
    );
    const ten = await padKind(tenRpc, PAD);
    assert.equal(ten.kind, "v4hooked", "the declaration is a WIDTH, not a second hooked kind");
    assert.equal(ten.launchStructWords, 10);
    const tenShape = await padShape(tenRpc, PAD, "v4hooked");
    assert.equal(tenShape.ok, true, `${tenShape.why}`);
    assert.equal(tenShape.words, 10);
    assert.equal(tenShape.widthSource, "the pad's own LAUNCH_STRUCT_WORDS()");
    assert.equal(tenShape.shape.tickBondWord, 9);

    // ARM 3: a width nobody has written a row for is REFUSED, not rounded to the
    // nearest shape. The refusal is `padShape`'s and not `padKind`'s: the LINE
    // is still the hooked line - it answers every getter that settles one - and
    // what this keeper cannot do is DECODE it.
    // TWELVE, because eleven is Portal #6's shape now and is decoded.
    const twelveRpc = hookedAt(
      "padkind-v4hooked-unknownwidth",
      "stands in for a FUTURE hooked Portal declaring a twelve-word Launch struct; no Portal anywhere declares one, which is the premise this refusal rests on",
      12,
      12
    );
    const twelve = await padKind(twelveRpc, PAD);
    assert.equal(twelve.kind, "v4hooked", "an unknown width is not an unknown LINE");
    assert.equal(twelve.launchStructWords, 12);
    const twelveShape = await padShape(twelveRpc, PAD, "v4hooked");
    assert.equal(twelveShape.ok, false, "a hooked shape of an unknown width must be refused, not assigned");
    assert.equal(twelveShape.words, 12);
    assert.match(twelveShape.why, /12 words/);
    assert.match(twelveShape.why, /8, 9, 10, 11/, "the refusal must name what it DOES know");

    // 🔴 ARM 4: THE TWO SOURCES DISAGREE. Not reachable from any contract in
    // this tree - one getter cannot have two ABI widths - so this double is
    // unbound and says so. The refusal names BOTH numbers and prefers neither:
    // picking the more authoritative of two things that cannot both be true is
    // the "answer rather than an error" this whole tool refuses.
    const splitRpc = hookedAt(
      "padkind-v4hooked-widthsplit",
      "stands in for a pad whose LAUNCH_STRUCT_WORDS() and launches(address(0)) DISAGREE; no compiled contract can do this, which is precisely why the keeper refuses rather than choosing",
      10,
      9
    );
    const split = await padShape(splitRpc, PAD, "v4hooked");
    assert.equal(split.ok, false, "two widths for one getter must be refused, not resolved");
    assert.match(split.why, /declares LAUNCH_STRUCT_WORDS\(\) = 10/);
    assert.match(split.why, /returns 9 words/);
    // AND THE CONTROL THAT MAKES THAT A STATEMENT ABOUT THE DISAGREEMENT: each
    // number is individually decodable, so the refusal is not a shape lookup
    // failing in disguise.
    assert.ok(shape("v4hooked", 10) && shape("v4hooked", 9), "both widths have shapes; only their disagreement is refused");
  });

  // --- the struct, read and refused ----------------------------------------

  /**
   * THE PAIRED CASE. The same nine words are READ under `v4hooked` and REFUSED
   * under `v4`, so the guard cannot be passing because the double is broken -
   * one transport, one return, two kinds, two outcomes.
   *
   * KILLED BY: `M5-launch-word-count-unchecked` (the refusal) and
   * `M28-hooked-struct-offsets-drift` (the read).
   */
  it("reads the hooked locker from word 3, splitter from 5 and positionId from 8", async () => {
    // The contract ref is passed at each CALL SITE rather than closed over, so
    // `"<id>", "<Contract>"` appears verbatim in this file - which is what
    // `prove-rpc-fakes.mjs` rebinds to show the double can fail. A helper that
    // hides the ref is a double nothing can plant a wrong binding into.
    const padReturning = (id, contract, words) =>
      fakeRpc(chainOf([contractFake(id, contract, PAD, {answers: {[SEL.launches]: {result: words}}})]));

    const L = await readLaunch(padReturning("launch-v4hooked-pad", "ArgusV4HookedPortal", nineWords()), PAD, "v4hooked", TOKEN);
    assert.equal(L.ok, true);
    assert.equal(L.locker, LOCKER);
    assert.equal(L.splitter, SPLITTER);
    assert.equal(L.hook, HOOK);
    assert.equal(L.positionId, 6978n, "positionId is word 8 here; word 4 is the hook");
    assert.equal(L.buyTaxBps, 300);
    assert.equal(L.sellTaxBps, 500, "the two tax legs are separate and neither is the other");
    assert.equal(L.tokenIsToken0, true);

    // THE CONTROL, and the failure this whole engagement began with: the exact
    // same return, classified `v4`, must be REFUSED rather than indexed into. At
    // the v4 offsets word 4 is `positionId` and it holds the HOOK address.
    const misread = await readLaunch(
      padReturning("launch-v4hooked-misread", "ArgusV4HookedPortal", nineWords()),
      PAD,
      "v4",
      TOKEN
    );
    assert.equal(misread.ok, false);
    assert.match(misread.why, /9 words; this keeper has no v4 layout for that width \(it knows 5\)/);

    // And the mirror, so the refusal is not merely "nine is not five": five
    // words on a hooked pad is refused too.
    const fiveOnHooked = await readLaunch(
      fakeRpc(
        chainOf([
          contractFake("launch-v4hooked-short", "ArgusV4HookedPortal", PAD, {
            answers: {[SEL.launches]: {result: ret(aWord(TOKEN), w(0), w(1), aWord(LOCKER), w(7193))}},
          }),
        ])
      ),
      PAD,
      "v4hooked",
      TOKEN
    );
    assert.equal(fiveOnHooked.ok, false);
    assert.match(
      fiveOnHooked.why,
      /5 words; this keeper has no v4hooked layout for that width \(it knows 8, 9, 10, 11\)/,
      "the hooked line now decodes four widths and the refusal must enumerate all four"
    );
  });

  // --- the width is no longer a discriminator, so the DECODE is bounded -----

  /**
   * 🔴 THE BACKSTOP THE TEN-WORD SHAPE TOOK AWAY, RESTORED WITHOUT USING A WIDTH.
   *
   * `padKind`'s header promised for a day after it stopped being true that
   * `readLaunch` "re-checks the returned WORD COUNT against the kind and refuses
   * a mismatch, so a wrong verdict here fails loudly one call later". v3 and
   * v4hooked both return TEN words now, so the count cannot separate them.
   *
   * These words are the REAL v3 return for `0x0F1C7Cb2` token `0xece5ca8b` off
   * Arc 5042 - not a plausible one - and under `v4hooked` they decode into a
   * hook of `0x…01` (v3's `bonded` bool), a `buyTaxBps` of 7.66e47 and a
   * positionId that is a 256-bit number, all with `ok: true` and
   * `shapeWitnessed: true` before this guard existed.
   *
   * BOTH DIRECTIONS, because the collision is symmetric: a HOOKED struct read as
   * v3 puts the hook address in the `bonded` bool.
   *
   * KILLED BY: `M48-decode-bounds-not-applied`, `M49-hook-permission-bits-unchecked`,
   * `M50-bool-words-unchecked`.
   */
  it("refuses a decode that fits the width and means nothing, in both directions", async () => {
    // struct Launch { creator, name?, ..., bonded, pool, processor, tracker, locker, positionId }
    const V3PAD = "0x0f1c7cb26d6cd36bd4189e41947658b39437587a";
    const v3TenWords = ret(
      aWord("0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4"), // 0 creator
      w(0), w(0), w(0), //                                     1-3
      w(1), //                                                 4 bonded
      aWord("0x1111111111111111111111111111111111111111"), // 5 pool
      aWord("0x2222222222222222222222222222222222222222"), // 6 processor
      aWord(TRACKER), //                                       7 tracker
      aWord(LOCKER), //                                        8 locker
      w(6978) //                                               9 positionId
    );
    const v3Rpc = (id) =>
      fakeRpc(chainOf([contractFake(id, "ArgusPortal", V3PAD, {answers: {[SEL.launches]: {result: v3TenWords}}})]));

    const asHooked = await readLaunch(v3Rpc("bounds-v3-as-hooked"), V3PAD, "v4hooked", TOKEN, 10, 1000);
    assert.equal(asHooked.ok, false, "a v3 struct read at the hooked offsets must be refused");
    assert.match(asHooked.why, /permission bits are 0x0001 and not 0x2044/);

    // THE CONTROL: the same ten words, under their own kind, must still decode.
    // Without this the assertion above is satisfied by a guard that refuses
    // everything, which is a worse defect than the one it replaces.
    const asV3 = await readLaunch(v3Rpc("bounds-v3-as-v3"), V3PAD, "v3", TOKEN, 10, null);
    assert.equal(asV3.ok, true, `the truthful decode must survive: ${asV3.why}`);
    assert.equal(asV3.locker, LOCKER);
    assert.equal(asV3.positionId, 6978n);

    // The other direction: a hooked struct read as v3 puts the HOOK in `bonded`.
    const tenHooked = ret(
      aWord("0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4"), w(405400), w(0), aWord(LOCKER),
      aWord(HOOK), aWord(SPLITTER), w(300), w(300), w(181), w(376400)
    );
    const hookedAsV3 = await readLaunch(
      fakeRpc(chainOf([contractFake("bounds-hooked-as-v3", "ArgusV4HookedPortal", PAD, {
        answers: {[SEL.launches]: {result: tenHooked}},
      })])),
      PAD, "v3", TOKEN, 10, null
    );
    assert.equal(hookedAsV3.ok, false, "a hooked struct read at the v3 offsets must be refused");
    assert.match(hookedAsV3.why, /bonded at word 4 is \d+, which is not a bool/);

    // CONTROL, same shape: the hooked struct under its own kind decodes.
    const hookedAsHooked = await readLaunch(
      fakeRpc(chainOf([contractFake("bounds-hooked-as-hooked", "ArgusV4HookedPortal", PAD, {
        answers: {[SEL.launches]: {result: tenHooked}},
      })])),
      PAD, "v4hooked", TOKEN, 10, 1000
    );
    assert.equal(hookedAsHooked.ok, true, `the truthful decode must survive: ${hookedAsHooked.why}`);
    assert.equal(hookedAsHooked.hook, HOOK.toLowerCase() === HOOK ? HOOK : HOOK.toLowerCase());
    assert.equal(hookedAsHooked.tickBond, 376400n);
  });

  /**
   * 🔴 THE CEILING IS THE PAD'S, NOT THE TABLE'S, AND THIS IS THE TEST THAT CAN
   * TELL THE DIFFERENCE. `lines.mjs` declares 1000 because that is what the
   * shipped Portal publishes; a pad answering 200 is bound at 200. A keeper that
   * used its own copy of the number would accept a 300 bps launch on a pad whose
   * own `MAX_TAX_BPS()` says 200 - which means the word it is reading is not the
   * tax leg it thinks it is.
   *
   * KILLED BY: `M51-tax-ceiling-taken-from-the-table`.
   */
  it("bounds the tax legs against the ceiling the PAD publishes", async () => {
    const CPAD = "0xa36c443a797771df82533b8b4a86f0affd970862";
    const CTOKEN = "0xa4824d1927ccc6b562a2d3bd5f7fbec4ca045629";
    const ten = ret(
      aWord("0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4"), w(405400), w(0), aWord(LOCKER),
      aWord(HOOK), aWord(SPLITTER), w(300), w(300), w(181), w(376400)
    );
    const padAt = (id, ceiling) =>
      fakeRpc(chainOf([
        contractFake(id, "ArgusV4HookedPortal", CPAD, {
          answers: {
            [SEL.launches]: (data) =>
              data.slice(10).toLowerCase() === aWord("0x0000000000000000000000000000000000000000")
                ? {result: ret(...Array.from({length: 10}, () => w(0)))}
                : {result: ten},
            [SEL.tokenCount]: {result: ret(w(1))},
            [SEL.getTokens]: {result: ret(w(32), w(1), aWord(CTOKEN))},
            [SEL.maxTaxBps]: {result: ret(w(ceiling))},
            // The same pad as the bond-pad fixture above, so it declares ten
            // here too. The ceiling is what this test varies; the width is held
            // fixed and agreeing, so a refusal here can only be about the tax.
            [SEL.launchStructWords]: {result: ret(w(10))},
          },
        }),
        // Same reason as the bond-pad fixture: a ten-word launch's hook is read.
        contractFake(`${id}-hook`, "ArgusV4TaxHook", HOOK, {
          answers: {[SEL.bonded]: {result: ret(w(0))}, [SEL.bondBound]: {result: ret(w(1))}},
        }),
        contractFake(`${id}-token`, "ArgusV4LaunchToken", CTOKEN, {
          answers: {
            [SEL.symbol]: {result: ret(w(32), w(4), Buffer.from("GARC").toString("hex").padEnd(64, "0"))},
            [SEL.decimals]: {result: ret(w(18))},
            [SEL.totalSupply]: {result: ret(w(10n ** 27n))},
            [SEL.rewardTracker]: {result: ret(aWord(TRACKER))},
            [SEL.rewardMode]: {result: ret(w(1))},
          },
        }),
        contractFake(`${id}-splitter`, "ArgusV4HookedSplitter", SPLITTER, {
          answers: {[SEL.rewardTracker]: {result: ret(aWord(TRACKER))}},
        }),
      ]));

    // CONTROL FIRST: at the ceiling the real pad publishes, a 300 bps launch is
    // a launch, and the source of the number is reported.
    const ok = await readPadLaunches(padAt("ceiling-1000", 1000), CPAD, "v4hooked");
    assert.equal(ok.ok, true, ok.why);
    assert.equal(ok.maxTaxBps, 1000);
    assert.equal(ok.maxTaxBpsSource, "the pad's own MAX_TAX_BPS()");
    assert.equal(ok.launches[0].ok, true, `the launch must decode: ${ok.launches[0].why}`);

    // THE PROBE: the same launch on a pad that bounds itself at 200.
    const tight = await readPadLaunches(padAt("ceiling-200", 200), CPAD, "v4hooked");
    assert.equal(tight.ok, true, tight.why);
    assert.equal(tight.maxTaxBps, 200, "the ceiling must come from the pad, not from lines.mjs");
    assert.equal(tight.launches[0].ok, false);
    assert.match(tight.launches[0].why, /buyTaxBps at word 6 is 300, over the 200 bps ceiling/);
  });

  /**
   * THE TEN-WORD LINE, AND THE PAIR THAT MATTERS IS NOT THE OBVIOUS ONE.
   *
   * `tickBond` is APPENDED, so every field the nine-word reader wants is still
   * where it was. That makes the cross-read HARMLESS in the shifting sense and
   * dangerous in a different one: the two shapes are indistinguishable from
   * their contents, and only the width tells them apart. Both directions are
   * asserted against the PAD's resolved width - a ten-word return on a pad
   * probed at nine, and a nine-word return on a pad probed at ten - so the guard
   * cannot be passing in one direction by accident.
   *
   * 🔴 AND `positionId` IS ASSERTED TO BE THE SAME NUMBER UNDER BOTH READINGS,
   * which is the sentence the lead of this change needs to read: adding
   * `tickBond` did NOT shift `positionId` to word 9, and a fix written on the
   * belief that it did would have moved a field that never moved.
   *
   * KILLED BY: `M54-bonded-flag-read-out-of-the-tick` (the offsets) and
   * `M47-per-token-width-not-checked-against-the-pad` (the two refusals).
   */
  it("reads the ten-word bonded struct at the SAME offsets, and refuses a width the pad did not report", async () => {
    const tenWords = ({positionId = 6978n, tickBond = -80_000n} = {}) =>
      ret(
        aWord("0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4"), // 0 creator
        w(403400), //                                            1 tickStart
        w(1), //                                                 2 tokenIsToken0
        aWord(LOCKER), //                                        3 locker
        aWord(HOOK), //                                          4 hook
        aWord(SPLITTER), //                                      5 splitter
        w(300), //                                               6 buyTaxBps
        w(500), //                                               7 sellTaxBps
        w(positionId), //                                        8 positionId
        // 9 tickBond, an int24. Negative HERE on purpose: a reversed pair puts
        // the milestone below the start, and two's complement then decodes as an
        // enormous positive word. That is the harder half of why `bondedWord`
        // may not point at word 9 - the easy half is that a positive tick
        // (376,400 on the live `CURVE`) is not 1 either.
        w(BigInt.asUintN(256, tickBond))
      );
    const padReturning = (id, contract, words) =>
      fakeRpc(chainOf([contractFake(id, contract, PAD, {answers: {[SEL.launches]: {result: words}}})]));

    const L = await readLaunch(padReturning("launch-v4bond-pad", "ArgusV4HookedPortal", tenWords()), PAD, "v4hooked", TOKEN);
    assert.equal(L.ok, true);
    assert.equal(L.locker, LOCKER);
    assert.equal(L.splitter, SPLITTER);
    assert.equal(L.hook, HOOK);
    assert.equal(L.positionId, 6978n, "positionId is STILL word 8; tickBond went on the end");
    assert.equal(L.buyTaxBps, 300);
    assert.equal(L.sellTaxBps, 500);
    assert.equal(L.tokenIsToken0, true);
    assert.equal(L.bonded, undefined, "the bond FLAG is not in this struct and must not be invented from word 9");

    // 🔴 AND HERE IS WHERE THE SEPARATION MOVED TO. Both widths are legal on
    // this LINE now - that is the entire fix - so "ten words is not nine" is no
    // longer a refusal and must not be asserted as one. What is still
    // impossible is one PAD answering two widths: the pad was probed once,
    // before any token, and a per-token return that disagrees with it means one
    // of the two reads is not describing the pad it addressed.
    const asNine = await readLaunch(
      padReturning("launch-v4bond-as-nine", "ArgusV4HookedPortal", tenWords()),
      PAD,
      "v4hooked",
      TOKEN,
      9
    );
    assert.equal(asNine.ok, false);
    assert.match(asNine.why, /returned 10 words but launches\(address\(0\)\) on the same pad returned 9/);

    // And the mirror, so neither direction is passing by accident.
    const asTen = await readLaunch(
      padReturning("launch-v4bond-as-ten", "ArgusV4HookedPortal", nineWords()),
      PAD,
      "v4hooked",
      TOKEN,
      10
    );
    assert.equal(asTen.ok, false);
    assert.match(asTen.why, /returned 9 words but launches\(address\(0\)\) on the same pad returned 10/);

    // THE CONTROL: the same ten words, on a pad that reported ten, decode. So
    // the two refusals above are statements about the DISAGREEMENT and not
    // about the width being unreadable.
    const agreed = await readLaunch(
      padReturning("launch-v4bond-agreed", "ArgusV4HookedPortal", tenWords()),
      PAD,
      "v4hooked",
      TOKEN,
      10
    );
    assert.equal(agreed.ok, true, `${agreed.why}`);
    assert.equal(agreed.positionId, 6978n);
  });

  /**
   * THE SAME READ AGAIN, AGAINST BYTES NOBODY IN THIS FILE CHOSE.
   *
   * 🔴 WHY A SECOND VERSION OF A TEST THAT ALREADY PASSES. Every fixture above
   * is one somebody WROTE, and a decoder and its fixture written by the same
   * hand agree with each other by construction - they can share a wrong belief
   * about the struct and both be self-consistent. These are the literal 640 hex
   * characters `0xa36c443A…` returned for `CURVE` at head 19,692,859, and every
   * expected value below was read off the CONTRACT (`positionId()` on the
   * locker, `bondTick()` on the hook), not off this decoder.
   *
   * 🔴 AND THE SECOND HALF IS THE CLAIM THAT WAS PUT TO ME AS A CORRECTION:
   * that a nine-word reader "decodes a bonded record happily and is quietly
   * wrong about positionId onward". It does not, HERE, on the real record: the
   * width is asserted before any word is read, so it is refused. That is a
   * property of `readLaunch` and not of these bytes, which is exactly why it is
   * worth pinning against bytes that came off the chain - a client WITHOUT that
   * guard (viem, the web app) does decode this record under the nine-word shape,
   * silently drops word 9, and prints "Unavailable" over a live milestone.
   *
   * KILLED BY: `M46-bonded-flag-read-out-of-the-tick`, and by any change that
   * drops the width guard.
   */
  it("decodes the LIVE CURVE record off 0xa36c443A, field for field, and still refuses it as nine words", async () => {
    // Measured 2026-09-07 at head 19,692,859:
    //   cast call 0xa36c443A797771Df82533B8B4A86F0AFfd970862 \
    //     "launches(address)" 0xa4824d1927ccc6b562a2d3bd5f7fbec4ca045629
    const CURVE = "0xa4824d1927ccc6b562a2d3bd5f7fbec4ca045629";
    const live =
      "0x" +
      "000000000000000000000000ec57c01609cd12813f473e8cbef0e704b2a9fa62" + // 0 creator
      "0000000000000000000000000000000000000000000000000000000000062f98" + // 1 tickStart   405400
      "0000000000000000000000000000000000000000000000000000000000000000" + // 2 tokenIsToken0 false
      "0000000000000000000000000c5a00ac8a885579d3b8ff89fd79e804a55d3f0e" + // 3 locker
      "000000000000000000000000e6d9817363fc91cd15eb0e9ceeba038913e12044" + // 4 hook
      "000000000000000000000000fe1373cdb71c8a34ea83d0f01c6fbd6d1bd131eb" + // 5 splitter
      "000000000000000000000000000000000000000000000000000000000000012c" + // 6 buyTaxBps   300
      "000000000000000000000000000000000000000000000000000000000000012c" + // 7 sellTaxBps  300
      "00000000000000000000000000000000000000000000000000000000000000b5" + // 8 positionId  181
      "000000000000000000000000000000000000000000000000000000000005be50"; //  9 tickBond    376400
    assert.equal((live.length - 2) / 64, 10, "the live return is ten words; if this is not 10 the fixture was mangled");

    const rpcFor = (id) =>
      fakeRpc(chainOf([contractFake(id, "ArgusV4HookedPortal", PAD, {answers: {[SEL.launches]: {result: live}}})]));

    const L = await readLaunch(rpcFor("launch-v4bond-live"), PAD, "v4hooked", CURVE);
    assert.equal(L.ok, true);
    assert.equal(L.creator, "0xec57c01609cd12813f473e8cbef0e704b2a9fa62");
    assert.equal(L.locker, "0x0c5a00ac8a885579d3b8ff89fd79e804a55d3f0e");
    assert.equal(L.hook, "0xe6d9817363fc91cd15eb0e9ceeba038913e12044");
    assert.equal(L.splitter, "0xfe1373cdb71c8a34ea83d0f01c6fbd6d1bd131eb");
    assert.equal(L.buyTaxBps, 300);
    assert.equal(L.sellTaxBps, 300);
    assert.equal(L.positionId, 181n, "the locker's own positionId() answers 181");
    // 🔴 THE PAIR THAT WOULD BOTH BE WRONG IF THE WORDS HAD SHIFTED. `CURVE` is
    // currency1, so `tokenIsToken0` is FALSE - and false is the value a shifted
    // read of an address word could never produce, while `positionId` 181 is a
    // small number that a shifted read would turn into a tick or an address.
    assert.equal(L.tokenIsToken0, false);
    assert.equal(L.bonded, undefined, "word 9 is tickBond 376400 and must not become a bond FLAG");

    // The refusal, on the real record rather than on a written one: a pad that
    // reported NINE handing back this ten-word launch. The width is no longer a
    // statement about the line - both are hooked shapes - so what is refused is
    // the pad disagreeing with itself.
    const asNine = await readLaunch(rpcFor("launch-v4bond-live-as-nine"), PAD, "v4hooked", CURVE, 9);
    assert.equal(asNine.ok, false, "a pad probed at nine must REFUSE this record, not decode nine of its ten words");
    assert.match(asNine.why, /returned 10 words but launches\(address\(0\)\) on the same pad returned 9/);

    // And the hook the record names, with the milestone it actually held:
    //   bondTick() 376400 - the SAME number as word 9 above, which is what makes
    //   word 9 a price and not a flag - bondBound() true, bonded() false.
    const hb = await readHookBond(
      fakeRpc(
        chainOf([
          contractFake("hookbond-live", "ArgusV4TaxHook", "0xe6d9817363fc91cd15eb0e9ceeba038913e12044", {
            answers: {
              [SEL.bonded]: {result: ret(w(0))},
              [SEL.bondBound]: {result: ret(w(1))},
            },
          }),
        ])
      ),
      "v4hooked",
      L
    );
    assert.deepEqual(hb.fields, {hookBonded: false, hookBondBound: true, hookBondUnreadable: null});
    assert.deepEqual(hb.problems, []);
  });

  // --- the milestone, which is not in the Portal ----------------------------

  /**
   * 🔴 THE FLAG THE PORTAL DOES NOT HAVE, AND THE TWO WAYS OF GETTING IT WRONG.
   *
   * The v3 line answers "has this bonded" from word 4 of `launches`. The bonded
   * hooked line CANNOT: the Portal records the milestone's PRICE at word 9 and
   * the hook latches whether the price was ever reached, because the hook is the
   * only contract that runs on a trade. So the first way to get it wrong is to
   * point `bondedWord` at word 9 and decode an `int24` tick as a boolean - which
   * answers "not bonded" for every token, forever, while looking like a read.
   *
   * The second is subtler and is what `bondBound` exists for. `ArgusV4TaxHook`
   * declares `bonded` and `bondBound` as separate flags, and its own source says
   * `bonded` is MEANINGLESS until `bondBound` - a hook whose range was never
   * bound returns storage's `false`, not an answer. Reporting that as "has not
   * bonded yet" is a value that could not be obtained wearing the costume of one
   * that was, which is this tool's central defect class.
   *
   * KILLED BY: `M47-hook-bond-read-drops-bondbound`.
   */
  it("reads the bond milestone off the hook, and will not call an unbound hook 'not bonded'", async () => {
    // The contract ref is passed at each CALL SITE rather than closed over, for
    // the reason the hooked-struct test above gives: `"<id>", "<Contract>"` has
    // to appear verbatim in this file or `prove-rpc-fakes.mjs` has nothing to
    // plant a wrong binding into, and a double nothing can falsify is not an
    // instrument.
    const hookFake = (id, contract, {bonded, bondBound}) =>
      contractFake(id, contract, HOOK, {
        answers: {
          [SEL.bonded]: {result: ret(w(bonded ? 1 : 0))},
          [SEL.bondBound]: {result: ret(w(bondBound ? 1 : 0))},
        },
      });
    // 🔴 `launchWords` IS PART OF THE FIXTURE BECAUSE IT IS PART OF THE GATE.
    // `readHookBond` looks the shape up from the width this launch was decoded
    // at, so a launch object without one is a launch nothing can ask about - and
    // that is the correct answer for the two older revisions, asserted below.
    const launch = {token: TOKEN, hook: HOOK, launchWords: 10};

    // Bound and reached.
    const yes = await readHookBond(
      fakeRpc(chainOf([hookFake("hookbond-reached", "ArgusV4TaxHook", {bonded: true, bondBound: true})])),
      "v4hooked",
      launch
    );
    assert.deepEqual(yes.fields, {hookBonded: true, hookBondBound: true, hookBondUnreadable: null});
    assert.deepEqual(yes.problems, []);

    // Bound and NOT reached. This `false` is an answer.
    const no = await readHookBond(
      fakeRpc(chainOf([hookFake("hookbond-not-reached", "ArgusV4TaxHook", {bonded: false, bondBound: true})])),
      "v4hooked",
      launch
    );
    assert.equal(no.fields.hookBonded, false);

    // 🔴 UNBOUND. The hook answers `false` and it means "nobody has asked me".
    // `null`, not `false`, and the two must not print the same way.
    const unbound = await readHookBond(
      fakeRpc(chainOf([hookFake("hookbond-unbound", "ArgusV4TaxHook", {bonded: false, bondBound: false})])),
      "v4hooked",
      launch
    );
    assert.equal(unbound.fields.hookBondBound, false);
    assert.equal(unbound.fields.hookBonded, null, "an unbound hook has not answered the question, and false says it has");

    // 🔴 A READ THAT DID NOT HAPPEN IS A PROBLEM, NEVER A `false`. And the way
    // this case is BUILT is itself the rule: a real `ArgusV4TaxHook` declares
    // both selectors, so a bound double may not refuse them - "a refusal the
    // real contract would not make is as much a false witness as an answer it
    // cannot give". The reachable shape is therefore a hook address with NO CODE
    // at it, which a node answers `0x` to. That is not hypothetical: the hook
    // comes out of the Portal's struct, and a struct read at the wrong offsets
    // is exactly what puts a non-contract in that field.
    const dead = await readHookBond(fakeRpc(chainOf([noCodeAt("hookbond-no-code", HOOK)])), "v4hooked", launch);
    assert.equal(dead.fields.hookBonded, null);
    assert.equal(dead.fields.hookBondBound, null);
    assert.match(dead.fields.hookBondUnreadable, /hook\.bonded\(\) returned 0 bytes, not a 32-byte word/);
    assert.equal(dead.problems.length, 1);
    assert.match(dead.problems[0], /UNKNOWN/);

    // 🔴 AND IT IS INERT WHEREVER THE MILESTONE DOES NOT EXIST, WITHOUT SENDING
    // A CALL. The hook behind `JOAN` on the nine-word Portal - `0x586824bF…` -
    // REVERTS on both selectors while answering `buyTaxBps()`, measured
    // 2026-09-07. A probe sent anyway would turn "this hook predates the
    // feature" into "not bonded". The chain here has NO fake at all, so any call
    // is a named failure rather than a quiet one.
    //
    // 🔴 AND THE GATE IS THE SHAPE, NOT THE KIND, WHICH IS WHY THE TWO OLDER
    // HOOKED WIDTHS ARE IN THIS LIST BESIDE THE OTHER LINES. All three are the
    // `v4hooked` KIND; only the ten-word revision has a hook that can answer.
    for (const [kind, words] of [["v3", 10], ["v4", 5], ["v4hooked", 8], ["v4hooked", 9]]) {
      const inert = await readHookBond(fakeRpc(chainOf([])), kind, {...launch, launchWords: words});
      assert.deepEqual(inert.fields, {}, `${kind}[${words}] has no hook milestone and must not be asked`);
      assert.deepEqual(inert.problems, []);
    }

    // THE CONTROL, and it is what stops the loop above from being vacuous: the
    // SAME launch and the SAME hook, at the width that DOES have a milestone.
    // If this came back empty too, "inert" above would be a statement about the
    // fixture rather than about the gate.
    //
    // It is run against a BOUND hook rather than the empty chain, because an
    // unbound call is recorded by the harness as a fidelity failure for the
    // whole suite even when the caller catches it - so "prove it reaches the
    // transport by letting it throw" is not available here, and asserting the
    // ANSWER is the stronger statement anyway.
    const gate = await readHookBond(
      fakeRpc(chainOf([hookFake("hookbond-gate", "ArgusV4TaxHook", {bonded: false, bondBound: true})])),
      "v4hooked",
      {...launch, launchWords: 10}
    );
    assert.deepEqual(
      gate.fields,
      {hookBonded: false, hookBondBound: true, hookBondUnreadable: null},
      "the ten-word revision MUST be asked; otherwise nothing above is a gate"
    );
  });

  // --- the silent one -------------------------------------------------------

  /**
   * 🔴 THE DEFECT THE LINE TABLE EXISTS FOR, DEMONSTRATED END TO END.
   *
   * `readOwed` used to pick its selector with `kind === "v4"`. Under a third
   * kind string that is the V3 selector, and `ArgusV4RewardTracker` does not
   * declare `withdrawableDividendOf(address)` - so on chain the call reverts,
   * every holder comes back `owedRaw: null`, `planDistribute` filters nulls, and
   * the row reads "no holder is owed anything" with `ok: true` and exit 0.
   *
   * The fake is bound to the compiled tracker, so the wrong selector is not a
   * quiet revert here either: it is a NAMED FIDELITY FAILURE that says which
   * contract and which selector. That is the instrument, and it is why this test
   * would have failed on the day the string was added rather than on the day
   * somebody wondered where the rewards went.
   *
   * KILLED BY: `M31-hooked-owed-selector-falls-to-v3`.
   */
  it("asks the hooked tracker what it owes with the v4 selector, not the v3 one", async () => {
    const owed = 1_234_567n;
    const v4Tracker = fakeRpc(
      chainOf([
        contractFake("owed-v4-tracker", "ArgusV4RewardTracker", TRACKER, {
          answers: {[SEL.withdrawableOf]: {result: ret(w(owed))}},
        }),
      ])
    );
    const hooked = await readOwed(v4Tracker, {kind: "v4hooked", tracker: TRACKER, rewardMode: 1, payoutDecimals: 6}, [HOLDER]);
    assert.equal(hooked.holders[0].owedRaw, owed, "a hooked holder's balance must be READ, not lost to a reverting selector");
    assert.equal(hooked.holders[0].unreadable, undefined);
    assert.equal(hooked.scale, 6, "QUOTE payouts are in the payout asset's 6dp, not native 18dp");
    assert.equal(hooked.comparableToGas, true);

    // IN_KIND on the hooked line carries the v4 semantics too, not the v3 ones.
    const inKind = await readOwed(
      fakeRpc(
        chainOf([
          contractFake("owed-v4-tracker-inkind", "ArgusV4RewardTracker", TRACKER, {
            answers: {[SEL.withdrawableOf]: {result: ret(w(owed))}},
          }),
        ])
      ),
      {kind: "v4hooked", tracker: TRACKER, rewardMode: 2, payoutDecimals: 6},
      [HOLDER]
    );
    assert.equal(inKind.scale, 18, "an IN_KIND payout is the launch token's 18dp");
    assert.equal(inKind.comparableToGas, false, "and it has no price, so it must not be compared against gas");

    // THE CONTROL, disarmed by being genuinely v3: the same call against the v3
    // tracker uses the v3 selector and works. So the assertion above is about
    // the LINE and not about one of the two selectors being broken.
    const v3Tracker = fakeRpc(
      chainOf([
        contractFake("owed-v3-tracker", "ArgusDividendTracker", TRACKER, {
          answers: {[SEL.withdrawableDividendOf]: {result: ret(w(owed))}},
        }),
      ])
    );
    const v3 = await readOwed(v3Tracker, {kind: "v3", tracker: TRACKER, rewardMode: null, payoutDecimals: null}, [HOLDER]);
    assert.equal(v3.holders[0].owedRaw, owed);
    assert.equal(v3.scale, 18, "a v3 payout is a native call{value:}, always 18dp");
  });

  // --- the creator share, which is on a different contract here -------------

  /**
   * `ArgusV4HookedLocker` declares thirteen functions and `creator()` is not one
   * of them. The creator address, the split, the parked payouts and `claim()`
   * are all the SPLITTER's on this line. A keeper that kept asking the locker
   * would get a revert and report "creator() unreadable" forever on a launch
   * whose creator is one call away - and `planCollect` would then crank it with
   * `ctx.creatorRoute.strands` never set, so the stranding trap could not fire
   * on the only line that has a tax to strand.
   *
   * KILLED BY: `M32-creator-always-on-the-locker`.
   */
  it("reads the hooked creator off the splitter, and the parked balance in 6dp", async () => {
    const CREATOR = TRACKER;
    const parked6 = 7_000_000n; // 7 USDC, in the splitter's own units
    /**
     * 🔴 WHICH SPLITTER THIS IS, READ RATHER THAN ASSUMED. This fixture used to
     * assert `claim(address)` was ABSENT, standing for the frozen generation,
     * and said the day the shipped splitter grew it this line would fail and
     * the fixture would have to say which generation it means. It grew it.
     * Measured on Arc on 2026-09-11, `claim(address)` then `claim()` sent from
     * the zero address to each hooked Portal's `splitterImpl()`:
     *
     *   Portal #5  0x05e9a405  claim(address) NothingToClaim, claim() empty revert
     *   Portal #6  0x6c8f50b8  claim(address) NothingToClaim, claim() empty revert
     *   JOAN pad   0x0Bf404B3  claim(address) empty revert,   claim() NothingToClaim
     *   bond pad   0x8557DF2c  claim(address) empty revert,   claim() NothingToClaim
     *
     * The in-tree `ArgusV4HookedSplitter` is the #5 generation: its compiled ABI
     * declares `claim(address)` and not `claim()`, and it pays the quote with a
     * full-gas native call that ends `if (!ok) revert TransferFailed()`. So it is
     * bound to that artifact and answers as that bytecode does: an IN_KIND
     * tracker's `receive()` refuses native, so the claim reverts
     * `TransferFailed()`; a QUOTE tracker's accepts it. The frozen generation
     * gets its own double below, unbound because its source is not in this tree.
     */
    const TRANSFER_FAILED = {error: {code: 3, message: "execution reverted", data: sig4("TransferFailed()")}};
    // One tracker double for both generations below, written once so its
    // binding appears once (prove-rpc-fakes rebinds it by that literal).
    const routeTracker = (mode) =>
      contractFake("route-hooked-tracker", "ArgusV4RewardTracker", CREATOR, {
        answers: {
          [SEL.trackerMode]: {result: ret(w(mode))},
          [SEL.payoutAsset]: {result: ret(aWord(TRACKER))},
        },
      });
    const hookedRoute = (mode) =>
      chainOf([
        contractFake("route-hooked-splitter", "ArgusV4HookedSplitter", SPLITTER, {
          answers: {
            [SEL.creator]: {result: ret(aWord(CREATOR))},
            [SEL.claimableQuote6]: {result: ret(w(parked6))},
            [SEL.claimFor]: () => (mode === 1 ? {result: ret(w(parked6), w(0))} : TRANSFER_FAILED),
          },
        }),
        routeTracker(mode),
      ]);
    const launch = {locker: LOCKER, splitter: SPLITTER, kind: "v4hooked", symbol: "HOOKED"};

    const inKind = await inspectCreatorRoute(fakeRpc(hookedRoute(2)), launch);
    assert.equal(inKind.creatorSource, "splitter", "the subject must be the splitter, not the locker");
    assert.equal(inKind.creatorSubject, SPLITTER);
    assert.equal(inKind.creator, CREATOR);
    assert.equal(inKind.strands, true, "an IN_KIND tracker in the splitter's creator slot strands, as on the frozen locker");
    assert.equal(inKind.ok, false);
    // On this generation the claim EXISTS and fails for this creator, which is
    // a different reason from the frozen one's, and the row says which.
    assert.equal(inKind.claimSelector, "claim(address)");
    assert.equal(inKind.claimable, false);
    assert.match(inKind.why, /the claim reverted for this creator \(custom error 0x90b8ec18\)/);

    // THE FROZEN GENERATION, still live under JOAN and the bond pad: no
    // claim(address) at all, so the probe reverts with no data and the keeper
    // must read that as "predates claim(address)", not as a refusal.
    const frozenRoute = () =>
      chainOf([
        unboundFake(
          "route-frozen-splitter",
          SPLITTER,
          "the frozen hooked splitter (0x0Bf404B3 under JOAN, 0x8557DF2c under the bond pad) whose source is not in this tree; measured to revert claim(address) with no data",
          (data) => {
            const sel = data.slice(0, 10);
            if (sel === SEL.creator) return {result: ret(aWord(CREATOR))};
            if (sel === SEL.claimableQuote6) return {result: ret(w(parked6))};
            if (sel === SEL.claimFor) return REVERT_NO_DATA;
            throw fidelityFailure(`the frozen splitter double was sent ${sel}, which it does not model`);
          }
        ),
        routeTracker(2),
      ]);
    const frozen = await inspectCreatorRoute(fakeRpc(frozenRoute()), launch);
    assert.equal(frozen.strands, true);
    assert.equal(frozen.claimSelector, "claim()");
    assert.match(frozen.why, /predates claim\(address\)/);
    // 🔴 THE SCALE. The splitter parks 6dp quote where the locker parks 18dp
    // native, and the refusal's sentence is formatted from an 18dp figure. Read
    // as 18dp this would print 0.000000000007 USDC instead of 7.
    assert.equal(inKind.parkedRaw, parked6);
    assert.equal(inKind.parkedDecimals, 6);
    assert.equal(inKind.parkedNative18, 7n * 10n ** 18n, "7 USDC at 6dp is 7e18 native, not 7e6");
    assert.match(inKind.why, /7\.0+ USDC|7 USDC/);

    // THE CONTROL, same shape disarmed: a QUOTE tracker in the same slot on the
    // same splitter is NOT refused. So the refusal turns on the mode and not on
    // the subject having moved.
    const quote = await inspectCreatorRoute(fakeRpc(hookedRoute(1)), launch);
    assert.equal(quote.creatorSource, "splitter");
    assert.equal(quote.strands, false);
    assert.equal(quote.ok, true);

    // And a hooked launch whose struct gave no splitter is a REFUSAL, never a
    // fallback to the locker: where the creator share goes is unknown, which is
    // not the same fact as "it goes to an EOA".
    const noSplitter = await inspectCreatorRoute(fakeRpc(hookedRoute(1)), {...launch, splitter: null});
    assert.equal(noSplitter.ok, false);
    assert.equal(noSplitter.strands, null);
    assert.match(noSplitter.why, /gave no splitter address/);
  });

  // --- the second crank stage ----------------------------------------------

  /**
   * 🔴 `collect()` DELIVERS NOTHING ON THIS LINE, AND (0,0) MEANS THREE THINGS.
   *
   * The locker forwards its whole balance to the splitter and stops; the split,
   * the burn, the creator payment, the tracker funding and the liquidity add all
   * happen in `splitter.distribute()`, which nothing calls on its own. And that
   * function returns `(0, 0)` for an unbound range, for nothing-to-do, AND for a
   * crank whose only work is retrying a parked principal - three facts, one
   * return value, which is this tool's own defect class inside the contract it
   * wants to call.
   *
   * KILLED BY: `M33-splitter-zero-is-nothing-to-do`.
   */
  it("tells an unbound splitter, an idle one and a parked principal apart", async () => {
    const splitterFake = ({bound = 1n, pendingQ = 0n, pendingT = 0n, quote6 = 0n, token18 = 0n}) => {
      const r = fakeRpc(
        chainOf([
          contractFake("splitter-stage", "ArgusV4HookedSplitter", SPLITTER, {
            answers: {
              [SEL.rangeBound]: {result: ret(w(bound))},
              [SEL.pendingPrincipalQuote6]: {result: ret(w(pendingQ))},
              [SEL.pendingPrincipalToken18]: {result: ret(w(pendingT))},
              [SEL.splitterDistribute]: {result: ret(w(quote6), w(token18))},
            },
          }),
        ])
      );
      r.estimateGas = async () => ({ok: true, gas: 250_000n});
      return r;
    };
    const launch = {kind: "v4hooked", symbol: "HOOKED", token: TOKEN, splitter: SPLITTER};
    const ctx = {gasPriceWei: 40n * 10n ** 9n, gasBudgetMultiple: 100n};

    // 1. UNBOUND. A problem, not a hold: everything forwarded here is stuck.
    const unbound = await planSplitterDistribute(splitterFake({bound: 0n}), launch, ctx);
    assert.equal(unbound.ok, false, "an unbound splitter must be REPORTED, so the run exits non-zero");
    assert.equal(unbound.act, false);
    assert.equal(unbound.rangeBound, false);
    assert.match(unbound.why, /RANGE IS NOT BOUND/);

    // 2. IDLE. The control for 1 and for 3: the identical (0,0) return, bound,
    // with nothing parked, is an ordinary hold with ok: true.
    const idle = await planSplitterDistribute(splitterFake({}), launch, ctx);
    assert.equal(idle.ok, true);
    assert.equal(idle.act, false);
    assert.match(idle.why, /nothing unaccounted/);

    // 3. PARKED PRINCIPAL. Same (0,0) return as 2, and it MUST crank: re-running
    // distribute() is the only thing that ever moves an add that failed.
    const parked = await planSplitterDistribute(
      splitterFake({pendingQ: 500n * 10n ** 6n, pendingT: 12n}),
      launch,
      ctx
    );
    assert.equal(parked.ok, true);
    assert.equal(parked.act, true, "a (0,0) return with parked principal is WORK, not idleness");
    assert.match(parked.why, /PRINCIPAL are parked/);
    assert.equal(parked.calldata, SEL.splitterDistribute);

    // 4. REVENUE. Decided on value against gas, like every other crank here.
    const rich = await planSplitterDistribute(splitterFake({quote6: 500n * 10n ** 6n}), launch, ctx);
    assert.equal(rich.ok, true);
    assert.equal(rich.act, true);
    assert.equal(rich.quoteNative18, 500n * 10n ** 18n);

    // 5. And the value test is real: a harvest below its own gas cost holds.
    const poor = await planSplitterDistribute(splitterFake({quote6: 1n}), launch, ctx);
    assert.equal(poor.ok, true);
    assert.equal(poor.act, false);
  });

  /**
   * The reward-tracker double the two distribute tests share, declared once so
   * `"<id>", "<Contract>"` appears exactly once in this file - which is what
   * `prove-rpc-fakes.mjs` rebinds to show the double itself can fail.
   */
  const distributeTracker = (payoutDecimals) =>
    fakeRpc(
      chainOf([
        contractFake("distribute-tracker", "ArgusV4RewardTracker", TRACKER, {
          answers: {
            [SEL.totalShares]: {result: ret(w(1000))},
            [SEL.heldPayout]: {result: ret(w(0))},
            [SEL.payoutDecimals]: payoutDecimals,
            [SEL.withdrawableOf]: {result: ret(w(0))},
          },
        }),
      ])
    );

  // --- who the splitter will actually fund ---------------------------------

  /**
   * TWO CONTRACTS HOLD A `rewardTracker` AND ONLY ONE OF THEM PAYS.
   * `readTokenParts` reads the TOKEN's, which accounts every holder's share. The
   * dividend bucket of every harvest is delivered by
   * `ArgusV4HookedSplitter._fundTracker`, which reads the SPLITTER's own field -
   * set once in `initialize` inside a `try` around the token's getter, so a
   * splitter initialized before the token wired its rewards holds `address(0)`
   * while the token holds a real tracker. `_weights` has a live reroute for that
   * state. A keeper reading only the token would crank `syncDeposit()` and
   * `distribute()` on a tracker nothing will ever fund, forever, `ok: true`.
   *
   * KILLED BY: `M40-splitter-tracker-taken-on-trust`.
   */
  it("reports when the token and the splitter disagree about who pays the holders", async () => {
    const OTHER = "0xdead000000000000000000000000000000000001";
    // ONE factory, ONE binding literal. `prove-rpc-fakes.mjs` rebinds
    // `"<id>", "<Contract>"` and requires it to appear exactly once, so a double
    // used by four cases is built in one place - the same shape `routeChain`
    // uses for the stranding block.
    const chainWith = (answer) =>
      fakeRpc(chainOf([contractFake("splitter-tracker", "ArgusV4HookedSplitter", SPLITTER, {answers: {[SEL.rewardTracker]: answer}})]));

    // THE CONTROL FIRST, because it is the live case: they agree, and agreement
    // is silent. Measured on JOAN at head 19,676,281 - both answer 0xb9df68b8.
    const agree = await readSplitterTracker(
      chainWith({result: ret(aWord(TRACKER))}),
      "v4hooked",
      {token: TOKEN, splitter: SPLITTER, tracker: TRACKER}
    );
    assert.equal(agree.fields.splitterTracker, TRACKER);
    assert.deepEqual(agree.problems, [], "agreement must not be reported as a disagreement");

    // The disagreement, which is the whole point.
    const split = await readSplitterTracker(
      chainWith({result: ret(aWord(OTHER))}),
      "v4hooked",
      {token: TOKEN, splitter: SPLITTER, tracker: TRACKER}
    );
    assert.equal(split.fields.splitterTracker, OTHER);
    assert.equal(split.problems.length, 1);
    assert.match(split.problems[0], /disagreeing about who its\s+holders are paid through|disagreeing/);

    // 🔴 AND `address(0)` ON THE SPLITTER IS THE REAL SHAPE OF THIS BUG - it is
    // the state `_weights` reroutes for, so it must be a REPORTED disagreement
    // and never a quiet null.
    const rerouted = await readSplitterTracker(
      chainWith({result: ret(w(0))}),
      "v4hooked",
      {token: TOKEN, splitter: SPLITTER, tracker: TRACKER}
    );
    assert.equal(rerouted.fields.splitterTracker, null);
    assert.equal(rerouted.problems.length, 1);

    // An unreadable answer is its own fact, not a disagreement and not a null.
    const unreadable = await readSplitterTracker(
      chainWith({error: {code: 3, message: "execution reverted", data: "0x"}}),
      "v4hooked",
      {token: TOKEN, splitter: SPLITTER, tracker: TRACKER}
    );
    assert.equal(unreadable.fields.splitterTracker, null);
    assert.ok(unreadable.fields.splitterTrackerUnreadable);
    assert.match(unreadable.problems[0], /UNKNOWN/);

    // And the two lines that have no splitter must not acquire the read.
    const v4 = await readSplitterTracker(fakeRpc(chainOf([])), "v4", {token: TOKEN, tracker: TRACKER});
    assert.deepEqual(v4, {fields: {}, problems: []});
  });

  // --- the payout scale, and the holders that went missing -----------------

  /**
   * 🔴 `payoutDecimals` WAS NEVER SET BY ANYTHING. `readOwed` took
   * `payoutDecimals ?? 6` and the field was threaded from `keeper.mjs` through
   * `holderReader` as `undefined` on every launch that has ever existed. The `6`
   * was right for `0x3600` by luck; `holders.mjs`'s own header calls a wrong
   * value here "a 1e12 error in whichever direction it slipped".
   *
   * KILLED BY: `M41-payout-scale-defaulted-not-read`.
   */
  it("reads the payout scale off the tracker, and refuses when it cannot", async () => {
    const HOLDER_A = "0xb0b0000000000000000000000000000000000001";
    const launch = {kind: "v4hooked", symbol: "HOOKED", token: TOKEN, tracker: TRACKER, rewardMode: 1};
    const ctx = {gasPriceWei: 40n * 10n ** 9n, minPayoutMultiple: 2n};
    const reader = (rpc) => async (tracker, l) =>
      ({ok: true, ...(await readOwed(rpc, {kind: l.kind, tracker, rewardMode: l.rewardMode, payoutDecimals: l.payoutDecimals}, [HOLDER_A]))});

    const rpc18 = distributeTracker({result: ret(w(18))});
    const eighteen = await planDistribute(rpc18, launch, ctx, reader(rpc18));
    assert.equal(eighteen.ok, true);
    assert.equal(eighteen.payoutDecimals, 18, "the scale must come from the tracker, not from a default");

    // THE CONTROL, identical but for the tracker's own answer.
    const rpc6 = distributeTracker({result: ret(w(6))});
    const six = await planDistribute(rpc6, launch, ctx, reader(rpc6));
    assert.equal(six.ok, true);
    assert.equal(six.payoutDecimals, 6);

    // And a scale that could not be read is a REFUSAL, because guessing it is
    // the 1e12 error the units comment warns about.
    const rpcX = distributeTracker({error: {code: 3, message: "execution reverted", data: "0x"}});
    const refused = await planDistribute(rpcX, launch, ctx, reader(rpcX));
    assert.equal(refused.ok, false);
    assert.match(refused.why, /payoutDecimals\(\) COULD NOT BE READ/);
  });

  /**
   * 🔴 AN UNREADABLE HOLDER WAS BEING FILTERED AWAY BY ARITHMETIC. `readOwed`
   * records `owedRaw: null` plus a reason for every read that did not answer,
   * and then every consumer starts `filter(h => h.owedRaw !== null && ...)` - so
   * a tracker whose whole holder set was unreadable produced "no holder is owed
   * anything" with `ok: true` and exit 0. One function away from the refusal
   * written at the top of `planDistribute` for the tracker ADDRESS, and the
   * exact result a v3 selector sent to a v4 tracker would produce.
   *
   * KILLED BY: `M42-unreadable-holders-are-owed-nothing`.
   */
  it("will not call a holder it could not read a holder who is owed nothing", async () => {
    const HOLDER_A = "0xb0b0000000000000000000000000000000000001";
    const launch = {kind: "v4hooked", symbol: "HOOKED", token: TOKEN, tracker: TRACKER, rewardMode: 1};
    const ctx = {gasPriceWei: 40n * 10n ** 9n, minPayoutMultiple: 2n};

    const unreadableReader = async () => ({
      ok: true,
      holders: [{address: HOLDER_A, owedRaw: null, unreadable: "execution reverted"}],
      scale: 6,
      comparableToGas: true,
    });
    const blind = await planDistribute(distributeTracker({result: ret(w(6))}), launch, ctx, unreadableReader);
    assert.equal(blind.ok, false, "a holder set that could not be read must not report as an honest zero");
    assert.equal(blind.act, false);
    assert.equal(blind.unreadableHolders, 1);
    assert.match(blind.why, /COULD NOT BE READ/);
    assert.match(blind.why, /not "they are owed nothing"/);

    // THE CONTROL, the same shape disarmed: one holder, READ, owed nothing. Same
    // sentence at the end, and `ok: true`, because that is a measurement.
    const readableReader = async () => ({
      ok: true,
      holders: [{address: HOLDER_A, owedRaw: 0n}],
      scale: 6,
      comparableToGas: true,
    });
    const seen = await planDistribute(distributeTracker({result: ret(w(6))}), launch, ctx, readableReader);
    assert.equal(seen.ok, true);
    assert.equal(seen.unreadableHolders, 0);
    assert.equal(seen.why, "no holder is owed anything");
  });

  // --- the armed path, where a third action means a third address ----------

  /**
   * 🔴 A NEW ACTION IS NOT FINISHED WHEN IT PLANS. `broadcast` resolved its
   * target with `a.action === "collect" ? a.locker : a.tracker`, so
   * `splitter-distribute` fell to `a.tracker` - a field that row does not carry
   * - and an ARMED keeper would have built a transaction with `to: undefined`.
   * The dry run this stage was developed against never touched that line.
   *
   * KILLED BY: `M35-splitter-sends-to-the-tracker-slot`.
   */
  it("sends a splitter crank to the splitter, and refuses a row with no target at all", async () => {
    const seen = [];
    const rpc = {async call() { return {ok: true, ret: ret(w(500n * 10n ** 6n), w(0))}; }};
    const actions = [
      {action: "splitter-distribute", ok: true, act: true, splitter: SPLITTER, symbol: "HOOKED", calldata: SEL.splitterDistribute},
      // THE CONTROL: the two older actions still go where they always did, so a
      // fix to the new branch cannot be quietly re-routing the old ones.
      {action: "collect", ok: true, act: true, locker: LOCKER, quoteIsToken0: true, cost: 0n, calldata: SEL.collect},
    ];
    const problems = [];
    await broadcast({
      actions, rpc, url: "http://x", rpcEnvName: "R", flags: {real: [], shown: []}, quiet: true, problems,
      send: (tx) => { seen.push(tx.to); return {transactionHash: "0xsent", gasUsed: "1", logs: [{topics: [TOPIC_.distributed]}]}; },
    });
    assert.deepEqual(seen, [SPLITTER, LOCKER], "a splitter crank must be addressed to the splitter");
    assert.equal(problems.length, 0);

    // And a plan row with no address at all is REPORTED and skipped, never sent
    // to `undefined`. This is the planner's defect and it says so.
    const orphan = [{action: "splitter-distribute", ok: true, act: true, splitter: null, symbol: "ORPHAN", calldata: SEL.splitterDistribute}];
    const orphanProblems = [];
    const orphanSent = [];
    await broadcast({
      actions: orphan, rpc, url: "http://x", rpcEnvName: "R", flags: {real: [], shown: []}, quiet: true,
      problems: orphanProblems,
      send: (tx) => { orphanSent.push(tx.to); return {transactionHash: "0x0", gasUsed: "1", logs: []}; },
    });
    assert.deepEqual(orphanSent, [], "nothing may be broadcast when the target could not be resolved");
    assert.equal(orphanProblems.length, 1);
    assert.match(orphanProblems[0], /NO TARGET ADDRESS/);
  });

  // --- the carry, and why one crank was never a drain ----------------------

  /**
   * THE BUG THIS SUITE DID NOT HAVE A TEST FOR, AND THE ONE A CREATOR REPORTED.
   *
   * `distribute()` may swap at most 5,000 ppm of in-range depth per 8 blocks,
   * so one crank takes one slice and announces the rest as `carriedQuote6` /
   * `carriedToken18`. The keeper sent exactly one crank per hourly pass, so a
   * splitter accruing faster than 0.5% of depth per hour carried forever.
   *
   * Measured on POTATO on 2026-09-12: the burn ran perfectly every ~1.4h while
   * the carry CLIMBED from $542 to $602 over eight hours, with ~5% of supply
   * stuck behind it. Nothing was broken; nothing was finishing either.
   */
  it("decodes the carry off a Distributed receipt, and says nothing when there is no such log", () => {
    const data = ret(w(13781911n), w(1205847830047335237300364n), w(601987267n), w(52670854913635725343272277n));
    const got = carriedFromReceipt({logs: [{topics: [TOPIC_.distributed], data}]});
    assert.equal(got.quote6, 601987267n, "carriedQuote6 is word 2, not word 0");
    assert.equal(got.token18, 52670854913635725343272277n, "carriedToken18 is word 3");

    // A receipt with no Distributed, and one whose log carries no data, are both
    // "unknown" rather than "zero". A zero would end the drain claiming success.
    assert.equal(carriedFromReceipt({logs: []}), null);
    assert.equal(carriedFromReceipt({logs: [{topics: [TOPIC_.distributed]}]}), null);
    assert.equal(carriedFromReceipt(undefined), null);
  });

  /**
   * The drain keeps cranking while the carry falls, and STOPS THE MOMENT IT IS
   * ZERO - not one crank later. Each repeat is spaced, because the thing that
   * makes a multi-crank campaign safe is arbitrage time between cranks and the
   * contract can only enforce a floor on it.
   */
  it("cranks a splitter until its carry is gone, spacing every repeat", async () => {
    const carries = [600n, 400n, 200n, 0n];
    let i = 0;
    const slept = [];
    const sent = [];
    const rpc = {async call() { return {ok: true, ret: ret(w(500n * 10n ** 6n), w(0)) }; }};
    const problems = [];
    const actions = [
      {action: "splitter-distribute", ok: true, act: true, splitter: SPLITTER, symbol: "POTATO", calldata: SEL.splitterDistribute},
    ];
    await broadcast({
      actions, rpc, url: "http://x", rpcEnvName: "R", flags: {real: [], shown: []}, quiet: true, problems,
      sleep: async (ms) => { slept.push(ms); },
      send: (tx) => {
        const c = carries[Math.min(i, carries.length - 1)];
        i += 1;
        sent.push(tx.to);
        return {
          transactionHash: `0xsent${i}`, gasUsed: "1",
          logs: [{topics: [TOPIC_.distributed], data: ret(w(1n), w(1n), w(c), w(0n))}],
        };
      },
    });
    assert.equal(sent.length, 4, "one opening crank plus three repeats, stopping when the carry reached zero");
    assert.equal(slept.length, 3, "every repeat is spaced, and the opening crank is not");
    assert.deepEqual([...new Set(slept)], [DRAIN_SPACING_MS]);
    assert.equal(actions[0].drain.cranks, 3);
    assert.equal(actions[0].drain.carriedQuote6, 0n);
    assert.equal(problems.length, 0, "a drain that finished is not a problem");
  });

  /**
   * TWO WAYS TO STOP THAT ARE NOT "the carry reached zero", and both must bound
   * the gas. A campaign is capped per pass whatever the chain says, and a crank
   * that does not move the carry is not made truer by sending it nine more times.
   */
  it("bounds one pass to DRAIN_MAX_CRANKS, and gives up when a crank makes no progress", async () => {
    const rpc = {async call() { return {ok: true, ret: ret(w(500n * 10n ** 6n), w(0)) }; }};
    const mk = (carryFor) => {
      const sent = [];
      const actions = [
        {action: "splitter-distribute", ok: true, act: true, splitter: SPLITTER, symbol: "POTATO", calldata: SEL.splitterDistribute},
      ];
      return {actions, sent, run: (problems) => broadcast({
        actions, rpc, url: "http://x", rpcEnvName: "R", flags: {real: [], shown: []}, quiet: true, problems,
        sleep: async () => {},
        send: (tx) => {
          sent.push(tx.to);
          return {
            transactionHash: `0x${sent.length}`, gasUsed: "1",
            logs: [{topics: [TOPIC_.distributed], data: ret(w(1n), w(1n), w(carryFor(sent.length)), w(0n))}],
          };
        },
      })};
    };

    // A carry that always falls a little, and so never reaches zero: the cap is
    // what ends the pass, and the remainder rides to the next hour.
    const capped = mk((n) => 10_000n - BigInt(n));
    const cappedProblems = [];
    await capped.run(cappedProblems);
    assert.equal(capped.sent.length, DRAIN_MAX_CRANKS + 1, "one opening crank plus at most DRAIN_MAX_CRANKS repeats");
    assert.match(capped.actions[0].drain.stopped, /per-pass cap/);
    assert.equal(cappedProblems.length, 0);

    // A carry that does not move: depth collapsed, the swap reverted inside the
    // splitter's own try, or fees arrived as fast as the crank took them. One
    // repeat proves it and the rest would only spend gas saying the same thing.
    const stuck = mk(() => 10_000n);
    const stuckProblems = [];
    await stuck.run(stuckProblems);
    assert.equal(stuck.sent.length, 2, "the opening crank, one repeat to establish no progress, and stop");
    assert.match(stuck.actions[0].drain.stopped, /did not reduce the carry/);
  });

  /**
   * `ArgusV4HookedSplitter.distribute()` SUCCEEDS ON NOTHING - its own natspec
   * says so and names `collect()` as the precedent - so an `ok`-only recheck can
   * never see a lost race, which is the defect `recheckVerdict` was written for
   * on the first crank that had it.
   *
   * KILLED BY: `M36-splitter-lost-race-sends-anyway`.
   */
  it("sees a lost splitter race, and still retries a parked principal through one", () => {
    const revenue = {action: "splitter-distribute", principalOnly: false};
    const principal = {action: "splitter-distribute", principalOnly: true};
    const zero = {ok: true, ret: ret(w(0), w(0))};
    const some = {ok: true, ret: ret(w(500n * 10n ** 6n), w(0))};

    const lost = recheckVerdict(revenue, zero);
    assert.equal(lost.send, false, "a revenue plan that now simulates to (0,0) lost its race");
    assert.match(lost.why, /another keeper distributed this splitter/);

    // THE CONTROL, same action and same verdict function, disarmed by the state
    // still being there: it sends.
    const held = recheckVerdict(revenue, some);
    assert.equal(held.send, true);

    // 🔴 AND THE THIRD MEANING OF (0,0) SURVIVES THE RECHECK. A parked principal
    // is spent by the call without appearing in its return, so this recheck
    // CANNOT distinguish "still parked" from "already delivered" - and declining
    // would leave a failed liquidity add parked forever whenever it was
    // ambiguous. It sends, and the reason says the recheck confirmed nothing.
    const retry = recheckVerdict(principal, zero);
    assert.equal(retry.send, true, "a principal retry must not be mistaken for a lost race");
    assert.match(retry.why, /CANNOT tell an unchanged parked principal/);

    // A short answer is a problem, not a hold.
    const short = recheckVerdict(revenue, {ok: true, ret: ret(w(0))});
    assert.equal(short.send, false);
    assert.ok(short.problem);
  });

  /**
   * A status-1 receipt is not evidence that a splitter split anything:
   * `distribute()` returns early on an unbound range and on an empty splitter,
   * and both of those succeed. And the splitter's `PayFailed` is a DIFFERENT
   * event from the tracker's - `(address,address,uint256)` against
   * `(address,uint256)` - so counting it with the tracker's topic returns 0
   * every time, which is a claim rather than a count.
   *
   * KILLED BY: `M37-a-splitter-receipt-is-proof-of-a-split`.
   */
  it("reads Distributed and the splitter's own PayFailed off a splitter receipt", () => {
    const a = {action: "splitter-distribute"};

    const didNothing = receiptOutcome(a, {logs: []});
    assert.equal(didNothing.problem, true, "no Distributed event means the crank split NOTHING");
    assert.match(didNothing.why, /split NOTHING/);

    // THE CONTROL: the same action with a Distributed log is not a problem.
    const worked = receiptOutcome(a, {logs: [{topics: [TOPIC_.distributed]}, {topics: [TOPIC_.paid]}]});
    assert.equal(worked.problem, undefined);
    assert.equal(worked.paid, 1);
    assert.equal(worked.payFailed, 0);

    // The splitter's three-argument PayFailed must COUNT. Under the tracker's
    // topic this reads 0 parked payouts on a receipt that parked one.
    const parked = receiptOutcome(a, {logs: [{topics: [TOPIC_.distributed]}, {topics: [TOPIC_.splitterPayFailed]}]});
    assert.equal(parked.payFailed, 1, "a parked splitter payout must not be invisible");
    assert.match(parked.why, /PARKED/);
    assert.notEqual(TOPIC_.payFailed, TOPIC_.splitterPayFailed, "two events, two topics");
  });

  /**
   * THE OTHER TWO LINES DO NOT ACQUIRE A STAGE THEY DO NOT HAVE. The control for
   * the whole block: `planSplitterDistribute` is called for every launch rather
   * than behind a branch on the kind, so it has to be inert on v3 and v4 - and
   * inert with `ok: true`, because "this line has no splitter" is a fact and not
   * a failure to measure.
   */
  it("is inert on the two lines that split inside collect()", async () => {
    const nowhere = fakeRpc(chainOf([]));
    for (const kind of ["v3", "v4"]) {
      const r = await planSplitterDistribute(nowhere, {kind, symbol: "OLD", token: TOKEN}, {gasPriceWei: 1n, gasBudgetMultiple: 100n});
      assert.equal(r.ok, true, `${kind} must not be reported as a problem for lacking a splitter`);
      assert.equal(r.act, false);
      assert.match(r.why, /has no splitter/);
    }
    assert.equal(nowhere.calls, 0, "and it must not have sent a single call to find that out");
  });
});

// ------------------------------------------------------------- rehearsal --

/**
 * THE SEND PATH IS THE PART A DRY RUN NEVER REACHES, AND IT IS WHERE THE LAST
 * TWO DEFECTS OF THIS ENGAGEMENT WERE.
 *
 * `keeper.mjs` returns before `broadcast()` unless it is armed, so target
 * resolution, the calldata and the pre-send re-simulation first execute on the
 * day somebody sets `FEE_KEEPER_SEND=1`. That is how a new action shipped
 * resolving its address to `undefined` and how a crank that succeeds on nothing
 * shipped with no lost-race check: both were proved by unit tests against
 * doubles and neither had ever run against a chain.
 *
 * `--rehearse` runs every one of those steps against live state and then STOPS,
 * by not calling `send` at all rather than by asking it not to send.
 */
// ---------------------------------------------------------------- Portal #6 --

/**
 * 🔴 PORTAL #6 LETS A LAUNCH NAME ITS OWN QUOTE, AND EVERY QUOTE AMOUNT THIS
 * KEEPER SCALES WAS SCALED AS USDC.
 *
 * `ArgusV4Portal6.launches(token)` returns ELEVEN words - Portal #5's ten, then
 * `address quoteAsset` - and declares `LAUNCH_STRUCT_WORDS() == 11`. Before the
 * eleven-word shape existed `padShape` refused the pad whole, so every #6
 * launch's creator, treasury and holder payouts would never have been cranked.
 * Once it exists, the quote's decimals are a per-launch read: an 18-decimal
 * quote scaled at USDC's six is a 1e12 overstatement that decodes cleanly. And
 * a quote that is not `0x3600` is not the gas token, so "is this harvest worth
 * its gas" stops being a comparison within one currency. SPEC_PORTAL6 §2.6.
 */
describe("Portal #6: the launch names its own quote", () => {
  const PAD6 = "0x6666000000000000000000000000000000000006";
  const TOKEN6 = "0x6666000000000000000000000000000000000007";
  const CREATOR6 = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4";
  const LOCKER6 = "0x6666000000000000000000000000000000000003";
  // The low 14 bits are the mined `0x2044`, which `decodeBounds` requires of
  // every hooked launch: #6 deploys the same `ArgusV4TaxHook` blob.
  const HOOK6 = "0x6666000000000000000000000000000000002044";
  const SPLITTER6 = "0x6666000000000000000000000000000000000005";
  const TRACKER6 = "0x6666000000000000000000000000000000000011";
  const WETH = "0x6666000000000000000000000000000000000018"; // an approved 18-decimal quote
  const USDT = "0x6666000000000000000000000000000000000066"; // an approved 6-decimal quote that is not 0x3600
  const USDC6 = FIXED_QUOTE.asset;
  const HOLDER6 = "0xb0b0000000000000000000000000000000000006";
  const ZEROA = "0x0000000000000000000000000000000000000000";
  const WHY6 =
    "stands in for ArgusV4Portal6 (feat/portal6-quote-allowlist 763b8fd), which is not in this tree's src/; " +
    "its compiled launches() returns eleven named words and it declares LAUNCH_STRUCT_WORDS() = 11";

  /** An ABI-encoded `string` return. */
  const str = (s) => ret(w(32), w(s.length), Buffer.from(s).toString("hex").padEnd(64, "0"));

  /** The eleven words a Portal #6 launch returns, in the struct's own order. */
  const elevenWords = ({quote = WETH} = {}) =>
    ret(
      aWord(CREATOR6), //                        0 creator
      w(403400), //                              1 tickStart
      w(1), //                                   2 tokenIsToken0
      aWord(LOCKER6), //                         3 locker
      aWord(HOOK6), //                           4 hook
      aWord(SPLITTER6), //                       5 splitter
      w(300), //                                 6 buyTaxBps
      w(500), //                                 7 sellTaxBps
      w(6978), //                                8 positionId
      w(376400), //                              9 tickBond
      aWord(quote) //                            10 quoteAsset
    );
  /** The same record without word 10: exactly what a ten-word Portal returns. */
  const tenOf = (eleven) => eleven.slice(0, 2 + 64 * 10);

  /** A Portal #6 launch as `readPadLaunches` hands it on, quote read. */
  const launchIn = (quoteAsset, quoteDecimals, quoteSymbol) => ({
    kind: "v4hooked",
    launchWords: 11,
    symbol: "SIX",
    token: TOKEN6,
    locker: LOCKER6,
    splitter: SPLITTER6,
    quoteAsset,
    quoteDecimals,
    quoteSymbol,
  });

  const splitterStage = ({quoteRaw = 0n, pendingQ = 0n} = {}) => {
    const r = fakeRpc(
      chainOf([
        contractFake("portal6-splitter-stage", "ArgusV4HookedSplitter", SPLITTER6, {
          answers: {
            [SEL.rangeBound]: {result: ret(w(1))},
            [SEL.pendingPrincipalQuote6]: {result: ret(w(pendingQ))},
            [SEL.pendingPrincipalToken18]: {result: ret(w(0))},
            [SEL.splitterDistribute]: {result: ret(w(quoteRaw), w(0))},
          },
        }),
      ])
    );
    r.estimateGas = async () => ({ok: true, gas: 250_000n});
    return r;
  };

  const ctx = {gasPriceWei: 40n * 10n ** 9n, gasBudgetMultiple: 100n, maxIdleSeconds: 6 * 3600};

  /**
   * 🔴 THE ELEVEN-WORD SHAPE HAS NO ARTIFACT IN THIS TREE TO BE PINNED AGAINST.
   * Its output names are RECORDED here, verbatim, from the compiled
   * `ArgusV4Portal6` at `feat/portal6-quote-allowlist` 763b8fd
   * (`out/ArgusV4Portal6.sol/ArgusV4Portal6.json`, `launches(address)`
   * outputs), and every offset the shape names is asserted against them by
   * name, unconditionally. When #6's source lands in this tree it joins
   * `PORTAL_OF` in the pin above and this copy goes.
   */
  it("pins the eleven-word shape to Portal #6's launches() outputs, by name", () => {
    const PORTAL6_LAUNCH_OUTPUTS = [
      "creator", "tickStart", "tokenIsToken0", "locker", "hook", "splitter",
      "buyTaxBps", "sellTaxBps", "positionId", "tickBond", "quoteAsset",
    ];
    const S = shape("v4hooked", 11);
    assert.ok(S, "SHAPES.v4hooked has no eleven-word layout, so every Portal #6 launch is refused");
    const FIELD_OF = {
      lockerWord: "locker",
      positionIdWord: "positionId",
      tokenIsToken0Word: "tokenIsToken0",
      hookWord: "hook",
      splitterWord: "splitter",
      buyTaxWord: "buyTaxBps",
      sellTaxWord: "sellTaxBps",
      tickBondWord: "tickBond",
      quoteAssetWord: "quoteAsset",
    };
    for (const [field, name] of Object.entries(FIELD_OF)) {
      assert.equal(
        PORTAL6_LAUNCH_OUTPUTS[S[field]],
        name,
        `SHAPES.v4hooked[11].${field} is word ${S[field]}, which Portal #6 names "${PORTAL6_LAUNCH_OUTPUTS[S[field]]}"`
      );
    }
    // APPENDED, NOT INSERTED: words 0..9 are the ten-word shape's, field for field.
    for (const f of Object.keys(FIELD_OF).filter((f) => f !== "quoteAssetWord")) {
      assert.equal(S[f], shape("v4hooked", 10)[f], `${f} must not move between the ten- and eleven-word shapes`);
    }
    // Every earlier Portal pins its quote to USDC and records none.
    for (const wd of [8, 9, 10]) assert.equal(shape("v4hooked", wd).quoteAssetWord, null);
    assert.equal(shape("v3", 10).quoteAssetWord, null);
    assert.equal(shape("v4", 5).quoteAssetWord, null);
    assert.equal(S.hasHookBond, true, "Portal #6 deploys the same ArgusV4TaxHook blob, which latches the bond");
    assert.equal(S.witnessed, false, "no Portal #6 is deployed, so this layout has never met a launch");
    assert.match(S.source, /763b8fd/);
  });

  it("reads a Portal #6 pad end to end, and takes the quote's decimals off the quote", async () => {
    const zeroEleven = ret(...Array.from({length: 11}, () => w(0)));
    const record = elevenWords();
    const rpc = fakeRpc(
      chainOf([
        unboundFake("portal6-pad", PAD6, WHY6, (data) => {
          const sel = data.slice(0, 10);
          if (sel === SEL.launches) {
            return {result: data.slice(10).toLowerCase() === aWord(ZEROA) ? zeroEleven : record};
          }
          if (sel === SEL.tokenCount) return {result: ret(w(1))};
          if (sel === SEL.launchStructWords) return {result: ret(w(11))};
          if (sel === SEL.getTokens) return {result: ret(w(32), w(1), aWord(TOKEN6))};
          if (sel === SEL.maxTaxBps) return {result: ret(w(1000))};
          // The two getters `padKind` settles the line on. #6's compiled ABI has
          // both, and has no `lockerTreasuryBps()` - which falls to the revert
          // below, exactly as it does on chain.
          if (sel === SEL.poolManager) return {result: ret(aWord("0x8366a39cc670b4001a1121b8f6a443a643e40951"))};
          if (sel === SEL.splitterImpl) return {result: ret(aWord("0x6666000000000000000000000000000000000050"))};
          return REVERT_NO_DATA;
        }),
        contractFake("portal6-token", "ArgusV4LaunchToken", TOKEN6, {
          answers: {
            [SEL.symbol]: {result: str("SIX")},
            [SEL.decimals]: {result: ret(w(18))},
            [SEL.totalSupply]: {result: ret(w(10n ** 27n))},
            [SEL.rewardTracker]: {result: ret(aWord(TRACKER6))},
            [SEL.rewardMode]: {result: ret(w(1))},
          },
        }),
        contractFake("portal6-splitter", "ArgusV4HookedSplitter", SPLITTER6, {
          answers: {[SEL.rewardTracker]: {result: ret(aWord(TRACKER6))}},
        }),
        contractFake("portal6-hook", "ArgusV4TaxHook", HOOK6, {
          answers: {[SEL.bonded]: {result: ret(w(0))}, [SEL.bondBound]: {result: ret(w(1))}},
        }),
        contractFake("portal6-quote", "IERC20Metadata", WETH, {
          answers: {[SEL.decimals]: {result: ret(w(18))}, [SEL.symbol]: {result: str("WETH")}},
        }),
      ])
    );

    // THE GATE EVERYTHING BELOW SITS BEHIND, and SPEC_PORTAL6 §2.6's last row: a
    // #6 pad classifies as the hooked line on the SAME getters, with no change
    // to the discriminator, and its declared width rides along as evidence.
    const k = await padKind(rpc, PAD6);
    assert.equal(k.kind, "v4hooked", `a Portal #6 pad must classify as the hooked line: ${k.why}`);
    assert.equal(k.launchStructWords, 11);

    const pad = await readPadLaunches(rpc, PAD6, "v4hooked");
    assert.equal(pad.ok, true, `a Portal #6 pad must be read, not refused: ${pad.why}`);
    assert.equal(pad.launchWords, 11);
    assert.equal(pad.launchWordsSource, "the pad's own LAUNCH_STRUCT_WORDS()");
    assert.equal(pad.shapeWitnessed, false, "the report must say this layout has never met a live launch");
    const L = pad.launches[0];
    assert.equal(L.ok, true, `a Portal #6 launch must decode: ${L.why}`);
    assert.equal(L.locker, LOCKER6);
    assert.equal(L.hook, HOOK6);
    assert.equal(L.splitter, SPLITTER6);
    assert.equal(L.buyTaxBps, 300);
    assert.equal(L.sellTaxBps, 500);
    assert.equal(L.positionId, 6978n, "positionId is still word 8");
    assert.equal(L.tickBond, 376400n);
    assert.equal(L.hookBondBound, true);
    assert.equal(L.quoteAsset, WETH, "word 10 is the launch's own quote");
    assert.equal(L.quoteDecimals, 18, "read off the quote, not assumed to be USDC's six");
    assert.equal(L.quoteSymbol, "WETH");
    assert.deepEqual(L.readProblems, []);
    const q = quoteOf(L);
    assert.equal(q.ok, true);
    assert.equal(q.decimals, 18);
    assert.equal(q.isGasToken, false);
  });

  /**
   * 🔴 THE DANGEROUS DIRECTION IS ELEVEN READ AS TEN. It decodes without a
   * complaint - words 0..9 are identical - and silently DROPS the quote, so an
   * 18-decimal quote goes on to be scaled at USDC's six. What stops it is the
   * pad-width guard: one pad answers one width for every key.
   */
  /**
   * 🔴 ONE BAD REGISTRY PAGE USED TO BLACK OUT AN ENTIRE PORTAL. The batched
   * `getTokens` read rejected a page whose length was not exact, or that
   * carried a zero or a duplicate, by returning `ok:false, launches:[]` for the
   * WHOLE pad. On Portal #6 that is 268 launches: no collect, no syncDeposit,
   * no distribute for any of them, because of one malformed word.
   *
   * The strictness is right and is kept: the batch result is discarded whole,
   * never repaired. What changed is the blast radius. The per-index path that
   * already existed for the unbatched case now catches the fall, so the pad is
   * read one launch at a time instead of not at all. Slow beats absent.
   *
   * The poisoned page is served to the FIRST `getTokens` only. With one token
   * the batch call and the per-index call are byte-identical, so call order is
   * the only thing that can tell them apart, and it is exactly what the
   * fallback depends on.
   *
   * KILLED BY: restoring either `return {pad, kind, ok:false, ... launches:[]}`
   * in `readPadLaunches` - the original defect, and this goes red with
   * `launches.length` 0.
   */
  it("falls back to one read per index when a registry page is malformed, instead of losing the pad", async () => {
    const zeroEleven = ret(...Array.from({length: 11}, () => w(0)));
    const record = elevenWords();
    let pages = 0;
    const rpc = fakeRpc(
      chainOf([
        unboundFake("portal6-badpage", PAD6, WHY6, (data) => {
          const sel = data.slice(0, 10);
          if (sel === SEL.launches) {
            return {result: data.slice(10).toLowerCase() === aWord(ZEROA) ? zeroEleven : record};
          }
          if (sel === SEL.tokenCount) return {result: ret(w(1))};
          if (sel === SEL.launchStructWords) return {result: ret(w(11))};
          if (sel === SEL.getTokens) {
            // The batch page names the zero address, which is exactly the
            // "zero or duplicate registry entries" refusal. Every later page,
            // which is the per-index fallback, is well formed.
            pages += 1;
            return {result: ret(w(32), w(1), aWord(pages === 1 ? ZEROA : TOKEN6))};
          }
          if (sel === SEL.maxTaxBps) return {result: ret(w(1000))};
          if (sel === SEL.poolManager) return {result: ret(aWord("0x8366a39cc670b4001a1121b8f6a443a643e40951"))};
          if (sel === SEL.splitterImpl) return {result: ret(aWord("0x6666000000000000000000000000000000000050"))};
          return REVERT_NO_DATA;
        }),
        contractFake("portal6-badpage-token", "ArgusV4LaunchToken", TOKEN6, {
          answers: {
            [SEL.symbol]: {result: str("SIX")},
            [SEL.decimals]: {result: ret(w(18))},
            [SEL.totalSupply]: {result: ret(w(10n ** 27n))},
            [SEL.rewardTracker]: {result: ret(aWord(TRACKER6))},
            [SEL.rewardMode]: {result: ret(w(1))},
          },
        }),
        contractFake("portal6-badpage-splitter", "ArgusV4HookedSplitter", SPLITTER6, {
          answers: {[SEL.rewardTracker]: {result: ret(aWord(TRACKER6))}},
        }),
        contractFake("portal6-badpage-hook", "ArgusV4TaxHook", HOOK6, {
          answers: {[SEL.bonded]: {result: ret(w(0))}, [SEL.bondBound]: {result: ret(w(1))}},
        }),
        contractFake("portal6-badpage-quote", "IERC20Metadata", WETH, {
          answers: {[SEL.decimals]: {result: ret(w(18))}, [SEL.symbol]: {result: str("WETH")}},
        }),
      ])
    );

    const pad = await readPadLaunches(rpc, PAD6, "v4hooked");
    assert.equal(pad.ok, true, `a malformed page must degrade the pad, not lose it: ${pad.why}`);
    assert.equal(pad.launches.length, 1, "the launch must still be discovered, one read at a time");
    assert.equal(pad.launches[0].ok, true, `and it must decode: ${pad.launches[0].why}`);
    assert.equal(pad.launches[0].token.toLowerCase(), TOKEN6.toLowerCase());
    assert.ok(pages >= 2, "the fallback must actually have re-read the index, not reused the bad page");
  });

  it("does not read an eleven-word record as ten, or a ten-word record as eleven", async () => {
    const at = (words) =>
      fakeRpc(
        chainOf([
          unboundFake("portal6-launches", PAD6, WHY6, (data) =>
            data.slice(0, 10) === SEL.launches ? {result: words} : REVERT_NO_DATA
          ),
        ])
      );
    const eleven = elevenWords();
    const ten = tenOf(eleven);

    const elevenAsTen = await readLaunch(at(eleven), PAD6, "v4hooked", TOKEN6, 10);
    assert.equal(elevenAsTen.ok, false, "an eleven-word record on a pad probed at ten must be refused, not decoded without its quote");
    assert.match(elevenAsTen.why, /returned 11 words but launches\(address\(0\)\) on the same pad returned 10/);

    const tenAsEleven = await readLaunch(at(ten), PAD6, "v4hooked", TOKEN6, 11);
    assert.equal(tenAsEleven.ok, false);
    assert.match(tenAsEleven.why, /returned 10 words but launches\(address\(0\)\) on the same pad returned 11/);

    // CONTROLS: each at its own width decodes, and only one of them has a quote.
    const asTen = await readLaunch(at(ten), PAD6, "v4hooked", TOKEN6, 10);
    assert.equal(asTen.ok, true, `${asTen.why}`);
    assert.equal(asTen.positionId, 6978n);
    assert.equal(asTen.quoteAsset, undefined, "the ten-word Portal records no quote: it is pinned to USDC");
    const tq = quoteOf(asTen);
    assert.equal(tq.ok, true);
    assert.equal(tq.asset, FIXED_QUOTE.asset);
    assert.equal(tq.decimals, 6);
    assert.equal(tq.isGasToken, true);

    const asEleven = await readLaunch(at(eleven), PAD6, "v4hooked", TOKEN6, 11);
    assert.equal(asEleven.ok, true, `${asEleven.why}`);
    assert.equal(asEleven.positionId, 6978n, "positionId is still word 8; quoteAsset went on the end");
    assert.equal(asEleven.tickBond, 376400n);
    assert.equal(asEleven.quoteAsset, WETH);
    // Decoded but not yet ASKED: the decimals are a read against the quote,
    // and until it is made the scale is UNKNOWN, not six.
    const eq = quoteOf(asEleven);
    assert.equal(eq.ok, false, "a Portal #6 launch whose quote decimals were never read must not scale at six");
    assert.match(eq.why, /decimals/);
    // And stripping the quote does not turn the row back into USDC: its shape says it had one.
    const stripped = {...asEleven};
    delete stripped.quoteAsset;
    assert.equal(quoteOf(stripped).ok, false);

    // A Portal #6 launch without a quote is not a launch.
    const noQuote = await readLaunch(at(elevenWords({quote: ZEROA})), PAD6, "v4hooked", TOKEN6, 11);
    assert.equal(noQuote.ok, false);
    assert.match(noQuote.why, /quote asset at word 10 is address\(0\)/);
  });

  it("scales every quote amount by the launch's own decimals, at 6 and at 18", async () => {
    const usdcLaunch = launchIn(USDC6, 6, "USDC");
    const wethLaunch = launchIn(WETH, 18, "WETH");
    const RAW = 10n ** 18n;

    // The splitter's quote leg: the SAME raw word at two scales, 1e12 apart.
    const at6 = await planSplitterDistribute(splitterStage({quoteRaw: RAW}), usdcLaunch, ctx);
    const at18 = await planSplitterDistribute(splitterStage({quoteRaw: RAW}), wethLaunch, ctx);
    assert.equal(at6.quoteNative18, RAW * 10n ** 12n, "1e18 raw at six decimals is a trillion USDC");
    assert.equal(at18.quoteNative18, RAW, "1e18 raw at eighteen decimals is ONE WETH, not a trillion");
    assert.equal(at18.quoteDecimals, 18);
    assert.equal(at18.quoteSymbol, "WETH");
    assert.equal(at6.quoteIsGasToken, true);
    assert.equal(at18.quoteIsGasToken, false);

    // The parked principal, printed in the quote's own units. On a non-gas
    // quote the retry waits for an accepted price like every other step (one
    // harvest, one price); with one it runs as it does on USDC.
    const WETH_PRICE = {ok: true, usdcPerQuoteX18: 3_000n * 10n ** 18n, why: "a test price, 1 WETH = 3000 USDC"};
    const principal = await planSplitterDistribute(splitterStage({pendingQ: RAW}), wethLaunch, {...ctx, quotePrice: WETH_PRICE});
    assert.equal(principal.act, true);
    assert.match(principal.why, /1\.0{18} WETH and 0 token units of PRINCIPAL/);
    const unpricedPrincipal = await planSplitterDistribute(splitterStage({pendingQ: RAW}), wethLaunch, ctx);
    assert.equal(unpricedPrincipal.act, false);
    assert.equal(unpricedPrincipal.priceRefused, true);
    assert.match(unpricedPrincipal.why, /1\.0{18} WETH \+ 0 token units of parked principal/);

    // The pre-send recheck reads the scale off the plan row; the sender cannot see the launch.
    const moved = {ok: true, ret: ret(w(RAW), w(0))};
    const v18 = recheckVerdict(
      {action: "splitter-distribute", quoteAsset: WETH, quoteDecimals: 18, quoteSymbol: "WETH", quotePrice: WETH_PRICE},
      moved
    );
    assert.equal(v18.send, true);
    assert.match(v18.why, /^1000000000000000000 wei of quote/);
    const vFixed = recheckVerdict({action: "splitter-distribute"}, moved);
    assert.match(vFixed.why, /^1000000000000000000000000000000 wei of quote/, "a row with no quote is the fixed quote, as before Portal #6");
    const v6 = recheckVerdict({action: "collect", quoteIsToken0: true, cost: 1n, quoteAsset: USDC6, quoteDecimals: 6}, moved);
    assert.equal(v6.send, true);
    assert.match(v6.why, /^1000000000000000000000000000000 wei of quote/);

    // The parked creator share: `claimableQuote6` holds the QUOTE's units.
    const routeRpc = fakeRpc(
      chainOf([
        contractFake("portal6-route-splitter", "ArgusV4HookedSplitter", SPLITTER6, {
          answers: {
            [SEL.creator]: {result: ret(aWord(TRACKER6))},
            [SEL.claimableQuote6]: {result: ret(w(7n * RAW))},
          },
        }),
        contractFake("portal6-route-tracker", "ArgusV4RewardTracker", TRACKER6, {
          answers: {
            [SEL.trackerMode]: {result: ret(w(1))},
            [SEL.payoutAsset]: {result: ret(aWord(WETH))},
          },
        }),
      ])
    );
    const route = await inspectCreatorRoute(routeRpc, wethLaunch);
    assert.equal(route.ok, true, `${route.why}`);
    assert.equal(route.parkedDecimals, 18);
    assert.equal(route.parkedNative18, 7n * RAW, "7 WETH at eighteen decimals is 7e18, not 7e30");
    assert.match(route.why, /7\.0{18} WETH \(credited, not pushed, on Portal #6/);

    // A holder's payout, when no tracker scale was read: the launch's quote, not six.
    const owedRpc = fakeRpc(
      chainOf([
        contractFake("portal6-owed-tracker", "ArgusV4RewardTracker", TRACKER6, {
          answers: {[SEL.withdrawableOf]: {result: ret(w(RAW))}},
        }),
      ])
    );
    const owed18 = await readOwed(owedRpc, {kind: "v4hooked", tracker: TRACKER6, rewardMode: 1, quoteAsset: WETH, quoteDecimals: 18}, [HOLDER6]);
    assert.equal(owed18.scale, 18);
    const owed6 = await readOwed(owedRpc, {kind: "v4hooked", tracker: TRACKER6, rewardMode: 1}, [HOLDER6]);
    assert.equal(owed6.scale, 6, "no quote named: the fixed quote's six, exactly as before Portal #6");
    await assert.rejects(
      readOwed(owedRpc, {kind: "v4hooked", tracker: TRACKER6, rewardMode: 1, quoteAsset: WETH, quoteDecimals: null}, [HOLDER6]),
      /UNKNOWN scale/
    );

    // The harvest history's accrual rate. One-second blocks over 3,600 of them
    // is one hour, so the rate is the harvest itself.
    const logs = [
      {blockNumber: "0x0", data: ret(w(0), w(0))},
      {blockNumber: "0xe10", data: ret(w(RAW), w(0))},
    ];
    assert.equal(accrualPerHour(logs, true, 1, 18), RAW);
    assert.equal(accrualPerHour(logs, true, 1, 6), RAW * 10n ** 12n);
    assert.equal(accrualPerHour(logs, true, 1), RAW * 10n ** 12n, "the default is the fixed quote's six");
  });

  /**
   * 🔴 SPEC_PORTAL6 §2.6: `collectDecision` compares the harvest to its gas AS
   * ONE CURRENCY, which is true only when the quote is Arc's gas token. For any
   * other quote WITHOUT an accepted price the keeper refuses to auto-collect and
   * says so, rather than deciding on a number it made up - and, since the
   * downstream steps are judged at the same price, it refuses the splitter
   * crank too.
   */
  it("will not auto-collect a launch whose quote is not Arc's gas token, and says why", async () => {
    const GAS = 180_000n;
    const lockerReturning = (quoteRaw) => {
      const r = fakeRpc(
        chainOf([
          contractFake("portal6-locker", "ArgusV4HookedLocker", LOCKER6, {
            answers: {
              [SEL.quoteIsToken0]: {result: ret(w(1))},
              [SEL.collect]: {result: ret(w(quoteRaw), w(12345))},
            },
          }),
        ])
      );
      r.estimateGas = async () => ({ok: true, gas: GAS});
      return r;
    };

    // A thousand WETH and still no crank: the refusal is not a threshold.
    const weth = await planCollect(lockerReturning(1000n * 10n ** 18n), launchIn(WETH, 18, "WETH"), ctx);
    assert.equal(weth.ok, true, "nothing failed to read; a withheld decision is not an unreadable row");
    assert.equal(weth.act, false, "a harvest in a quote with no price against gas must never be auto-collected");
    assert.equal(weth.quoteIsGasToken, false);
    assert.equal(weth.quoteNative18, 1000n * 10n ** 18n, "the harvest is still measured, in the quote's own decimals");
    assert.equal(weth.cost, GAS * ctx.gasPriceWei);
    assert.equal(weth.maxIdle, undefined, "the --max-idle band relates gas to accrual: two assets again");
    assert.equal(weth.calldata, undefined, "a refused row carries nothing a sender could broadcast");
    assert.match(weth.why, /not Arc's gas token/);
    assert.match(weth.why, /will NOT auto-collect/);
    assert.match(weth.why, /1000\.0{18} WETH/);

    // It is the ASSET, not the decimals: six decimals that are not 0x3600 are refused the same.
    const usdt = await planCollect(lockerReturning(500n * 10n ** 6n), launchIn(USDT, 6, "USDT"), ctx);
    assert.equal(usdt.act, false);
    assert.equal(usdt.quoteIsGasToken, false);
    assert.match(usdt.why, /USDT/);

    // CONTROL: the same Portal #6 launch trading against 0x3600 is decided on
    // value, exactly as every launch before #6 is.
    const usdc = await planCollect(lockerReturning(500n * 10n ** 6n), launchIn(USDC6, 6, "USDC"), ctx);
    assert.equal(usdc.ok, true);
    assert.equal(usdc.act, true, `a 500 USDC harvest against ${GAS} gas must crank: ${usdc.why}`);
    assert.equal(usdc.quoteIsGasToken, true);
    assert.equal(usdc.quoteNative18, 500n * 10n ** 18n);
    assert.ok(usdc.maxIdle, "the band is computed where the harvest and the gas share a currency");

    // AND THE SENDER REFUSES THE SAME ROW if it ever arrives armed.
    const armedRow = {...weth, act: true, calldata: SEL.collect};
    const v = recheckVerdict(armedRow, {ok: true, ret: ret(w(1000n * 10n ** 18n), w(0))});
    assert.equal(v.send, false);
    assert.match(v.problem, /never plans/);

    // ONE HARVEST, ONE PRICE. The splitter stage on the same WETH launch used to
    // crank, weighing WETH one-for-one against gas and saying "NOT A PRICE" on
    // the row. With no accepted price it is now refused with the collect's rule.
    const sp = await planSplitterDistribute(splitterStage({quoteRaw: 2n * 10n ** 18n}), launchIn(WETH, 18, "WETH"), ctx);
    assert.equal(sp.ok, true);
    assert.equal(sp.act, false, "a splitter crank on a quote with no accepted price is refused like the collect");
    assert.equal(sp.priceRefused, true);
    assert.match(sp.why, /not Arc's gas token/);
    assert.match(sp.why, /crank it by hand/);
    assert.doesNotMatch(sp.why, /NOT A PRICE/, "nothing is weighed one-for-one any more");
    const spUsdc = await planSplitterDistribute(splitterStage({quoteRaw: 2n * 10n ** 18n}), launchIn(USDC6, 6, "USDC"), ctx);
    assert.equal(spUsdc.act, true, "the gas token needs no price and is decided as before");
    assert.equal(spUsdc.priceRefused, undefined);
  });

  it("refuses every quote amount on a launch whose quote decimals cannot be read", async () => {
    const quoteAnswering = (decimalsStep) =>
      fakeRpc(
        chainOf([
          contractFake("portal6-quote", "IERC20Metadata", WETH, {
            answers: {[SEL.decimals]: decimalsStep, [SEL.symbol]: {result: str("WETH")}},
          }),
        ])
      );
    const decoded = {kind: "v4hooked", launchWords: 11, token: TOKEN6, quoteAsset: WETH};

    const reverted = await readQuoteAsset(quoteAnswering(REVERT_NO_DATA), "v4hooked", decoded);
    assert.equal(reverted.fields.quoteDecimals, null, "a reverted decimals() is not six");
    assert.match(reverted.fields.quoteDecimalsUnreadable, /decimals\(\) reverted/);
    assert.equal(reverted.problems.length, 1);

    const wide = await readQuoteAsset(quoteAnswering({result: ret(w(19))}), "v4hooked", decoded);
    assert.equal(wide.fields.quoteDecimals, null);
    assert.match(wide.fields.quoteDecimalsUnreadable, /above the 18/);

    // CONTROL: the same quote answering eighteen is read, with nothing to report.
    const good = await readQuoteAsset(quoteAnswering({result: ret(w(18))}), "v4hooked", decoded);
    assert.equal(good.fields.quoteDecimals, 18);
    assert.equal(good.fields.quoteSymbol, "WETH");
    assert.deepEqual(good.problems, []);

    // The consumers refuse BEFORE reading anything in that quote, so a
    // transport that fails any call proves no call was made.
    const nothing = fakeRpc(() => {
      throw new Error("a launch whose quote scale is unknown must be refused before any call is made");
    });
    const launch = {...decoded, ...reverted.fields, symbol: "SIX", locker: LOCKER6, splitter: SPLITTER6};
    const c = await planCollect(nothing, launch, ctx);
    assert.equal(c.ok, false);
    assert.match(c.why, /UNKNOWN scale/);
    const s = await planSplitterDistribute(nothing, launch, ctx);
    assert.equal(s.ok, false);
    assert.match(s.why, /UNKNOWN scale/);

    // And a ten-word launch is never asked: its quote is 0x3600 by construction.
    const tenWord = await readQuoteAsset(nothing, "v4hooked", {kind: "v4hooked", launchWords: 10, token: TOKEN6});
    assert.deepEqual(tenWord, {fields: {}, problems: []});
  });

  // --- the third hop: the creator's credited share --------------------------

  /** A splitter answering `claim(address)` with `step`. The ref is passed at
   *  each call site, so `"<id>", "<Contract>"` appears verbatim in this file. */
  const claimSplitter = (id, ref, step) => {
    const r = fakeRpc(chainOf([contractFake(id, ref, SPLITTER6, {answers: {[SEL.claimFor]: () => step}})]));
    r.estimateGas = async () => ({ok: true, gas: 60_000n});
    return r;
  };
  const claimCtx = (route) => ({...ctx, minPayoutMultiple: 2n, creatorRoute: route});
  const EOA_ROUTE = {ok: true, route: "eoa", creator: CREATOR6};
  const CLAIM_COST = 60_000n * ctx.gasPriceWei; // 2.4e15 wei = 0.0024 USDC
  const claims = (amountRaw) => ({result: ret(w(amountRaw), w(0))});

  it("reports a Portal #6 creator's parked share and plans no claim for it, at any size", async () => {
    const usdcLaunch = launchIn(USDC6, 6, "USDC");

    // 500 USDC parked against a 0.0024 USDC claim: the strongest case there
    // could be for claiming on the creator's behalf, and the keeper plans
    // nothing. Creators claim their own, from the site.
    const above = await planCreatorClaim(
      claimSplitter("portal6-claim-splitter", "ArgusV4HookedSplitter", claims(500n * 10n ** 6n)),
      usdcLaunch,
      claimCtx(EOA_ROUTE)
    );
    assert.equal(above.ok, true, `${above.why}`);
    assert.equal(above.act, false, "the keeper must plan no creator claim, however much is parked");
    assert.equal(above.calldata, undefined, "and a row with no calldata is a row nothing can broadcast");
    assert.equal(above.reportOnly, true, "it is marked a report, so it counts toward no total of work");
    assert.match(above.why, /creator claims it themselves from the site/);

    // 🔴 THE INFORMATION SURVIVES, which is the point of still planning the row:
    // an operator can see what is waiting, in what, and for whom.
    assert.equal(above.splitter, SPLITTER6, "the share sits in the splitter");
    assert.equal(above.creator, CREATOR6);
    assert.equal(above.quoteNative18, 500n * 10n ** 18n);
    assert.equal(above.cost, CLAIM_COST, "what a claim would cost in gas, for the person who will make it");

    // THE BAR STILL DESCRIBES THE MONEY AND DECIDES NOTHING: `selectPayable`'s
    // 2x of the claim's own cost is 4.8e15 wei, 4,800 raw at six decimals. Over
    // it, the share is worth fetching; under it, it is not. Both are read-only.
    const atBar = await planCreatorClaim(
      claimSplitter("portal6-claim-splitter", "ArgusV4HookedSplitter", claims(4_800n)),
      usdcLaunch,
      claimCtx(EOA_ROUTE)
    );
    assert.equal(atBar.act, false, "exactly at the bar is still not the keeper's call to make");
    assert.equal(atBar.calldata, undefined);
    assert.match(atBar.why, /worth fetching/);
    const below = await planCreatorClaim(
      claimSplitter("portal6-claim-splitter", "ArgusV4HookedSplitter", claims(4_799n)),
      usdcLaunch,
      claimCtx(EOA_ROUTE)
    );
    assert.equal(below.ok, true);
    assert.equal(below.act, false, "one raw unit under the bar is reported too");
    assert.equal(below.calldata, undefined);
    assert.match(below.why, /under 2x/);
    assert.match(below.why, /creator claims it themselves from the site/);

    // NOTHING PARKED is an ordinary hold, told apart from every other revert by
    // its selector, never by its text.
    const none = await planCreatorClaim(
      claimSplitter("portal6-claim-splitter", "ArgusV4HookedSplitter", {error: {code: 3, message: "execution reverted", data: NOTHING_TO_CLAIM}}),
      usdcLaunch,
      claimCtx(EOA_ROUTE)
    );
    assert.equal(none.ok, true);
    assert.equal(none.act, false);
    assert.match(none.why, /NothingToClaim/);
    const broken = await planCreatorClaim(
      claimSplitter("portal6-claim-splitter", "ArgusV4HookedSplitter", {error: {code: 3, message: "execution reverted", data: sig4("TransferFailed()")}}),
      usdcLaunch,
      claimCtx(EOA_ROUTE)
    );
    assert.equal(broken.ok, false, "a claim that reverts for any other reason means the creator cannot be paid");
  });

  it("does not ask a Portal #5 splitter to claim, though it declares claim(address)", async () => {
    // The in-tree splitter IS #5's, and it DOES declare claim(address): the
    // fake would answer it with a fortune. The gate is the Portal, not the
    // selector, so not one call is made on any earlier shape.
    for (const [kind, words] of [["v4hooked", 10], ["v4hooked", 9], ["v4hooked", 8], ["v4", 5], ["v3", 10]]) {
      const rpc = claimSplitter("portal5-claim-splitter", "ArgusV4HookedSplitter", claims(10n ** 12n));
      const r = await planCreatorClaim(rpc, {kind, launchWords: words, symbol: "FIVE", token: TOKEN6, splitter: SPLITTER6}, claimCtx(EOA_ROUTE));
      assert.equal(r.ok, true);
      assert.equal(r.act, false, `${kind}[${words}] must not be claimed for`);
      assert.match(r.why, /not a Portal #6 launch/);
      assert.equal(rpc.sent.length, 0, `${kind}[${words}]: the keeper asked a pre-#6 splitter something`);
    }
    // A row that never went through `readLaunch` is not assumed to be #6 either.
    const bare = claimSplitter("portal5-claim-splitter", "ArgusV4HookedSplitter", claims(10n ** 12n));
    const r = await planCreatorClaim(bare, {kind: "v4hooked", symbol: "FIVE", splitter: SPLITTER6}, claimCtx(EOA_ROUTE));
    assert.equal(r.act, false);
    assert.equal(bare.sent.length, 0);
  });

  it("will not value a parked share in a quote that is not the gas token, or name a tracker that cannot be paid", async () => {
    // A thousand WETH parked and no USDC figure on it: the collect rule, for
    // the same reason. Who claims it was never in question - the creator does.
    const weth = await planCreatorClaim(
      claimSplitter("portal6-claim-splitter", "ArgusV4HookedSplitter", claims(1000n * 10n ** 18n)),
      launchIn(WETH, 18, "WETH"),
      claimCtx(EOA_ROUTE)
    );
    assert.equal(weth.ok, true, "nothing failed to read; the decision is withheld");
    assert.equal(weth.act, false);
    assert.equal(weth.quoteIsGasToken, false);
    assert.equal(weth.calldata, undefined);
    assert.match(weth.why, /not Arc's gas token/);
    assert.match(weth.why, /1000\.0{18} WETH/);

    // 🔴 AN IN_KIND REWARD TRACKER AS THE CREATOR. On #6 the claim is an
    // ERC-20 transfer, which that tracker accepts and can never pay out, so a
    // claim would destroy the share. Refused before anything is simulated.
    const inKindRoute = {
      ok: true,
      route: "tracker-in-kind-claimable",
      creator: TRACKER6,
      creatorIsRewardTracker: true,
      creatorRewardMode: 2,
      creatorPayoutAsset: TOKEN6,
    };
    const trap = claimSplitter("portal6-claim-splitter", "ArgusV4HookedSplitter", claims(500n * 10n ** 6n));
    const inKind = await planCreatorClaim(trap, launchIn(USDC6, 6, "USDC"), claimCtx(inKindRoute));
    assert.equal(inKind.ok, false, "a claim that destroys the creator's share is reported, not quietly skipped");
    assert.equal(inKind.act, false);
    assert.match(inKind.why, /CANNOT PAY THIS OUT/);
    assert.equal(trap.sent.length, 0, "and it is refused before the claim is even simulated");

    // CONTROL: a QUOTE tracker paid in this same quote is a real recipient; the
    // share funds holder rewards.
    const quoteRoute = {...inKindRoute, route: "tracker-quote", creatorRewardMode: 1, creatorPayoutAsset: USDC6};
    const funds = await planCreatorClaim(
      claimSplitter("portal6-claim-splitter", "ArgusV4HookedSplitter", claims(500n * 10n ** 6n)),
      launchIn(USDC6, 6, "USDC"),
      claimCtx(quoteRoute)
    );
    assert.equal(funds.ok, true, `${funds.why}`);
    assert.equal(funds.act, false, "a recipient the claim CAN reach is still not one the keeper claims for");
    assert.equal(funds.calldata, undefined);
    assert.match(funds.why, /creator claims it themselves from the site/);

    // And a creator nobody could read is not an account to pay.
    const unknown = await planCreatorClaim(
      claimSplitter("portal6-claim-splitter", "ArgusV4HookedSplitter", claims(500n * 10n ** 6n)),
      launchIn(USDC6, 6, "USDC"),
      claimCtx({ok: false, why: "splitter.creator() unreadable: reverted"})
    );
    assert.equal(unknown.ok, false);
    assert.match(unknown.why, /COULD NOT BE ESTABLISHED/);
  });

  it("on Portal #6 an IN_KIND tracker creator strands, although its claim(address) simulates clean", async () => {
    // The probe is right that the call succeeds: on #6 claim(address) is an
    // ERC-20 transfer, which runs no code in the recipient. What it cannot show
    // is that a tracker paying only the token can pass quote on. The route row
    // and the claim row must say the same thing about this creator.
    const inKindChain = () =>
      fakeRpc(
        chainOf([
          contractFake("portal6-route-splitter", "ArgusV4HookedSplitter", SPLITTER6, {
            answers: {
              [SEL.creator]: {result: ret(aWord(TRACKER6))},
              [SEL.claimableQuote6]: {result: ret(w(500n * 10n ** 6n))},
              [SEL.claimFor]: claims(500n * 10n ** 6n),
            },
          }),
          contractFake("portal6-route-tracker", "ArgusV4RewardTracker", TRACKER6, {
            answers: {
              [SEL.trackerMode]: {result: ret(w(2))},
              [SEL.payoutAsset]: {result: ret(aWord(TOKEN6))},
            },
          }),
        ])
      );
    const six = await inspectCreatorRoute(inKindChain(), launchIn(USDC6, 6, "USDC"));
    assert.equal(six.claimable, true, "the probe itself is right: the call succeeds");
    assert.equal(six.strands, true, "but it delivers quote to a tracker that cannot pay it out");
    assert.equal(six.ok, false);
    assert.equal(six.route, "tracker-in-kind");
    assert.match(six.why, /ERC-20 transfer of USDC/);
    assert.match(six.why, /will NOT crank collect\(\)/);
    assert.match(six.why, /500\.0{6} USDC/);
    const claimed = await planCreatorClaim(inKindChain(), launchIn(USDC6, 6, "USDC"), claimCtx(six));
    assert.equal(claimed.act, false);
    assert.match(claimed.why, /CANNOT PAY THIS OUT/);

    // CONTROL, Portals #1 to #5: the same chain under a ten-word row keeps the
    // verdict it had before Portal #6.
    const five = await inspectCreatorRoute(inKindChain(), {
      kind: "v4hooked",
      launchWords: 10,
      symbol: "FIVE",
      token: TOKEN6,
      locker: LOCKER6,
      splitter: SPLITTER6,
    });
    assert.equal(five.route, "tracker-in-kind-claimable");
    assert.equal(five.strands, false);
  });

  it("never sends a creator claim: not in the sendable set, refused at the recheck, refused in the loop", async () => {
    // 🔴 A ROW NOTHING IN THIS TOOL NOW PRODUCES: `act: true`, with calldata, as
    // if the creator-claim crank were back. Every layer is asked about THIS row,
    // because a guard that only holds on well-formed input guards nothing.
    const forged = {
      action: "creator-claim",
      ok: true,
      act: true,
      symbol: "SIX",
      splitter: SPLITTER6,
      creator: CREATOR6,
      cost: CLAIM_COST,
      calldata: SEL.claimFor + aWord(CREATOR6),
    };

    // 1. THE LIST OF SENDABLE CRANKS, asserted directly rather than inferred
    //    from behaviour. Adding a name to it is the only way to arm an action -
    //    there is no flag and no scope - and `creator-claim` is not on it.
    assert.equal(SENDABLE.has("creator-claim"), false, "the creator claim must not be a sendable crank");
    assert.deepEqual([...SENDABLE].sort(), ["collect", "convert", "distribute", "splitter-distribute", "syncDeposit"]);

    // 2. THE SENDER'S RECHECK refuses it unconditionally. 500 USDC parked and a
    //    clean re-simulation - the state that used to mean "send it" - changes
    //    nothing, and it is reported as a defect rather than skipped quietly.
    const v = recheckVerdict(forged, {ok: true, ret: ret(w(500n * 10n ** 6n), w(0))});
    assert.equal(v.send, false, "no amount and no simulation makes a creator claim sendable");
    assert.match(v.why, /creator claims it themselves from the site/);
    assert.ok(v.problem, "a creator claim reaching the sender is a defect, not an ordinary skip");

    // 3. THE LOOP refuses it before it resolves a target or re-simulates, so a
    //    REHEARSAL - the run that exercises everything except `cast` itself -
    //    produces no cast line at all.
    const shared = {calls: 0, async call() { this.calls++; return {ok: true, ret: ret(w(500n * 10n ** 6n), w(0))}; }};
    const problems = [];
    const a = {...forged};
    await broadcast({actions: [a], rpc: shared, url: "http://x", rpcEnvName: "R", flags: {real: [], shown: []}, quiet: true, problems, rehearse: true});
    assert.deepEqual(a.receipts, [], "nothing was sent");
    assert.deepEqual(a.rehearsed ?? [], [], "and nothing was rehearsed into a cast line either");
    assert.deepEqual(a.skipped, ["creator-claim is not in the keeper's sendable set"]);
    assert.equal(shared.calls, 0, "the loop refused before it re-simulated anything");
    assert.equal(problems.length, 1);
    assert.equal(
      problems[0],
      "creator-claim for SIX is NOT an action this keeper sends (collect, syncDeposit, splitter-distribute, distribute, convert), " +
        "so nothing was broadcast for it. A creator share is claimed by the creator, from the site; the keeper only " +
        "reports what is parked."
    );

    // THE RECEIPT READER STAYS, and reading a receipt is not sending one: a
    // claim emits Claimed for each leg it pays, not Paid, so a status-1 claim
    // with no Claimed moved nothing. The receipts it reads are the creator's.
    const paidReceipt = receiptOutcome(forged, {logs: [{topics: [TOPIC_.claimed]}]});
    assert.equal(paidReceipt.problem, undefined);
    assert.equal(paidReceipt.paid, 1);
    const emptyReceipt = receiptOutcome(forged, {logs: []});
    assert.equal(emptyReceipt.problem, true, "a claim receipt that paid nobody must not read as a success");
    assert.match(emptyReceipt.why, /no Claimed/);
  });

  it("prints a parked creator share as a read-only row, with no trigger and no crank", async () => {
    // 🔴 THE INFORMATION IS THE POINT. The keeper will not claim this, so the
    // only thing it can do about a creator's money is SAY it is there, to
    // somebody who can tell them. A row that is planned and never printed
    // would be the same silence with more code.
    const {printReport} = await import("./keeper.mjs");
    const parked = await planCreatorClaim(
      claimSplitter("portal6-claim-splitter", "ArgusV4HookedSplitter", claims(500n * 10n ** 6n)),
      launchIn(USDC6, 6, "USDC"),
      claimCtx(EOA_ROUTE)
    );
    // A priced non-gas row too, because that is where the report has a figure
    // it used to call "the trigger": nothing triggers on this one.
    const priced = {
      action: "creator-claim",
      ok: true,
      act: false,
      reportOnly: true,
      symbol: "SIX",
      splitter: SPLITTER6,
      creator: CREATOR6,
      quoteAsset: WETH,
      quoteDecimals: 18,
      quoteSymbol: "WETH",
      quoteIsGasToken: false,
      quoteNative18: 1000n * 10n ** 18n,
      tokenAmount18: 0n,
      quotePrice: {ok: true, why: "1 WETH = 2000.00000000 USDC, the lowest of 3 reads"},
      quoteValueUsdc18: 2_000_000n * 10n ** 18n,
      cost: CLAIM_COST,
      why: "parked for the creator; the creator claims it themselves from the site",
    };
    const lines = [];
    const log = console.log;
    console.log = (s = "") => lines.push(String(s));
    try {
      printReport({
        chainId: 5042, head: "0x1", headTime: "t", readAt: "0x1", pinned: false, chainHead: "0x1", blocksBehindHead: "0",
        endpoint: "x", gasPriceGwei: "40.00", blockGasLimit: "30000000", armed: false, seed: {deployers: [], pads: []},
        pads: [], discoveredPads: {}, launches: [], actions: [parked, priced], problems: [], wouldSend: 0,
        rpcCalls: 0, rpcRateLimited: 0, rpcTransportFailures: 0,
      });
    } finally {
      console.log = log;
    }
    const tags = lines.filter((l) => /^ {4}\S/.test(l)).map((l) => l.trim().split(/\s+/)[0]);
    assert.deepEqual(tags, ["read-only", "read-only"], "neither row is a crank and neither is a hold");
    assert.ok(
      lines.some((l) => /parked 500\.0{6} USDC \+ 0 token units for the creator 0x[0-9a-fA-F]{40}, who claims it themselves from the site/.test(l)),
      `the parked share and who fetches it must both be on the report: ${lines.join("\n")}`
    );
    assert.ok(lines.some((l) => /creator claims it themselves from the site/.test(l)), "and the row's own sentence says it too");
    assert.ok(lines.some((l) => /value {2}quote leg [\d.]+ USDC {2}<- waiting for the creator/.test(l)));
    assert.ok(!lines.some((l) => /<- the trigger/.test(l)), "a read-only row has no trigger and must not print one");
    assert.ok(!lines.some((l) => /CRANK/.test(l)), "and nothing here is a call this keeper will make");
    // The run's count of work is untouched by a creator's money sitting there.
    assert.ok(lines.some((l) => /no problems\. 0 action\(s\) would be sent/.test(l)));
  });
});

/**
 * A QUOTE THAT IS NOT THE GAS TOKEN, PRICED IN USDC OR REFUSED.
 *
 * Every figure below the math tests is BABYARGUS on Portal #6, read off Arc
 * mainnet at the block the dry run in this change was pinned to (PIN): its
 * locker's simulated `collect()`, the ARGUS/USDC 1% v3 pool at PIN, PIN-10 and
 * PIN-20, and BABYARGUS's own v4 pool. The venue doubles answer those reads and
 * nothing else; a probe they were not told about is a named failure.
 */
describe("Portal #6: pricing a quote that is not the gas token", () => {
  const ZEROA = "0x0000000000000000000000000000000000000000";
  const USDC = FIXED_QUOTE.asset;
  const ARGUS = "0xece5ca8bf9220718e5727754026757512212cb3c";
  const ARGUS_POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02";
  const BABY = "0xe4894ec09505ab0fcf357005df4866f1d90ae489";
  const BABY_LOCKER = "0xc5420ea1a0f0f5e0daf9bc60e9e8e67f952ea5d6";
  const BABY_HOOK = "0x1b3399f62a01506143e7317adfe2250633aee044";
  const BABY_SPLITTER = "0xda419d518f16fb2482212156f55277f9efa891b6";
  const BABY_POOL_ID = "0x814b3c9f4dcdba75ff7eb014c45ca9f27a448113e14af3b326bd2c6be099d8c7";
  const PORTAL6 = "0xa5628a11c412596e1f63b75a2c0284f843c549d6";
  const STATE_VIEW = "0xf3334192d15450cdd385c8b70e03f9a6bd9e673b";
  const POOL_MANAGER = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
  const CREATOR = "0x854758f27011ece0df1e50d22735ec93e4387dd3";

  // --- the chain at PIN, read with `cast` against rpc.arc-scan.org ---------
  // PIN is the block the priced dry run was pinned to. ARGUS stood still across
  // the three reads there (tick 343,395 at all of PIN, PIN-10, PIN-20).
  const PIN = 20_360_952n;
  const PIN_TS = 1_789_156_207n;
  const ARGUS_SQRT0 = 2_265_899_315_673_897_386_369_370_715_831_818_597n;
  const ARGUS_SQRT = {[PIN]: ARGUS_SQRT0, [PIN - 10n]: ARGUS_SQRT0, [PIN - 20n]: ARGUS_SQRT0};
  const ARGUS_TICK = 343_395n;
  const ARGUS_LIQ = 2_025_066_820_696_946_694n;
  const ARGUS_USDC6 = 68_477_789_564n; // the USDC the pool holds, 6dp: $68,477.79
  const ARGUS_OBS_TS = 1_789_156_146n; // observations(0).blockTimestamp: 61 s before PIN
  const BABY_SQRT = 6_517_678_632_308_427_524_228_720_151n; // BABYARGUS's own pool, tick -49,959
  const BABY_COLLECT = [601_899_965_089_179_643_927_166n, 10_357_434_026_578_388_887_597n]; // (BABY, ARGUS)
  const BABY_COLLECT_GAS = 336_194n;
  const GAS_PRICE = 40_000_000_000n; // eth_gasPrice at the time, 40 gwei

  // THE SPIKE, ALSO REAL. The first dry run was pinned at 20,360,454, which
  // landed six seconds after a sell: the pool read tick 345,018 at that block
  // and at -10, and 343,556 at -20. That is 15.7% inside ten seconds, and the
  // keeper refused to price ARGUS there. Kept as the reads-disagree fixture.
  const SPIKE = 20_360_454n;
  const SPIKE_TS = 1_789_155_955n;
  const SPIKE_SQRT = {
    [SPIKE]: 2_457_415_943_993_933_960_377_186_082_335_784_680n,
    [SPIKE - 10n]: 2_457_415_943_993_933_960_377_186_082_335_784_680n,
    [SPIKE - 20n]: 2_284_255_348_343_321_593_175_512_974_148_001_385n,
  };

  const WHY_POOL =
    "a Uniswap v3 pool is third-party code, and the in-tree IUniswapV3Pool is a minimal interface that omits " +
    "observations(), which the price-age check reads";
  const WHY_SV =
    "Uniswap v4's StateView is third-party code, and the in-tree IV4StateView declares only getSlot0 and " +
    "poolManager; the pricing also reads getLiquidity";

  const BABYARGUS = {
    kind: "v4hooked",
    launchWords: 11,
    pad: PORTAL6,
    symbol: "BABYARGUS",
    token: BABY,
    locker: BABY_LOCKER,
    splitter: BABY_SPLITTER,
    hook: BABY_HOOK,
    tokenIsToken0: true,
    quoteAsset: ARGUS,
    quoteDecimals: 18,
    quoteSymbol: "ARGUS",
  };
  const ARGUS_Q = {asset: ARGUS, decimals: 18, symbol: "ARGUS"};

  const int24w = (t) => w(BigInt(t) < 0n ? (1n << 256n) + BigInt(t) : BigInt(t));

  /**
   * A chain for the pricing reads, answered PER HEIGHT: `chainOf` ignores the
   * block tag, and the reads-agree test is exactly a question about what the
   * same pool says at three heights.
   *
   * @param v3     {fee: {pool, t0, t1, fee, sqrt: {height: sqrtP} | sqrtP, tick, liq, usdc6, obsTs, obsInit}}
   * @param v4     {poolId: {sqrt: {height: sqrtP} | sqrtP, lpFee, liq}}
   * @param logs   what `eth_getLogs` returns (the v4 Swap page)
   */
  function priceChain({v3 = {}, v4 = {}, logs = [], blockTs = PIN_TS, venue = true, padPoolId = BABY_POOL_ID} = {}) {
    const at = (sq, h) => (typeof sq === "object" ? sq[h] : sq);
    const pools = Object.values(v3);
    const fakes = (h) => [
      contractFake("price-v3-factory", "IUniswapV3.sol:IUniswapV3Factory", ARC_V3_FACTORY, {
        answers: {
          [SEL.v3GetPool]: (data) => {
            const fee = Number(BigInt("0x" + data.slice(10 + 128, 10 + 192)));
            return {result: ret(aWord(v3[fee]?.pool ?? ZEROA))};
          },
        },
      }),
      ...pools.map((p) =>
        unboundFake("price-v3-pool", p.pool, WHY_POOL, (data) => {
          const sel = data.slice(0, 10);
          if (sel === SEL.token0) return {result: ret(aWord(p.t0))};
          if (sel === SEL.token1) return {result: ret(aWord(p.t1))};
          if (sel === SEL.v3Fee) return {result: ret(w(p.fee))};
          if (sel === SEL.v3Liquidity) return {result: ret(w(p.liq))};
          if (sel === SEL.v3Slot0) {
            const s = at(p.sqrt, h);
            if (s === undefined) throw fidelityFailure(`slot0() on ${p.pool} at ${h}, a height this chain does not model`);
            return {result: ret(w(s), int24w(p.tick), w(0), w(1), w(1), w(0), w(1))};
          }
          if (sel === SEL.v3Observations) return {result: ret(w(p.obsTs), w(0), w(0), w(p.obsInit === false ? 0 : 1))};
          throw fidelityFailure(`the v3 pool double was sent ${sel}, which it does not model`);
        })
      ),
      contractFake("price-usdc", "IERC20Metadata", USDC, {
        answers: {
          [SEL.balanceOf]: (data) => {
            const who = "0x" + data.slice(10 + 24, 10 + 64);
            const p = pools.find((x) => x.pool.toLowerCase() === who);
            return {result: ret(w(p ? p.usdc6 : 0n))};
          },
        },
      }),
      unboundFake("price-stateview", STATE_VIEW, WHY_SV, (data) => {
        const sel = data.slice(0, 10);
        const id = "0x" + data.slice(10, 74);
        // BABYARGUS's own hooked pool is always there: it is the launch's, not
        // a candidate, and discovery never computes its id.
        const p = v4[id] ?? (id === BABY_POOL_ID ? {sqrt: BABY_SQRT, tick: -49_959n, lpFee: 10000, liq: 73_544_140_007_415_200_990_388_602n} : undefined);
        if (sel === SEL.svGetSlot0) {
          if (!p) return {result: ret(w(0), w(0), w(0), w(0))};
          const s = at(p.sqrt, h);
          if (s === undefined) throw fidelityFailure(`getSlot0(${id}) at ${h}, a height this chain does not model`);
          return {result: ret(w(s), int24w(p.tick ?? 0), w(0), w(p.lpFee))};
        }
        if (sel === SEL.svGetLiquidity) return {result: ret(w(p ? p.liq : 0n))};
        throw fidelityFailure(`the StateView double was sent ${sel}, which it does not model`);
      }),
      contractFake("price-pad6", "ArgusV4Portal6", PORTAL6, {
        answers: {
          [SEL.stateView]: {result: ret(aWord(venue ? STATE_VIEW : ZEROA))},
          [SEL.poolManager]: {result: ret(aWord(POOL_MANAGER))},
          [SEL.poolIdFor]: {result: padPoolId},
        },
      }),
      contractFake("price-baby-locker", "ArgusV4HookedLocker", BABY_LOCKER, {
        answers: {
          [SEL.lockerPoolId]: {result: BABY_POOL_ID},
          [SEL.quoteIsToken0]: {result: ret(w(0))},
          [SEL.collect]: {result: ret(w(BABY_COLLECT[0]), w(BABY_COLLECT[1]))},
        },
      }),
    ];
    const rpc = fakeRpc((method, params) => {
      if (method === "eth_getBlockByNumber") {
        return {result: {number: params[0], timestamp: "0x" + BigInt(blockTs).toString(16), gasLimit: "0x1c9c380", gasUsed: "0x0", baseFeePerGas: "0x0"}};
      }
      if (method === "eth_getLogs") return {result: logs};
      const tag = params?.[1];
      const h = tag === undefined || tag === "latest" ? PIN : BigInt(tag);
      return chainOf(fakes(h))(method, params);
    });
    rpc.estimateGas = async () => ({ok: true, gas: BABY_COLLECT_GAS});
    return rpc;
  }

  /** ARGUS/USDC as it stood at PIN: USDC is token0, ARGUS token1, 1% tier. */
  const ARGUS_V3 = {
    10000: {
      pool: ARGUS_POOL,
      t0: USDC,
      t1: ARGUS,
      fee: 10000,
      sqrt: ARGUS_SQRT,
      tick: ARGUS_TICK,
      liq: ARGUS_LIQ,
      usdc6: ARGUS_USDC6,
      obsTs: ARGUS_OBS_TS,
    },
  };
  const VENUE = {stateView: STATE_VIEW, poolManager: POOL_MANAGER};
  const ctx = {gasPriceWei: GAS_PRICE, gasBudgetMultiple: 100n, maxIdleSeconds: 6 * 3600, minPayoutMultiple: 2n};

  // --- the arithmetic, checked against numbers nobody here chose -------------

  it("derives BABYARGUS's pool id from its key, and prices ARGUS off the tick as well as off sqrtP", () => {
    // Portal #6's poolIdFor and the locker's poolId() both return this, on chain.
    assert.equal(poolIdOf({currency0: BABY, currency1: ARGUS, fee: 10000, tickSpacing: 200, hooks: BABY_HOOK}), BABY_POOL_ID);

    // Independent route: price = 1.0001^tick raw ARGUS per raw USDC, so one
    // whole ARGUS is 10^(18-6) / 1.0001^tick whole USDC. The integer formula
    // must land within the one tick of rounding that slot0's tick carries.
    const px = pairPriceX18({sqrtPriceX96: ARGUS_SQRT[PIN], baseIsToken0: false, baseDecimals: 18, counterDecimals: 6});
    const byTick = 1e12 / 1.0001 ** Number(ARGUS_TICK);
    const got = Number(px) / 1e18;
    assert.ok(Math.abs(got - byTick) / byTick < 1.5e-4, `sqrtP says ${got}, the tick says ${byTick}`);

    // THE SAME MARKET ON EITHER FACE OF THE GAS TOKEN. A native pool quotes
    // 18dp USDC, so its raw price is 1e12 larger and its sqrtP 1e6 larger; read
    // at six decimals it would be a trillion times wrong.
    const native = pairPriceX18({sqrtPriceX96: ARGUS_SQRT[PIN] / 10n ** 6n, baseIsToken0: false, baseDecimals: 18, counterDecimals: 18});
    assert.ok(Number(native) / Number(px) > 0.999999 && Number(native) / Number(px) < 1.000001, "0x3600 at 6dp and native at 18dp must agree");
    const wrongScale = pairPriceX18({sqrtPriceX96: ARGUS_SQRT[PIN] / 10n ** 6n, baseIsToken0: false, baseDecimals: 18, counterDecimals: 6});
    assert.ok(wrongScale > px * 10n ** 11n, "a native pool read at six decimals is off by 1e12");

    // Depth: the USDC side of the in-range liquidity, against what the pool holds.
    const depth = counterDepth18({liquidity: ARGUS_LIQ, sqrtPriceX96: ARGUS_SQRT[PIN], counterIsToken0: true, counterDecimals: 6});
    assert.ok(depth > 10_000n * 10n ** 18n, `ARGUS/USDC is ${depth / 10n ** 18n} USDC deep, over the floor`);
    assert.equal(spreadBps([100n, 105n]), 500);
    assert.equal(spreadBps([0n, 1n]), null, "a zero price is no price, not an infinite spread");
    assert.equal(valueX18(2n * 10n ** 18n, 3n * 10n ** 15n), 6n * 10n ** 15n);
  });

  // --- the quote's price: priced, and each way it is refused -----------------

  it("prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads", async () => {
    const rpc = priceChain({v3: ARGUS_V3});
    const p = await priceQuoteInUsdc(rpc, ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(p.ok, true, `ARGUS must price: ${p.why}`);
    assert.equal(p.venue, "v3");
    assert.equal(p.pool, ARGUS_POOL);
    assert.equal(p.fee, 10000);
    assert.equal(p.candidates, 1, "ARGUS has one USDC pool: no other v3 tier, no hookless v4 pool");
    assert.deepEqual(p.samples.map((s) => s.block), [PIN, PIN - 10n, PIN - 20n]);
    const lows = p.samples.map((s) => s.priceX18);
    assert.equal(p.usdcPerQuoteX18, lows.reduce((a, b) => (b < a ? b : a)), "valued at the LOWEST read");
    assert.ok(p.spreadBps <= PRICE_DEFAULTS.maxSpreadBps);
    assert.equal(p.ageSeconds, Number(PIN_TS - ARGUS_OBS_TS));
    assert.ok(p.depthUsdc18 <= ARGUS_USDC6 * 10n ** 12n, "v3 depth never exceeds the USDC the pool holds");
    // Every read is its own request: no batch, which Infura refuses.
    assert.ok(rpc.sent.every((s) => typeof s.method === "string"));
    // And the eight hookless v4 keys were all asked, on both faces of USDC.
    const svAsks = rpc.sent.filter((s) => s.method === "eth_call" && s.params[0].to === STATE_VIEW && s.params[0].data.startsWith(SEL.svGetSlot0));
    assert.equal(svAsks.length, 8);
  });

  it("refuses a quote with no USDC pool at all", async () => {
    const p = await priceQuoteInUsdc(priceChain({}), ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(p.ok, false);
    assert.equal(p.stage, "discover");
    assert.match(p.why, /no canonical USDC pool/);
    // And a Portal that names no StateView refuses too: "deepest" cannot be
    // claimed about a search that skipped a venue.
    const blind = await priceQuoteInUsdc(priceChain({v3: ARGUS_V3}), ARGUS_Q, {at: PIN, venue: {stateView: null, poolManager: null}});
    assert.equal(blind.ok, false);
    assert.match(blind.why, /no v4 StateView/);
  });

  it("refuses a stale price, and one whose three reads disagree", async () => {
    // Stale: the pool's price last moved a day and a second before PIN.
    const oldObs = {10000: {...ARGUS_V3[10000], obsTs: PIN_TS - 86_401n}};
    const stale = await priceQuoteInUsdc(priceChain({v3: oldObs}), ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(stale.ok, false);
    assert.equal(stale.stage, "stale");
    assert.match(stale.why, /stale/);
    const uninit = await priceQuoteInUsdc(priceChain({v3: {10000: {...ARGUS_V3[10000], obsInit: false}}}), ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(uninit.ok, false);
    assert.equal(uninit.stage, "stale");

    // Disagree: ten blocks earlier the pool stood 11% higher, the shape of a
    // price pushed for a moment. sqrtP * 1.054 is price * 1.111.
    const pushed = {...ARGUS_SQRT, [PIN - 10n]: (ARGUS_SQRT[PIN] * 1054n) / 1000n};
    const moved = await priceQuoteInUsdc(priceChain({v3: {10000: {...ARGUS_V3[10000], sqrt: pushed}}}), ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(moved.ok, false);
    assert.equal(moved.stage, "samples");
    assert.match(moved.why, /reads disagree/);

    // CONTROL: a 2% move inside the window is inside the 500 bps tolerance.
    const drift = {...ARGUS_SQRT, [PIN - 10n]: (ARGUS_SQRT[PIN] * 1010n) / 1000n};
    const ok = await priceQuoteInUsdc(priceChain({v3: {10000: {...ARGUS_V3[10000], sqrt: drift}}}), ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(ok.ok, true, ok.why);
    // And it is valued at the LOWEST read, which here is the one ten blocks
    // back: a higher sqrtP is fewer USDC per ARGUS when ARGUS is token1.
    assert.ok(ok.usdcPerQuoteX18 < ok.samples[0].priceX18, "valued at the lowest of the three, not the newest");
    assert.equal(ok.usdcPerQuoteX18, ok.samples[1].priceX18);

    // THE REAL ONE. ARGUS at 20,360,454, six seconds after a sell moved it
    // 15.7%: two reads say one price and the third another, and it is refused.
    const spike = await priceQuoteInUsdc(
      priceChain({
        v3: {10000: {...ARGUS_V3[10000], sqrt: SPIKE_SQRT, tick: 345_018n, usdc6: 62_902_696_940n, obsTs: 1_789_155_949n}},
        blockTs: SPIKE_TS,
      }),
      ARGUS_Q,
      {at: SPIKE, venue: VENUE}
    );
    assert.equal(spike.ok, false);
    assert.equal(spike.stage, "samples");
    assert.ok(spike.spreadBps > 1500, `the recorded spike is ${spike.spreadBps} bps`);
  });

  it("refuses a pool under the depth floor, a factory that disagrees with its pool, and two markets that disagree", async () => {
    // Thin: the same pool with a hundredth of its liquidity.
    const thin = await priceQuoteInUsdc(priceChain({v3: {10000: {...ARGUS_V3[10000], liq: ARGUS_LIQ / 100n}}}), ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(thin.ok, false);
    assert.equal(thin.stage, "floor");
    assert.match(thin.why, /under the 10000\.00 USDC floor/);
    // A narrow position: vast virtual depth, little USDC behind it.
    const narrow = await priceQuoteInUsdc(priceChain({v3: {10000: {...ARGUS_V3[10000], liq: ARGUS_LIQ * 100n, usdc6: 5_000n * 10n ** 6n}}}), ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(narrow.ok, false, "depth is the SMALLER of the virtual reserve and what the pool holds");
    assert.equal(narrow.stage, "floor");

    // The factory names a pool that says it is some other pair.
    const liar = await priceQuoteInUsdc(priceChain({v3: {10000: {...ARGUS_V3[10000], t1: BABY}}}), ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(liar.ok, false);
    assert.equal(liar.stage, "discover");
    assert.match(liar.why, /factory and its pool disagree/);

    // A deep hookless v4 pool against NATIVE USDC at another price. Native is
    // currency0 and 18dp; its sqrtP is 1e6 the 0x3600 pool's at the same price.
    const nativeId = poolIdOf({currency0: ZEROA, currency1: ARGUS, fee: 3000, tickSpacing: 60, hooks: ZEROA});
    const same = ARGUS_SQRT[PIN] / 10n ** 6n;
    const twoMarkets = (sqrtNative) =>
      priceChain({v3: ARGUS_V3, v4: {[nativeId]: {sqrt: sqrtNative, lpFee: 3000, liq: ARGUS_LIQ * 10n ** 6n}}});
    const split = await priceQuoteInUsdc(twoMarkets((same * 90n) / 100n), ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(split.ok, false);
    assert.equal(split.stage, "venues");
    assert.match(split.why, /disagree/);
    // CONTROL: the same second market at the same price agrees - and, being
    // deeper, is the one priced, which then needs a v4 Swap in the last page.
    const agree = await priceQuoteInUsdc(twoMarkets(same), ARGUS_Q, {at: PIN, venue: VENUE});
    assert.equal(agree.ok, false, "the deeper market is v4, and with no Swap log it is stale");
    assert.equal(agree.stage, "stale");
    assert.match(agree.why, /no Swap in the 10000 blocks/);
    const traded = await priceQuoteInUsdc(
      priceChain({
        v3: ARGUS_V3,
        v4: {[nativeId]: {sqrt: same, lpFee: 3000, liq: ARGUS_LIQ * 10n ** 6n}},
        logs: [{blockNumber: "0x" + (PIN - 100n).toString(16), topics: [TOPIC_.v4Swap, nativeId]}],
      }),
      ARGUS_Q,
      {at: PIN, venue: VENUE}
    );
    assert.equal(traded.ok, true, traded.why);
    assert.equal(traded.venue, "v4");
    assert.equal(traded.usdcLeg, "native USDC");
    assert.equal(traded.candidates, 2);
  });

  // --- BABYARGUS, planned end to end on its real shape -----------------------

  const pricedCtx = async (extra = {}) => {
    const rpc = priceChain({v3: ARGUS_V3});
    const cache = new Map();
    const quotePrice = await quotePriceFor(rpc, BABYARGUS, {at: PIN, cache});
    const tokenPrice = await priceLaunchToken(rpc, BABYARGUS, {at: PIN, venue: VENUE});
    return {rpc, ctx: {...ctx, quotePrice, tokenPrice, ...extra}};
  };

  it("collects BABYARGUS when its ARGUS harvest is worth its gas in USDC, and values the BABY leg by two hops", async () => {
    const {rpc, ctx: c} = await pricedCtx();
    assert.equal(c.quotePrice.ok, true, c.quotePrice.why);
    assert.equal(c.tokenPrice.ok, true, c.tokenPrice.why);
    assert.equal(c.tokenPrice.poolId, BABY_POOL_ID, "the Portal's poolIdFor and the locker's poolId() agree");

    const r = await planCollect(rpc, BABYARGUS, c);
    assert.equal(r.ok, true, r.why);
    assert.equal(r.quoteIsToken0, false, "ARGUS is currency1 of BABYARGUS's pool");
    assert.equal(r.quoteNative18, BABY_COLLECT[1], "the ARGUS leg, at ARGUS's own 18 decimals");
    assert.equal(r.tokenRaw18, BABY_COLLECT[0]);
    const usd = valueX18(BABY_COLLECT[1], c.quotePrice.usdcPerQuoteX18);
    assert.equal(r.quoteValueUsdc18, usd);
    assert.equal(r.cost, BABY_COLLECT_GAS * GAS_PRICE);
    assert.equal(r.act, true, `a ${usd} wei harvest against ${r.cost} wei of gas must crank: ${r.why}`);
    assert.equal(r.calldata, SEL.collect);
    assert.match(r.why, /in USDC/);
    assert.match(r.why, /token leg, two hops: .* BABYARGUS x .* ARGUS \(its own pool\) = .* ARGUS x .* USDC = .* USDC, not in the trigger/);

    // The token leg: BABY -> ARGUS in its own pool, then ARGUS -> USDC.
    const argusPerBaby = pairPriceX18({sqrtPriceX96: BABY_SQRT, baseIsToken0: true, baseDecimals: 18, counterDecimals: 18});
    assert.equal(r.tokenPriceQuoteX18, argusPerBaby);
    assert.equal(r.tokenValueQuote18, valueX18(BABY_COLLECT[0], argusPerBaby));
    assert.equal(r.tokenValueUsdc18, valueX18(r.tokenValueQuote18, c.quotePrice.usdcPerQuoteX18));
    assert.equal(r.totalValueUsdc18, r.quoteValueUsdc18 + r.tokenValueUsdc18);
    // The quote leg alone decides: the same harvest with no token leg decides the same.
    assert.equal(r.quotePrice.ok, true);
    assert.equal(r.quotePrice.usdcPerQuoteX18, c.quotePrice.usdcPerQuoteX18, "the price rides on the row for the sender");
    assert.ok(r.maxIdle, "the --max-idle band is computed in USDC, as on a USDC launch");

    // THE SENDER re-values the re-simulated leg at the plan's price, and still
    // refuses the same row with its price taken off.
    const still = recheckVerdict(r, {ok: true, ret: ret(w(BABY_COLLECT[0]), w(BABY_COLLECT[1]))});
    assert.equal(still.send, true, still.why);
    assert.match(still.why, /wei of USDC/);
    const dust = recheckVerdict(r, {ok: true, ret: ret(w(0), w(1n))});
    assert.equal(dust.send, false, "a harvest another keeper took down to dust is not sent");
    // One ARGUS left is 1e18 wei: about seventy times the gas at parity, and
    // under a tenth of it in USDC. Re-valued at the plan's price, not sent.
    const oneArgus = recheckVerdict(r, {ok: true, ret: ret(w(0), w(10n ** 18n))});
    assert.equal(oneArgus.send, false, `one ARGUS is worth less than the collect's gas in USDC: ${oneArgus.why}`);
    const unpriced = {...r, quotePrice: undefined};
    const refused = recheckVerdict(unpriced, {ok: true, ret: ret(w(BABY_COLLECT[0]), w(BABY_COLLECT[1]))});
    assert.equal(refused.send, false);
    assert.match(refused.problem, /never plans/);
    // A price that FAILED is no price, even carrying a number: the flag decides.
    const failedPrice = {...r, quotePrice: {ok: false, why: "stale", usdcPerQuoteX18: 10n ** 18n}};
    assert.equal(recheckVerdict(failedPrice, {ok: true, ret: ret(w(1), w(BABY_COLLECT[1]))}).send, false);
  });

  it("keeps today's refusal for BABYARGUS whenever its price is refused or was never read", async () => {
    const {rpc} = await pricedCtx();
    const staleRpc = priceChain({v3: {10000: {...ARGUS_V3[10000], obsTs: PIN_TS - 90_000n}}});
    const stale = await quotePriceFor(staleRpc, BABYARGUS, {at: PIN, cache: new Map()});
    assert.equal(stale.ok, false);
    for (const quotePrice of [stale, undefined]) {
      const r = await planCollect(rpc, BABYARGUS, {...ctx, quotePrice});
      assert.equal(r.ok, true, "a withheld decision is not an unreadable row");
      assert.equal(r.act, false, "no solid price, no auto-collect");
      assert.equal(r.calldata, undefined);
      assert.equal(r.maxIdle, undefined);
      assert.match(r.why, /not Arc's gas token/);
      assert.match(r.why, /will NOT auto-collect/);
      assert.match(r.why, /crank it by hand/);
      assert.equal(r.priceRefused, true, "the row says it was withheld for want of a price");
      if (quotePrice) assert.match(r.why, /no price between them could be established: .*stale/);
    }
  });

  it("tags only a row withheld for want of a price REFUSED, not a priced hold or an empty claim", async () => {
    const {printReport} = await import("./keeper.mjs");
    const {rpc, ctx: c} = await pricedCtx();
    // A harvest history: one FeesCollected an hour after another, ARGUS in word 1.
    const collectLogs = [
      {blockNumber: "0x0", data: ret(w(0), w(0))},
      {blockNumber: "0x" + (7_115).toString(16), data: ret(w(BABY_COLLECT[0]), w(BABY_COLLECT[1]))},
    ];
    const priced = await planCollect(rpc, {...BABYARGUS, collectLogs}, c);
    const perHour = accrualPerHour(collectLogs, false, 0.506, 18);
    assert.equal(priced.accrualPerHourNative18, perHour, "the locker's rate, in ARGUS");
    assert.equal(priced.accrualPerHourUsdc18, valueX18(perHour, c.quotePrice.usdcPerQuoteX18), "and in USDC at this run's price");
    assert.equal(priced.maxIdle.accrualPerHour, priced.accrualPerHourUsdc18, "the USDC band is set against the USDC rate");
    const refused = await planCollect(rpc, BABYARGUS, {...ctx});
    const emptyClaim = {action: "creator-claim", ok: true, act: false, reportOnly: true, symbol: "BABYARGUS", splitter: BABY_SPLITTER, quoteAsset: ARGUS, quoteDecimals: 18, quoteSymbol: "ARGUS", quoteIsGasToken: false, why: "nothing is parked for the creator (the splitter answered NothingToClaim())"};
    const lines = [];
    const log = console.log;
    console.log = (s = "") => lines.push(String(s));
    try {
      printReport({
        chainId: 5042, head: String(PIN), headTime: "t", readAt: String(PIN), pinned: true, chainHead: String(PIN), blocksBehindHead: "0",
        endpoint: "x", gasPriceGwei: "40.00", blockGasLimit: "30000000", armed: false, seed: {deployers: [], pads: []},
        pads: [], discoveredPads: {}, launches: [], actions: [priced, refused, emptyClaim], problems: [], wouldSend: 1,
        rpcCalls: 0, rpcRateLimited: 0, rpcTransportFailures: 0,
      });
    } finally {
      console.log = log;
    }
    const tags = lines.filter((l) => /^ {4}\S/.test(l)).map((l) => l.trim().split(/\s+/)[0]);
    // A creator-claim row tags `read-only`, never `hold`: the keeper is not
    // waiting for it to clear anything, and will not claim it when it does.
    assert.deepEqual(tags, ["CRANK", "REFUSED", "read-only"]);
    // The priced row prints its price and both legs, the trigger marked.
    assert.ok(lines.some((l) => /price {2}1 ARGUS = 0\.\d{8} USDC, the lowest of 3 reads/.test(l)));
    assert.ok(lines.some((l) => /value {2}quote leg [\d.]+ USDC {2}<- the trigger/.test(l)));
    assert.ok(lines.some((l) => /value {2}token leg [\d.]+ ARGUS = [\d.]+ USDC \(two hops/.test(l)));
    assert.ok(
      lines.some((l) => /earns [\d.]+ ARGUS\/hour, from its own harvest history = [\d.]+ USDC\/hour at this run's ARGUS price/.test(l)),
      "an ARGUS/hour rate is never printed above a USDC/hour band without its USDC figure"
    );
  });

  /** The same chain with BABYARGUS's locker answering another harvest. */
  const harvesting = (baby, argus) => {
    const rpc = priceChain({v3: ARGUS_V3});
    rpc.send = ((orig) => async (method, params) => {
      if (method === "eth_call" && params[0].to === BABY_LOCKER && params[0].data === SEL.collect) {
        rpc.calls++;
        return ret(w(baby), w(argus));
      }
      return orig(method, params);
    })(rpc.send);
    return rpc;
  };

  it("says a token-only harvest is a harvest, in USDC, and does not trigger on it", async () => {
    const {ctx: c} = await pricedCtx();
    const r = await planCollect(harvesting(BABY_COLLECT[0], 0n), BABYARGUS, c);
    assert.equal(r.ok, true);
    assert.equal(r.act, false);
    assert.match(r.why, /no QUOTE accrued, but \d+ token units have, worth [\d.]+ USDC by two hops/);
    assert.ok(r.tokenValueUsdc18 > 0n);

    // THE PRICE DECIDES, NOT THE COUNT. Five ARGUS is 370 times the gas read
    // one-for-one, and under half of it in USDC: held, as a USDC launch would be.
    const five = await planCollect(harvesting(0n, 5n * 10n ** 18n), BABYARGUS, c);
    assert.equal(five.ok, true);
    assert.equal(five.act, false, `five ARGUS is not worth ${five.cost} wei of gas: ${five.why}`);
    assert.match(five.why, /below its own gas cost/);
    const thousand = await planCollect(harvesting(0n, 1000n * 10n ** 18n), BABYARGUS, c);
    assert.equal(thousand.act, false, "1,000 ARGUS is about 91x its gas in USDC, under the 100x bar");
    const twoThousand = await planCollect(harvesting(0n, 2000n * 10n ** 18n), BABYARGUS, c);
    assert.equal(twoThousand.act, true, `2,000 ARGUS clears 100x: ${twoThousand.why}`);

    // AND THE BABY LEG'S FIRST HOP NEEDS ITS TWO NAMES FOR THE POOL TO AGREE.
    const wrongId = "0x" + "11".repeat(32);
    const split = await priceLaunchToken(priceChain({v3: ARGUS_V3, padPoolId: wrongId}), BABYARGUS, {at: PIN, venue: VENUE});
    assert.equal(split.ok, false);
    assert.match(split.why, /two reads disagree/);
    const r2 = await planCollect(harvesting(BABY_COLLECT[0], BABY_COLLECT[1]), BABYARGUS, {...c, tokenPrice: split});
    assert.equal(r2.act, true, "an unpriced token leg refuses nothing: it is not in the trigger");
    assert.equal(r2.tokenValueUsdc18, undefined);
    assert.match(r2.tokenUnpriced, /disagree/);
  });

  it("weighs BABYARGUS's creator claim in USDC, and refuses it without a price", async () => {
    // What §8.2's simulation credited the creator under a 4000-bps split.
    const credited = 5_723_580_000_000_000_000_000n;
    const claimRpc = (step) => {
      const r = fakeRpc(chainOf([contractFake("price-claim-splitter", "ArgusV4HookedSplitter", BABY_SPLITTER, {answers: {[SEL.claimFor]: () => step}})]));
      r.estimateGas = async () => ({ok: true, gas: 60_000n});
      return r;
    };
    const {ctx: c} = await pricedCtx();
    const route = {ok: true, route: "eoa", creator: CREATOR};
    const paid = await planCreatorClaim(claimRpc({result: ret(w(credited), w(0))}), BABYARGUS, {...c, creatorRoute: route});
    assert.equal(paid.ok, true, paid.why);
    assert.equal(paid.act, false, "the share is valued in USDC and is still never the keeper's to claim");
    assert.equal(paid.calldata, undefined, "claim(address) pays the creator whoever sends it, and this keeper never does");
    assert.equal(paid.quoteValueUsdc18, valueX18(credited, c.quotePrice.usdcPerQuoteX18));
    assert.match(paid.why, /USDC\) is WAITING for the creator/);
    assert.match(paid.why, /worth fetching/, `5,723 ARGUS clears 2x a claim's gas, which is the creator's to act on: ${paid.why}`);
    assert.equal(recheckVerdict(paid, {ok: true, ret: ret(w(credited), w(0))}).send, false);

    // A share worth less than twice the claim's gas, IN USDC, is held - even
    // though as a raw count of ARGUS it is far over the old one-for-one bar.
    const px = c.quotePrice.usdcPerQuoteX18;
    const underBar = ((2n * 60_000n * GAS_PRICE - 1n) * 10n ** 18n) / px;
    const held = await planCreatorClaim(claimRpc({result: ret(w(underBar), w(0))}), BABYARGUS, {...c, creatorRoute: route});
    assert.equal(held.act, false, `${held.why}`);
    assert.match(held.why, /under 2x/);
    assert.ok(underBar > 2n * 60_000n * GAS_PRICE, "at parity this share would have cleared the bar");

    const unpriced = await planCreatorClaim(claimRpc({result: ret(w(credited), w(0))}), BABYARGUS, {...ctx, creatorRoute: route});
    assert.equal(unpriced.act, false);
    assert.equal(unpriced.priceRefused, true, "with no accepted price the row still declines to put a USDC figure on it");
    assert.match(unpriced.why, /not Arc's gas token/);
    assert.match(unpriced.why, /creator claims it themselves from the site/);
    assert.equal(recheckVerdict({...paid, quotePrice: undefined}, {ok: true, ret: ret(w(credited), w(0))}).send, false);
  });

  // --- one harvest, one price: the steps after the collect ------------------

  const BABY_TRACKER = "0x93665200af29268352988ca7eea9e4a45be160cb"; // payoutAsset ARGUS, 18dp, mode 1 (read)
  const SPLIT_GAS = 414_114n; // BABYARGUS's one real splitter crank, tx 0xcda74ba5
  // What BABYARGUS's splitter would split right after its collect: the ARGUS
  // the collect forwards, and the BABY it forwards plus the 220,403.23 BABY
  // already sitting there (read at PIN).
  const SPLIT_ARGUS = BABY_COLLECT[1];
  const SPLIT_BABY = BABY_COLLECT[0] + 220_403_226_343_184_867_365_966n;

  const babySplitter = (argus, baby) => {
    const r = fakeRpc(
      chainOf([
        contractFake("price-baby-splitter", "ArgusV4HookedSplitter6", BABY_SPLITTER, {
          answers: {
            [SEL.rangeBound]: {result: ret(w(1))},
            [SEL.pendingPrincipalQuote6]: {result: ret(w(0))},
            [SEL.pendingPrincipalToken18]: {result: ret(w(0))},
            [SEL.splitterDistribute]: {result: ret(w(argus), w(baby))},
          },
        }),
      ])
    );
    r.estimateGas = async () => ({ok: true, gas: SPLIT_GAS});
    return r;
  };
  const babyTracker = ({payoutAsset = ARGUS, unaccounted = 0n} = {}) => {
    const r = fakeRpc(
      chainOf([
        contractFake("price-baby-tracker", "ArgusV4RewardTracker6", BABY_TRACKER, {
          answers: {
            [SEL.totalShares]: {result: ret(w(10n ** 27n))},
            [SEL.heldPayout]: {result: ret(w(0))},
            [SEL.payoutDecimals]: {result: ret(w(18))},
            [SEL.payoutAsset]: {result: ret(aWord(payoutAsset))},
            [SEL.distribute]: {result: ret(w(1))},
            [SEL.syncDeposit]: unaccounted > 0n ? {result: ret(w(unaccounted))} : {error: {code: 3, message: "execution reverted", data: NOTHING_DEPOSITED}},
          },
        }),
      ])
    );
    r.estimateGas = async () => ({ok: true, gas: 150_000n});
    return r;
  };
  const BABY_TRACKED = {...BABYARGUS, tracker: BABY_TRACKER, rewardMode: 1};

  it("splits BABYARGUS's harvest at the pool price, and not at one ARGUS to the USDC", async () => {
    const {ctx: c} = await pricedCtx();
    const px = c.quotePrice.usdcPerQuoteX18;
    const cost = SPLIT_GAS * GAS_PRICE;

    // Right after the collect: 10,357 ARGUS is about 760x the crank's gas in USDC.
    const after = await planSplitterDistribute(babySplitter(SPLIT_ARGUS, SPLIT_BABY), BABYARGUS, c);
    assert.equal(after.ok, true, after.why);
    assert.equal(after.act, true, after.why);
    assert.equal(after.quoteValueUsdc18, valueX18(SPLIT_ARGUS, px));
    assert.equal(after.value, after.quoteValueUsdc18, "the splitter's value test ran on the USDC figure");
    assert.equal(after.tokenValueUsdc18, valueX18(valueX18(SPLIT_BABY, c.tokenPrice.quotePerTokenX18), px), "the BABY leg by two hops");
    assert.equal(after.quotePrice.usdcPerQuoteX18, px, "the same accepted price the collect was decided at");
    assert.match(after.why, /in USDC\. priced: 1 ARGUS = /);
    assert.doesNotMatch(after.why, /NOT A PRICE/);

    // THE DIFFERENCE ONE-FOR-ONE MADE. A thousand ARGUS is 60,000x this gas read
    // as a thousand USDC, and about 74x read at the pool: under the 100x bar.
    const thousand = 1_000n * 10n ** 18n;
    assert.ok(thousand >= 100n * cost, "at parity it clears the bar by miles");
    const held = await planSplitterDistribute(babySplitter(thousand, 0n), BABYARGUS, c);
    assert.equal(held.act, false, `a thousand ARGUS is not worth 100x this gas in USDC: ${held.why}`);
    assert.match(held.why, /only \d+x its gas cost/);
    assert.equal(held.value, valueX18(thousand, px));

    // A token-only splitter is a hold with its two-hop value on it, as on USDC.
    const tokenOnly = await planSplitterDistribute(babySplitter(0n, SPLIT_BABY), BABYARGUS, c);
    assert.equal(tokenOnly.act, false);
    assert.match(tokenOnly.why, /no QUOTE unaccounted, but \d+ token units are, worth [\d.]+ USDC by two hops/);

    // No accepted price: refused like the collect, amounts and gas still on the
    // row. A refused price that carries a number is still no price: the flag decides.
    for (const quotePrice of [undefined, {ok: false, stage: "samples", why: "the reads disagree", usdcPerQuoteX18: 10n ** 18n}]) {
      const r = await planSplitterDistribute(babySplitter(SPLIT_ARGUS, SPLIT_BABY), BABYARGUS, {...ctx, quotePrice});
      assert.equal(r.ok, true);
      assert.equal(r.act, false);
      assert.equal(r.priceRefused, true);
      assert.equal(r.gas, SPLIT_GAS);
      assert.match(r.why, /is this split worth its gas/);
      assert.match(r.why, /crank it by hand/);
    }
    // Nothing to do needs no price and is not called refused.
    const idle = await planSplitterDistribute(babySplitter(0n, 0n), BABYARGUS, {...ctx});
    assert.equal(idle.priceRefused, undefined);
    assert.match(idle.why, /nothing unaccounted/);
  });

  it("pays BABYARGUS's holders at the pool price, and refuses without one", async () => {
    const {ctx: c} = await pricedCtx();
    const px = c.quotePrice.usdcPerQuoteX18;
    const A = "0xa000000000000000000000000000000000000001";
    const B = "0xb000000000000000000000000000000000000002";
    const owedA = 218_190_000_000_000_000_000n; // 218.19 ARGUS: the smallest of the four real payouts
    const owedB = 3n * 10n ** 18n; // 3 ARGUS
    let scanned = 0;
    const reader = async () => {
      scanned++;
      return {ok: true, scale: 18, comparableToGas: true, holders: [{address: A, owedRaw: owedA}, {address: B, owedRaw: owedB}]};
    };
    const payCtx = {...c, minPayoutMultiple: 2n};

    const r = await planDistribute(babyTracker(), BABY_TRACKED, payCtx, reader);
    assert.equal(r.ok, true, r.why);
    assert.equal(r.act, true);
    assert.equal(r.payoutAsset, ARGUS, "the tracker pays the quote the price is for");
    assert.deepEqual(r.pay.map((h) => h.address), [A], "218 ARGUS clears 2x a payout's gas in USDC");
    assert.deepEqual(r.skip.map((h) => h.address), [B], "3 ARGUS does not, in USDC");
    assert.equal(r.pay[0].owedNative18, valueX18(owedA, px), "weighed in USDC");
    assert.equal(r.pay[0].owedQuote18, owedA, "the ARGUS figure is kept beside it");
    // At one-for-one, 3 ARGUS is 3e18 wei against a bar of 5e15: it would have been paid.
    assert.ok(owedB > 2n * r.costPerHolder, "the parity reading would have paid B");
    assert.match(r.why, /weighed in USDC at 1 ARGUS = /);

    // No accepted price: refused before a single holder is read.
    scanned = 0;
    const refused = await planDistribute(babyTracker(), BABY_TRACKED, {...ctx, minPayoutMultiple: 2n}, reader);
    assert.equal(refused.act, false);
    assert.equal(refused.priceRefused, true);
    assert.match(refused.why, /withdraw\(\) themselves/);
    assert.equal(scanned, 0, "no holder scan is spent on a decision the keeper will not take");

    // A tracker paying something else cannot be weighed at ARGUS's price.
    const other = await planDistribute(babyTracker({payoutAsset: USDC}), BABY_TRACKED, payCtx, reader);
    assert.equal(other.act, false);
    assert.equal(other.priceRefused, true);
    assert.match(other.why, /not the launch's quote ARGUS/);

    // syncDeposit: the same gate, and with a price the USDC rule (any amount).
    const idleSync = await planSync(babyTracker(), BABY_TRACKED, {...ctx});
    assert.equal(idleSync.act, false);
    assert.equal(idleSync.priceRefused, undefined, "NothingDeposited is nothing to do, not a refusal");
    const syncNoPrice = await planSync(babyTracker({unaccounted: 5n * 10n ** 18n}), BABY_TRACKED, {...ctx});
    assert.equal(syncNoPrice.act, false);
    assert.equal(syncNoPrice.priceRefused, true);
    assert.match(syncNoPrice.why, /crank it by hand/);
    const syncPriced = await planSync(babyTracker({unaccounted: 5n * 10n ** 18n}), BABY_TRACKED, c);
    assert.equal(syncPriced.act, true);
    assert.equal(syncPriced.quotePrice.ok, true);

    // AND THE SENDER: a downstream row on a non-gas launch without its price is
    // refused whatever its re-simulation says; with it, it goes as on USDC.
    const split = await planSplitterDistribute(babySplitter(SPLIT_ARGUS, SPLIT_BABY), BABYARGUS, c);
    const rechecks = [
      [r, {ok: true, ret: ret(w(1))}],
      [split, {ok: true, ret: ret(w(SPLIT_ARGUS), w(SPLIT_BABY))}],
      [syncPriced, {ok: true, ret: ret(w(5n * 10n ** 18n))}],
    ];
    for (const [row, resim] of rechecks) {
      assert.equal(row.act, true, `${row.action} is planned to crank`);
      assert.equal(recheckVerdict(row, resim).send, true, `${row.action} with its price`);
      const bare = recheckVerdict({...row, quotePrice: undefined}, resim);
      assert.equal(bare.send, false, `${row.action} without its price`);
      assert.match(bare.problem, /without a price/);
    }
  });

  it("takes the pricing policy from flags, and refuses a flag that is not a whole number", async () => {
    const {parseArgs} = await import("./keeper.mjs");
    const o = parseArgs(["--quote-min-depth", "25000", "--quote-max-spread", "300", "--quote-max-age", "3600"]);
    assert.equal(o.priceOpts.minDepthUsdc18, 25_000n * 10n ** 18n);
    assert.equal(o.priceOpts.maxSpreadBps, 300);
    assert.equal(o.priceOpts.maxAgeSeconds, 3600);
    assert.deepEqual(parseArgs([]).priceOpts, {}, "no flag, the defaults in lib/price.mjs");
    assert.ok(parseArgs(["--quote-max-spread", "5%"]).bad);
    assert.ok(parseArgs(["--quote-min-depth"]).bad);
  });
});

describe("Portal #7: the quote is converted, and the launch pays in USDC", () => {
  const ZEROA = "0x0000000000000000000000000000000000000000";
  const USDC = FIXED_QUOTE.asset;
  const ARGUS = "0xece5ca8bf9220718e5727754026757512212cb3c";
  const ARGUS_POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02";
  const PAD7 = "0x7777000000000000000000000000000000000007";
  const REGISTRY = "0x7777000000000000000000000000000000000021";
  const FORWARDER = "0x7777000000000000000000000000000000000022";
  const CONVERTER = "0x7777000000000000000000000000000000000023";
  const KEEPER_KEY = "0x7777000000000000000000000000000000000eee";
  const TOKEN7 = "0x7777000000000000000000000000000000000008";
  const SPLITTER7 = "0x7777000000000000000000000000000000000005";
  const SPLITTER7B = "0x7777000000000000000000000000000000000015";
  const LOCKER7 = "0x7777000000000000000000000000000000000003";
  const HOOK7 = "0x7777000000000000000000000000000000002044";
  const TRACKER7 = "0x7777000000000000000000000000000000000011";
  const TREASURY7 = "0x7777000000000000000000000000000000000099";
  const CREATOR7 = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4";

  const PAD6 = "0x6666000000000000000000000000000000000016";
  const TOKEN6 = "0x6666000000000000000000000000000000000017";
  const SPLITTER6 = "0x6666000000000000000000000000000000000015";
  const LOCKER6 = "0x6666000000000000000000000000000000000013";
  const HOOK6 = "0x6666000000000000000000000000000000002044";
  const TRACKER6 = "0x6666000000000000000000000000000000000011";

  // SPEC_PORTAL7 §6.3, M2, measured on the real ARGUS route at block
  // 20,371,900: spot 0.0013496 USDC, ceiling 280,000 ARGUS, the route's
  // quote-side depth 55,124,398.5 ARGUS, and 280,000 ARGUS realised 368.56 USDC.
  const PX = 1_349_600_000_000_000n;
  const CEILING = 280_000n * 10n ** 18n;
  const DEPTH = 55_124_398n * 10n ** 18n;
  const M2_REALISED_6 = 368_560_000n;
  // SPEC_PORTAL7 §6.2, F1: what one real ARGUS launch had queued after a crank.
  const QUEUE_T = 4_000n * 10n ** 18n;
  const QUEUE_C = 7_000n * 10n ** 18n;
  const QUEUE_D = 10_096_380_000_000_000_000_000n;
  const QUEUE = QUEUE_T + QUEUE_C + QUEUE_D;
  const GAS_PRICE = 40_000_000_000n;
  const NOW = 1_789_200_000;
  const DAY = 86_400;

  const str = (s) => ret(w(32), w(s.length), Buffer.from(s).toString("hex").padEnd(64, "0"));
  const pxOk = {
    ok: true, stage: "priced", usdcPerQuoteX18: PX, venue: "v3", pool: ARGUS_POOL, fee: 10000,
    usdcLeg: "USDC 0x3600", depthUsdc18: 80_000n * 10n ** 18n, spreadBps: 0, ageSeconds: 61,
    samples: [], atBlock: 20_371_900n, candidates: 1, why: "1 ARGUS = 0.00134960 USDC, the lowest of 3 reads",
  };
  const pxRefused = {ok: false, stage: "samples", why: "the three reads disagree"};

  /** The frozen route: the eight words `route()` returns, and the decoded form. */
  const routeWords = (o = {}) =>
    [
      w(o.venue ?? 3), aWord(o.quote ?? ARGUS), aWord(o.pool ?? ARGUS_POOL), aWord(USDC),
      w(o.fee ?? 10000), w(0), w(o.surchargeBps ?? 100), w(o.maxPerWindow ?? CEILING),
    ].join("");
  const routeOf = (o = {}) => ({
    venue: o.venue ?? 3, quote: o.quote ?? ARGUS, pool: o.pool ?? ARGUS_POOL, usdc: USDC,
    fee: o.fee ?? 10000, tickSpacing: 0, surchargeBps: o.surchargeBps ?? 100,
    maxPerWindow: o.maxPerWindow ?? CEILING, words: routeWords(o),
  });
  const conversionOf = (o = {}) => ({
    splitter: o.splitter ?? SPLITTER7,
    keeper: o.keeper ?? FORWARDER,
    registryKeeper: FORWARDER,
    converter: CONVERTER,
    treasury: TREASURY7,
    capPpm: o.capPpm ?? 5000,
    clock: o.clock ?? NOW - 3600,
    staleAfter: o.staleAfter ?? 7 * DAY,
    queue: o.queue ?? {treasury: QUEUE_T, creator: QUEUE_C, dividend: QUEUE_D, total: QUEUE},
    route: routeOf(o.route ?? {}),
    window: o.window ?? {openedAt: 0, ppmUsed: 0, quoteUsed: 0n},
    parkedUsdc6: {treasury: 0n, tracker: 0n},
  });
  const launch7 = (o = {}) => ({
    kind: "v4hooked", launchWords: 11, pad: PAD7, symbol: o.symbol ?? "SEVEN",
    token: o.token ?? TOKEN7, locker: LOCKER7, splitter: o.splitter ?? SPLITTER7, hook: HOOK7,
    tokenIsToken0: true, quoteAsset: ARGUS, quoteDecimals: 18, quoteSymbol: "ARGUS",
    tracker: TRACKER7, splitterTracker: TRACKER7, rewardMode: 1,
    portalRevision: 7, converts: o.converts ?? true,
    payoutAsset: (o.converts ?? true) ? USDC : ARGUS,
    trackerPayoutAsset: (o.converts ?? true) ? USDC : ARGUS,
    conversion: (o.converts ?? true) ? conversionOf(o) : undefined,
  });

  const splitterAnswers = (o = {}) => ({
    [SEL.converts]: {result: ret(w(o.converts ?? 1))},
    [SEL.registry]: {result: ret(aWord(o.registry ?? REGISTRY))},
    [SEL.trackerPayoutAsset]: {result: ret(aWord(o.trackerPayout ?? USDC))},
    [SEL.rewardTracker]: {result: ret(aWord(TRACKER7))},
    [SEL.keeper]: {result: ret(aWord(FORWARDER))},
    [SEL.convertCapPpm]: {result: ret(w(5000))},
    [SEL.convertClock]: {result: ret(w(o.clock ?? NOW - 3600))},
    [SEL.staleAfter]: {result: ret(w(7 * DAY))},
    [SEL.toConvertTreasury]: {result: ret(w(QUEUE_T))},
    [SEL.toConvertCreator]: {result: ret(w(QUEUE_C))},
    [SEL.toConvertDividend]: {result: ret(w(QUEUE_D))},
    [SEL.route]: {result: "0x" + routeWords()},
    // `windowRet` models the getter CHANGING SHAPE under the keeper, which is
    // what the security review's move of the budget to `ArgusKeeperForwarder`
    // does to it. A `reverts:` entry could not model it: a fake may not refuse a
    // selector its own subject declares, and that rule is the whole instrument.
    [SEL.convertWindow]: {result: o.windowRet ?? ret(w(0), w(0), w(0))},
    [SEL.converter]: {result: ret(aWord(CONVERTER))},
    [SEL.treasury]: {result: ret(aWord(TREASURY7))},
    [SEL.claimableUsdc6]: {result: ret(w(0))},
  });

  const record7 = ret(
    aWord(CREATOR7), w(403400), w(1), aWord(LOCKER7), aWord(HOOK7), aWord(SPLITTER7),
    w(300), w(300), w(6978), w(376400), aWord(ARGUS)
  );
  const zeroEleven = ret(...Array.from({length: 11}, () => w(0)));

  /** A Portal #7 pad with one ARGUS launch on it, end to end. */
  function pad7Chain({registryUsdc = USDC, registryAnswers = true, splitter = {}} = {}) {
    return fakeRpc(
      chainOf([
        recordedFake("portal7-pad", "ArgusV4Portal7", PAD7, {
          answers: {
            [SEL.tokenCount]: {result: ret(w(1))},
            [SEL.launchStructWords]: {result: ret(w(11))},
            [SEL.maxTaxBps]: {result: ret(w(1000))},
            [SEL.getTokens]: {result: ret(w(32), w(1), aWord(TOKEN7))},
            [SEL.registry]: {result: ret(aWord(REGISTRY))},
            [SEL.launches]: (data) =>
              ({result: data.slice(10).toLowerCase() === aWord(ZEROA) ? zeroEleven : record7}),
          },
        }),
        registryAnswers
          ? recordedFake("portal7-registry", "ArgusQuoteRouteRegistry", REGISTRY, {
              answers: {
                [SEL.keeper]: {result: ret(aWord(FORWARDER))},
                [SEL.usdc]: {result: ret(aWord(registryUsdc))},
              },
            })
          : // 🔴 `registry()` ANSWERING AN ADDRESS THAT IS NOT A ROUTE REGISTRY,
            // which is the case the two-sided probe exists for. Modelled as a
            // contract that genuinely declares neither getter rather than as a
            // registry that refuses its own: a fake may not refuse a selector
            // its subject declares, and that rule is the whole instrument.
            contractFake("portal7-not-a-registry", "IERC20Metadata", REGISTRY, {
              reverts: [SEL.keeper, SEL.usdc],
            }),
        recordedFake("portal7-splitter", "ArgusV4HookedSplitter7", SPLITTER7, {
          answers: splitterAnswers(splitter),
        }),
        // Token7 is Token6 plus a tenth `initialize` argument: every getter the
        // keeper sends here is the same function on the same bytecode.
        contractFake("portal7-token", "ArgusV4LaunchToken6", TOKEN7, {
          answers: {
            [SEL.symbol]: {result: str("SEVEN")},
            [SEL.decimals]: {result: ret(w(18))},
            [SEL.totalSupply]: {result: ret(w(10n ** 27n))},
            [SEL.rewardTracker]: {result: ret(aWord(TRACKER7))},
            [SEL.rewardMode]: {result: ret(w(1))},
          },
        }),
        contractFake("portal7-hook", "ArgusV4TaxHook", HOOK7, {
          answers: {[SEL.bonded]: {result: ret(w(0))}, [SEL.bondBound]: {result: ret(w(1))}},
        }),
        contractFake("portal7-quote", "IERC20Metadata", ARGUS, {
          answers: {[SEL.decimals]: {result: ret(w(18))}, [SEL.symbol]: {result: str("ARGUS")}},
        }),
      ])
    );
  }

  /** The chain a conversion plan reads: the converter, the splitter, the forwarder. */
  function convertChain({depth = DEPTH, sim = [QUEUE, 28_000_000n], isKeeper = 1, splitters = [SPLITTER7], gas = 300_000n,
    routeRemaining = CEILING, routeCeiling = CEILING, routeSpent = 0n, routeOpenedAt = 0} = {}) {
    const r = fakeRpc(
      chainOf([
        recordedFake("portal7-converter", "ArgusUsdcConverter", CONVERTER, {
          answers: {[SEL.quoteDepth]: {result: ret(w(depth))}},
        }),
        ...splitters.map((s) =>
          recordedFake("portal7-splitter", "ArgusV4HookedSplitter7", s, {
            answers: {[SEL.splitterConvert]: {result: ret(w(sim[0]), w(sim[1]))}},
          })
        ),
        recordedFake("portal7-forwarder", "ArgusKeeperForwarder", FORWARDER, {
          answers: {
            [SEL.isKeeper]: {result: ret(w(isKeeper))},
            [SEL.forwarderConvert]: {result: ret(w(sim[0]), w(sim[1]))},
            // THE ROUTE-WIDE BUDGET the keeper now reads instead of inferring:
            // remaining, ceiling, spent, openedAt. Defaulting remaining to the
            // whole ceiling leaves the per-launch clamps as the binding ones,
            // which is what the cases below are about.
            [SEL.remainingFor]: {
              result: ret(w(routeRemaining), w(routeCeiling), w(routeSpent), w(routeOpenedAt)),
            },
          },
        }),
      ])
    );
    r.estimateGas = async () => ({ok: true, gas});
    return r;
  }

  const ctx7 = (o = {}) => ({
    gasPriceWei: GAS_PRICE,
    gasBudgetMultiple: 100n,
    minPayoutMultiple: 2n,
    now: NOW,
    keeperAddress: o.keeperAddress === undefined ? KEEPER_KEY : o.keeperAddress,
    convertSlippageBps: o.slippageBps ?? CONVERT_DEFAULTS.slippageBps,
    quotePrice: o.quotePrice === undefined ? pxOk : o.quotePrice,
  });

  /** One launch, planned through its own route's budget. */
  const planOne = async (rpc, launch, o = {}) => {
    const g = groupConvertRoutes([{launch, quotePrice: o.quotePrice === undefined ? pxOk : o.quotePrice}]);
    assert.equal(g.length, 1, "one launch is one route");
    const rows = await planRouteConversions(rpc, g[0], ctx7(o));
    return rows[0];
  };

  /** KILLED BY: `M81-portal7-probe-skipped`, `M82-portal6-read-as-portal7`. */
  it("tells a Portal #7 pad from a Portal #6 pad by registry(), and refuses a registry that is not one", async () => {
    const pad = await readPadLaunches(pad7Chain(), PAD7, "v4hooked");
    assert.equal(pad.ok, true, `a Portal #7 pad must be read, not refused: ${pad.why}`);
    assert.equal(pad.portalRevision, 7);
    assert.equal(pad.registry, REGISTRY);
    assert.equal(pad.registryKeeper, FORWARDER, "the forwarder every launch freezes");
    assert.equal(pad.launchWords, 11, "#7's record is #6's record: eleven words, same names");

    // The shape alone cannot tell them apart, which is why the getter must.
    assert.equal(shape("v4hooked", 11).probesRegistry, true);
    for (const wd of [8, 9, 10]) assert.equal(shape("v4hooked", wd).probesRegistry, false);
    assert.equal(shape("v3", 10).probesRegistry, false);

    // A registry that does not answer BOTH of its own getters is not a route
    // registry, and the pad is refused WHOLE rather than read as a #6.
    const half = await readPadLaunches(pad7Chain({registryAnswers: false}), PAD7, "v4hooked");
    assert.equal(half.ok, false);
    assert.match(half.why, /refusing rather than reading an eleven-word record as a #7 on one getter alone/);
    // And one that converts into something this keeper cannot price or scale.
    const wrongUsdc = await readPadLaunches(pad7Chain({registryUsdc: ARGUS}), PAD7, "v4hooked");
    assert.equal(wrongUsdc.ok, false);
    assert.match(wrongUsdc.why, /not 0x3600/);
  });

  /** KILLED BY: `M83-payout-read-from-word-10`. */
  it("reads a #7 launch's payout asset off the splitter, and never off word 10", async () => {
    const pad = await readPadLaunches(pad7Chain(), PAD7, "v4hooked");
    const L = pad.launches[0];
    assert.equal(L.ok, true, L.why);
    // Word 10 is the PAIRING, and it still says ARGUS - correctly.
    assert.equal(L.quoteAsset, ARGUS);
    assert.equal(quoteOf(L).asset, ARGUS);
    // The payout is the splitter's answer, and it is USDC.
    assert.equal(L.converts, true);
    assert.equal(L.payoutAsset, USDC);
    assert.equal(L.trackerPayoutAsset, USDC);
    assert.equal(payoutOf(L).asset, USDC);
    assert.equal(payoutOf(L).isGasToken, true, "USDC needs no price against gas");
    assert.equal(payoutOf(L).decimals, 6);
    // The frozen route, the keeper and the queue come with it.
    assert.equal(L.conversion.keeper, FORWARDER);
    assert.equal(L.conversion.route.pool, ARGUS_POOL);
    assert.equal(L.conversion.route.surchargeBps, 100);
    assert.equal(L.conversion.route.maxPerWindow, CEILING);
    assert.equal(L.conversion.queue.total, QUEUE);
    assert.equal(L.conversion.capPpm, 5000);
    assert.equal(L.conversion.staleAfter, 7 * DAY, "read, not assumed to be seven days");

    // A keep-listed #7 launch pays in its own quote, and says so.
    const keep = await readPadLaunches(pad7Chain({splitter: {converts: 0, trackerPayout: ARGUS}}), PAD7, "v4hooked");
    const K = keep.launches[0];
    assert.equal(K.converts, false);
    assert.equal(K.payoutAsset, ARGUS);
    assert.equal(payoutOf(K).asset, ARGUS);
    assert.equal(K.conversion, undefined, "nothing converts, so there is no conversion to read");
  });

  /** KILLED BY: `M82-portal6-read-as-portal7`. */
  it("never sends a #7-only selector to a Portal #6 splitter", async () => {
    const six = fakeRpc(
      chainOf([
        // BOUND TO THE REAL #6 PORTAL, which does not declare registry(): the
        // `reverts` list is checked against its compiled ABI, so this arm proves
        // the discriminator's premise rather than assuming it.
        contractFake("portal7-six-pad", "ArgusV4Portal6", PAD6, {
          answers: {
            [SEL.tokenCount]: {result: ret(w(1))},
            [SEL.launchStructWords]: {result: ret(w(11))},
            [SEL.maxTaxBps]: {result: ret(w(1000))},
            [SEL.getTokens]: {result: ret(w(32), w(1), aWord(TOKEN6))},
            [SEL.launches]: (data) =>
              ({
                result:
                  data.slice(10).toLowerCase() === aWord(ZEROA)
                    ? zeroEleven
                    : ret(
                        aWord(CREATOR7), w(403400), w(1), aWord(LOCKER6), aWord(HOOK6), aWord(SPLITTER6),
                        w(300), w(300), w(6978), w(376400), aWord(ARGUS)
                      ),
              }),
          },
          reverts: [SEL.registry],
        }),
        // BOUND TO THE REAL #6 SPLITTER. It declares none of #7's getters, so a
        // keeper that asked one would produce a NAMED FIDELITY FAILURE here
        // rather than a revert it could read as "this launch does not convert".
        contractFake("portal7-six-splitter", "ArgusV4HookedSplitter6", SPLITTER6, {
          answers: {[SEL.rewardTracker]: {result: ret(aWord(TRACKER6))}},
        }),
        contractFake("portal7-six-token", "ArgusV4LaunchToken6", TOKEN6, {
          answers: {
            [SEL.symbol]: {result: str("SIX")},
            [SEL.decimals]: {result: ret(w(18))},
            [SEL.totalSupply]: {result: ret(w(10n ** 27n))},
            [SEL.rewardTracker]: {result: ret(aWord(TRACKER6))},
            [SEL.rewardMode]: {result: ret(w(1))},
          },
        }),
        contractFake("portal7-six-hook", "ArgusV4TaxHook", HOOK6, {
          answers: {[SEL.bonded]: {result: ret(w(0))}, [SEL.bondBound]: {result: ret(w(1))}},
        }),
        contractFake("portal7-six-quote", "IERC20Metadata", ARGUS, {
          answers: {[SEL.decimals]: {result: ret(w(18))}, [SEL.symbol]: {result: str("ARGUS")}},
        }),
      ])
    );
    const pad = await readPadLaunches(six, PAD6, "v4hooked");
    assert.equal(pad.ok, true, `a Portal #6 pad must still be read: ${pad.why}`);
    assert.equal(pad.portalRevision, 6, "registry() reverted, which is what #6 does");
    assert.equal(pad.registry, null);
    const L = pad.launches[0];
    assert.equal(L.ok, true, L.why);
    assert.equal(L.portalRevision, undefined, "a #6 launch carries no #7 fields");
    assert.equal(L.converts, undefined);
    assert.equal(L.conversion, undefined);
    assert.equal(L.payoutAsset, undefined);
    // And `payoutOf` falls through to the quote, so every #6 decision is the
    // decision it was before Portal #7 existed.
    assert.equal(payoutOf(L).asset, ARGUS);
    // The reader itself refuses to ask, given a #6 revision.
    const none = await readConversion(six, L, {revision: 6});
    assert.deepEqual(none, {fields: {}, problems: []});
  });

  /** KILLED BY: `M84-minout-ignores-the-surcharge`, `M85-minout-ignores-the-pool-fee`, `M86-minout-ignores-slippage`. */
  it("derives minOut from the reference price, less the surcharge, the pool fee and the slippage", () => {
    // M2, exactly: 280,000 ARGUS at 0.0013496 realised 368.56 USDC on the real
    // route. The derivation must land UNDER that, and not far under.
    const m = deriveMinOut({
      amountIn: CEILING, surchargeBps: 100, fee: 10000, usdcPerQuoteX18: PX, quoteDecimals: 18, slippageBps: 100,
    });
    assert.equal(m.ok, true, m.why);
    // The converter's own formula, `- 1` included: it does not sell `amountIn`.
    assert.equal(m.sale, ((CEILING - 1n) * 10_000n) / 10_100n);
    assert.equal(m.surchargeBuffer, CEILING - m.sale);
    assert.equal(m.minOut6, 366_701_018n);
    assert.ok(m.minOut6 < M2_REALISED_6, "minOut must clear what the route actually paid");
    const marginBps = Number(((M2_REALISED_6 - m.minOut6) * 10_000n) / M2_REALISED_6);
    assert.ok(marginBps > 0 && marginBps <= 100, `the margin at the ceiling is ${marginBps} bps`);

    // EVERY TERM IS LOAD-BEARING, shown by removing it: without the pool fee the
    // conversion is unreachable and would park forever on the seeded 1% tier.
    const noFee = deriveMinOut({amountIn: CEILING, surchargeBps: 100, fee: 0, usdcPerQuoteX18: PX, quoteDecimals: 18, slippageBps: 100});
    assert.ok(noFee.minOut6 > M2_REALISED_6, "omitting the pool fee makes minOut unreachable");
    const noSurcharge = deriveMinOut({amountIn: CEILING, surchargeBps: 0, fee: 10000, usdcPerQuoteX18: PX, quoteDecimals: 18, slippageBps: 100});
    assert.ok(noSurcharge.minOut6 > m.minOut6, "the surcharge buffer is part of the size that is sold");
    const noSlip = deriveMinOut({amountIn: CEILING, surchargeBps: 100, fee: 10000, usdcPerQuoteX18: PX, quoteDecimals: 18, slippageBps: 0});
    assert.ok(noSlip.minOut6 > M2_REALISED_6, "at zero slippage the real trade misses its own minOut");

    // Refusals rather than a number nobody can defend.
    assert.equal(deriveMinOut({amountIn: 1n, surchargeBps: 100, fee: 10000, usdcPerQuoteX18: PX, quoteDecimals: 18, slippageBps: 100}).ok, false);
    assert.equal(deriveMinOut({amountIn: CEILING, surchargeBps: 100, fee: 10000, usdcPerQuoteX18: 0n, quoteDecimals: 18, slippageBps: 100}).ok, false);
    assert.equal(deriveMinOut({amountIn: CEILING, surchargeBps: 100, fee: 10000, usdcPerQuoteX18: PX, quoteDecimals: 18, slippageBps: 10_000}).ok, false);
  });

  /** KILLED BY: `M87-convert-price-gate-removed`, `M94-minout-zero-is-sent`. */
  it("refuses to convert a launch whose quote has no accepted price", async () => {
    const refused = await planOne(convertChain(), launch7(), {quotePrice: pxRefused});
    assert.equal(refused.ok, true, "nothing failed to read");
    assert.equal(refused.act, false);
    assert.equal(refused.priceRefused, true);
    assert.equal(refused.minOut, undefined, "no price, no minOut, nothing to send");
    assert.match(refused.why, /minOut of 0 is exactly what a stolen key would pass/);
    assert.match(refused.why, /releaseStale/);

    // A price so small that minOut rounds to zero is refused too: a conversion
    // with no floor is the one thing this keeper never sends.
    const tiny = await planOne(convertChain({depth: DEPTH}), launch7({queue: {treasury: 0n, creator: 0n, dividend: 1_000n, total: 1_000n}}), {});
    assert.equal(tiny.act, false);
    assert.match(tiny.why, /minOut rounds to 0|nothing to convert/);

    // THE CONTROL: with the price, the same launch is planned.
    const ok = await planOne(convertChain(), launch7(), {});
    assert.equal(ok.ok, true, ok.why);
    assert.equal(ok.act, true, ok.why);
    assert.ok(ok.minOut > 0n);
  });

  /** KILLED BY: `M88-convert-ignores-the-budget`, `M89-window-never-expires`, `M90-route-budget-not-shared`. */
  it("offers no more than the window's budget, and shares one budget across a route", async () => {
    // The whole queue fits: the ppm cap on this depth is 275,621.99 ARGUS.
    const whole = await planOne(convertChain(), launch7(), {});
    assert.equal(whole.amountIn, QUEUE);
    assert.equal(whole.capped, false);
    assert.equal(whole.budget.capPpm, 5000);

    // A window already spent down to 1,000 ARGUS of the ceiling caps the offer.
    const spent = launch7({window: {openedAt: NOW - 600, ppmUsed: 100, quoteUsed: CEILING - 1_000n * 10n ** 18n}});
    const capped = await planOne(convertChain({sim: [1_000n * 10n ** 18n, 1_300_000n]}), spent, {});
    assert.equal(capped.amountIn, 1_000n * 10n ** 18n);
    assert.equal(capped.capped, true);

    // The same window, one second past CONVERT_WINDOW, is a window that rolled.
    const rolled = launch7({window: {openedAt: NOW - CONVERT_WINDOW_S - 1, ppmUsed: 1_000_000, quoteUsed: CEILING}});
    const fresh = await planOne(convertChain(), rolled, {});
    assert.equal(fresh.amountIn, QUEUE, "an expired window's spend does not count against the new one");

    // 🔴 TWO LAUNCHES, ONE ROUTE, ONE BUDGET. Each queues 200,000 ARGUS against a
    // 280,000 ceiling: planned per launch they would sell 400,000 in one hour.
    const big = {treasury: 0n, creator: 0n, dividend: 200_000n * 10n ** 18n, total: 200_000n * 10n ** 18n};
    const a = launch7({symbol: "SEVEN", splitter: SPLITTER7, queue: big, clock: NOW - 2 * DAY});
    const b = launch7({symbol: "SEVENB", splitter: SPLITTER7B, token: TOKEN7, queue: big, clock: NOW - DAY});
    const groups = groupConvertRoutes([{launch: a, quotePrice: pxOk}, {launch: b, quotePrice: pxOk}]);
    assert.equal(groups.length, 1, "same forwarder, same quote, same pool: one route");
    const rows = await planRouteConversions(
      convertChain({splitters: [SPLITTER7, SPLITTER7B], sim: [200_000n * 10n ** 18n, 260_000_000n]}),
      groups[0],
      ctx7()
    );
    assert.equal(rows.length, 2);
    assert.equal(rows[0].symbol, "SEVEN", "the older parked entitlement is planned first");
    assert.equal(rows[0].amountIn, 200_000n * 10n ** 18n);
    assert.equal(rows[1].amountIn, 80_000n * 10n ** 18n, "the second gets what the route has left");
    assert.equal(rows[0].amountIn + rows[1].amountIn, CEILING, "one route, one ceiling, however many launches");
    assert.equal(rows[1].capped, true);
    assert.match(rows[1].rankWhy, /2 of 2 on this route/);

    // NEAREST THE FALLBACK FIRST OF ALL, even when it is the newer queue: the
    // deadline is read per launch rather than assumed to be seven days.
    const soon = launch7({symbol: "SOON", splitter: SPLITTER7B, queue: big, clock: NOW - DAY, staleAfter: 2 * DAY});
    const ordered = orderConvertCandidates([{launch: a}, {launch: soon}]);
    assert.deepEqual(ordered.map((m) => m.launch.symbol), ["SOON", "SEVEN"]);
  });

  /** KILLED BY: `M91-planner-sends-to-the-splitter`, `M92-sender-allows-the-splitter`, `M93-keeper-not-accepted-ignored`. */
  it("plans the conversion through the forwarder, never the splitter, and only from an accepted key", async () => {
    const row = await planOne(convertChain(), launch7(), {});
    assert.equal(row.act, true, row.why);
    assert.equal(row.forwarder, FORWARDER);
    assert.equal(row.from, KEEPER_KEY);
    assert.ok(row.calldata.startsWith(SEL.forwarderConvert), "the send is convert(address,uint256,uint256)");
    assert.ok(row.calldata.includes(SPLITTER7.slice(2)), "with the splitter as its first argument");
    assert.ok(!row.calldata.startsWith(SEL.splitterConvert));

    // Without an accepted key the conversion is MEASURED and not planned.
    const noKey = await planOne(convertChain(), launch7(), {keeperAddress: null});
    assert.equal(noKey.ok, true);
    assert.equal(noKey.act, false);
    assert.equal(noKey.keeperUnset, true);
    assert.match(noKey.why, /accepts only keys the Safe set/);

    // A key the forwarder does not accept is a refusal with the remedy in it.
    const refusedKey = await planOne(convertChain({isKeeper: 0}), launch7(), {});
    assert.equal(refusedKey.ok, false);
    assert.equal(refusedKey.act, false);
    assert.match(refusedKey.why, /setKeeper\(0x7777000000000000000000000000000000000eee, true\)/);

    // AND THE SENDER REFUSES A ROW AIMED AT THE SPLITTER, whatever the planner
    // did: the forwarder is where the Safe can stop every conversion at once.
    const problems = [];
    let sends = 0;
    const doctored = {
      action: "convert", ok: true, act: true, symbol: "SEVEN", splitter: SPLITTER7,
      forwarder: SPLITTER7, from: KEEPER_KEY, minOut: 1n,
      calldata: SEL.splitterConvert + "".padStart(128, "0"),
    };
    await broadcast({
      actions: [doctored], rpc: {call: async () => ({ok: true, ret: ret(w(1), w(1))})},
      url: "http://x", rpcEnvName: "R", flags: {real: [], shown: []}, quiet: true, problems,
      send: () => { sends++; return {transactionHash: "0xNEVER", gasUsed: "1", logs: []}; },
    });
    assert.equal(sends, 0, "a conversion aimed at a splitter must never be sent");
    assert.equal(problems.length, 1);
    assert.match(problems[0], /through the Safe's forwarder and never to a splitter directly/);
  });

  /** KILLED BY: `M95-zero-zero-is-a-success`, `M96-sender-sends-zero-zero`. */
  it("treats a convert that simulates to (0,0) as a failure, in the plan and in the sender", async () => {
    const failed = await planOne(convertChain({sim: [0n, 0n]}), launch7(), {});
    assert.equal(failed.ok, false, "a conversion that would move nothing is a problem, not a hold");
    assert.equal(failed.act, false);
    assert.match(failed.why, /SIMULATES TO \(0,0\)/);
    assert.match(failed.why, /ConversionFailed/);

    // The sender sees the same thing one block later, and refuses it.
    const row = {action: "convert", minOut: 27_000_000n, quoteAsset: ARGUS, quoteDecimals: 18, quoteSymbol: "ARGUS", quotePrice: {ok: true, usdcPerQuoteX18: PX}};
    const zero = recheckVerdict(row, {ok: true, ret: ret(w(0), w(0))});
    assert.equal(zero.send, false);
    assert.ok(zero.problem, "a conversion that would fail is reported, not skipped quietly");
    // 🔴 REFUSED FOR ITS OWN REASON, NOT THE minOut FLOOR'S. A (0,0) return is
    // also, trivially, "below minOut" - so asserting only that SOMETHING refused
    // it let the whole (0,0) branch be deleted with every test still green. The
    // two are different events: below-minOut is a trade that came up short,
    // while (0,0) is the converter refusing outright, which still burns the gas
    // and still spends this window's budget to emit ConversionFailed.
    assert.match(zero.problem, /\(0,0\)/, "the (0,0) refusal must be the one that fired, not the minOut floor");
    assert.match(zero.why, /\(0,0\)/);
    // THE CONTROL: a real conversion goes.
    const live = recheckVerdict(row, {ok: true, ret: ret(w(QUEUE), w(28_000_000n))});
    assert.equal(live.send, true);
    // The two ordinary races are not problems.
    assert.equal(recheckVerdict(row, {ok: false, data: sig4("NothingToConvert()")}).send, false);
    assert.equal(recheckVerdict(row, {ok: false, data: sig4("NothingToConvert()")}).problem, undefined);
    assert.equal(recheckVerdict(row, {ok: false, data: sig4("ConvertCapExhausted()")}).problem, undefined);
    // Any other revert is.
    assert.ok(recheckVerdict(row, {ok: false, data: sig4("NotKeeper()")}).problem);
    // A receipt with no Converted event did nothing, whatever its status byte.
    assert.ok(receiptOutcome({action: "convert"}, {logs: []}).problem);
    assert.ok(receiptOutcome({action: "convert"}, {logs: [{topics: [TOPIC_.conversionFailed]}]}).problem);
    assert.equal(receiptOutcome({action: "convert"}, {logs: [{topics: [TOPIC_.converted]}]}).problem, undefined);
  });

  /** KILLED BY: `M97-stuck-never-flagged`, `M98-stuck-dust-flagged`. */
  it("flags a conversion queue that has not converted for a day, with its releaseStale deadline", () => {
    const stuck = watchConversion(launch7({clock: NOW - 25 * 3600}), {now: NOW, quotePrice: pxOk});
    assert.equal(stuck.watched, true);
    assert.equal(stuck.stuck, true);
    assert.match(stuck.why, /CONVERSION STUCK/);
    assert.match(stuck.why, /releaseStale\(\) opens/);
    assert.match(stuck.why, /no holder receives it/);
    assert.equal(stuck.deadline, NOW - 25 * 3600 + 7 * DAY);
    assert.equal(stuck.releasable, false);

    // Under the threshold: reported as an ordinary wait, with the same deadline.
    const fresh = watchConversion(launch7({clock: NOW - 23 * 3600}), {now: NOW, quotePrice: pxOk});
    assert.equal(fresh.stuck, false);
    assert.match(fresh.why, /releaseStale opens/);

    // 🔴 DUST IS NOT A BACKLOG. A full conversion leaves the converter's one or
    // two units behind; flagging that would cry wolf on every healthy launch.
    const dust = watchConversion(
      launch7({clock: NOW - 30 * DAY, queue: {treasury: 0n, creator: 0n, dividend: CONVERT_DUST_UNITS, total: CONVERT_DUST_UNITS}}),
      {now: NOW, quotePrice: pxOk}
    );
    assert.equal(dust.stuck, false);
    assert.equal(dust.dust, true);
    // One unit more is not dust.
    const real = watchConversion(
      launch7({clock: NOW - 30 * DAY, queue: {treasury: 0n, creator: 0n, dividend: CONVERT_DUST_UNITS + 1n, total: CONVERT_DUST_UNITS + 1n}}),
      {now: NOW, quotePrice: pxOk}
    );
    assert.equal(real.stuck, true);
    assert.equal(real.releasable, true, "thirty days is past the seven-day fallback");
    assert.match(real.why, /HAS BEEN CALLABLE SINCE/);

    // A launch that does not convert is not watched at all.
    assert.equal(watchConversion(launch7({converts: false}), {now: NOW}).watched, false);
  });

  /** KILLED BY: `M99-payout-asset-ignored-downstream`. */
  it("pays a converting launch's holders in USDC, without an ARGUS price", async () => {
    const tracker = (payout = USDC) => {
      const r = fakeRpc(
        chainOf([
          contractFake("portal7-tracker", "ArgusV4RewardTracker6", TRACKER7, {
            answers: {
              [SEL.totalShares]: {result: ret(w(10n ** 26n))},
              [SEL.heldPayout]: {result: ret(w(50_000_000n))},
              [SEL.payoutDecimals]: {result: ret(w(6))},
              [SEL.payoutAsset]: {result: ret(aWord(payout))},
              [SEL.distribute]: {result: ret(w(1))},
              [SEL.syncDeposit]: {result: ret(w(12_000_000n))},
            },
          }),
        ])
      );
      r.estimateGas = async () => ({ok: true, gas: 200_000n});
      return r;
    };
    const holders = async () => ({
      ok: true, scale: 6, comparableToGas: true,
      holders: [{address: CREATOR7, owedRaw: 5_000_000n}],
    });
    // NO ARGUS PRICE AT ALL, and it is not needed: the holders are owed USDC.
    const noPrice = {gasPriceWei: GAS_PRICE, minPayoutMultiple: 2n, gasBudgetMultiple: 100n, quotePrice: pxRefused};
    const r = await planDistribute(tracker(), launch7(), noPrice, holders);
    assert.equal(r.ok, true, r.why);
    assert.equal(r.act, true, r.why);
    assert.equal(r.priceRefused, undefined, "USDC against gas is one currency");
    assert.equal(r.quoteAsset, USDC, "the row is denominated in what a holder receives");
    assert.equal(r.payoutAsset, USDC);
    assert.equal(r.paidInUsdcByConversion, true);

    // The accounting crank too.
    const s = await planSync(tracker(), launch7(), noPrice);
    assert.equal(s.act, true, s.why);
    assert.equal(s.priceRefused, undefined);

    // 🔴 AND THE CHECK STILL RUNS: a tracker paying something else, on a launch
    // whose splitter froze USDC, is the two halves disagreeing about what a
    // holder receives - refused without a price, not paid without one.
    const wrong = await planDistribute(tracker(ARGUS), launch7(), noPrice, holders);
    assert.equal(wrong.act, false);
    assert.equal(wrong.priceRefused, true);
    assert.match(wrong.why, /disagree about what a holder receives/);

    // THE CONTROL: a keep-listed #7 launch pays its quote and is refused for
    // want of an ARGUS price, exactly as a #6 launch is.
    const keep = await planDistribute(tracker(ARGUS), launch7({converts: false}), noPrice, holders);
    assert.equal(keep.act, false);
    assert.equal(keep.priceRefused, true);
  });

  /** KILLED BY: `M100-claim-third-leg-dropped`. */
  it("reads the creator's USDC leg on #7, three words where #6 returns two, and still claims nothing", async () => {
    const splitter = (words) => {
      const r = fakeRpc(
        chainOf([
          recordedFake("portal7-splitter", "ArgusV4HookedSplitter7", SPLITTER7, {
            answers: {[SEL.claimFor]: {result: ret(...words)}},
          }),
        ])
      );
      r.estimateGas = async () => ({ok: true, gas: 120_000n});
      return r;
    };
    const route = {creator: CREATOR7, route: "eoa", creatorIsRewardTracker: false};
    // No ARGUS price, and none needed: the creator's share was converted.
    const noPrice = {gasPriceWei: GAS_PRICE, minPayoutMultiple: 2n, gasBudgetMultiple: 100n, creatorRoute: route, quotePrice: pxRefused};
    const r = await planCreatorClaim(splitter([w(0), w(0), w(15_610_000n)]), launch7(), noPrice);
    assert.equal(r.ok, true, r.why);
    // 🔴 READ, NOT CLAIMED. The third leg changes what the report SAYS, not
    // what the keeper does: arc-chain's rule is that a creator claims their
    // own share from the site, and a converting #7 launch is no exception.
    assert.equal(r.act, false, r.why);
    assert.equal(r.claimWords, 3);
    assert.equal(r.usdcOut6, 15_610_000n, "SPEC_PORTAL7 F1's creator share, in USDC");
    assert.equal(r.priceRefused, undefined);
    assert.match(r.why, /15\.610000 USDC/);

    // A #7 splitter that answers two words is a refusal, not a two-word read.
    const short = await planCreatorClaim(splitter([w(0), w(0)]), launch7(), noPrice);
    assert.equal(short.ok, false);
    assert.match(short.why, /expected 3/);

    // 🔴 AND THE SENDER STILL REFUSES IT, USDC LEG OR NOT. Reading the third
    // leg is what the REPORT needs; it is not permission to spend gas on
    // somebody else's claim. The refusal is unconditional, so the USDC-only row
    // - the one case that needs no ARGUS price and therefore used to be the
    // easiest to send - is refused like every other, and reported as a defect
    // rather than skipped quietly.
    const row = {action: "creator-claim", claimWords: 3, quoteAsset: ARGUS, quoteDecimals: 18, quoteSymbol: "ARGUS", cost: 1n};
    const v = recheckVerdict(row, {ok: true, ret: ret(w(0), w(0), w(15_610_000n))});
    assert.equal(v.send, false, "no leg and no amount makes a creator claim sendable");
    assert.ok(v.problem, "a creator claim reaching the sender is a defect, not an ordinary skip");
    const both = recheckVerdict(row, {ok: true, ret: ret(w(10n ** 18n), w(0), w(15_610_000n))});
    assert.equal(both.send, false);
    assert.ok(both.problem);
  });

  /** KILLED BY: `M101-placeholder-pad-verified`, `M102-awaiting-address-ignored`. */
  it("prints an undeployed pad instead of verifying it, and refuses a pads entry that is not an address", async () => {
    // The seed as it ships: `pads` holds addresses, and `awaiting` holds nothing.
    const seedFile = JSON.parse(
      fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "pads.json"), "utf8")
    );
    for (const p of seedFile.pads) assert.match(p, /^0x[0-9a-fA-F]{40}$/, `${p} is in \`pads\` and is not an address`);
    // 🔴 AND PORTAL #7 HAS MOVED. It is deployed, so it belongs in `pads`, where
    // every run verifies it against chain state - not under `awaiting`, which is
    // printed and verified against nothing.
    assert.ok(
      seedFile.pads.some((p) => p.toLowerCase() === "0xb021be536808f551b31789422fd28a6c9c6e97da"),
      "Portal #7 is deployed and seeded in `pads`"
    );
    assert.ok(
      !(seedFile.awaiting ?? []).some((a) => a.name === "ArgusV4Portal7"),
      "Portal #7 is deployed, so it must no longer sit under `awaiting`"
    );
    for (const a of seedFile.awaiting ?? []) {
      assert.ok(!/^0x[0-9a-fA-F]{40}$/.test(a.address), "an awaiting entry that has an address belongs in `pads`");
    }

    // A placeholder under `awaiting` costs no RPC call and is not a problem: an
    // undeployed contract must not pin an hourly keeper's exit code to 1.
    const d = await discover(fakeRpc([]), {
      chainId: 5042, pads: [], deployers: [],
      awaiting: [{name: "ArgusV4Portal7", address: "PLACEHOLDER-NOT-DEPLOYED", why: "built, not deployed"}],
    }, {});
    assert.equal(d.problems.length, 0, `an undeployed pad is not a problem: ${d.problems[0]}`);
    assert.equal(d.awaiting.length, 1);
    assert.equal(d.awaiting[0].verified, false);

    // 🔴 THE OTHER DIRECTION. A placeholder in `pads` is a PROBLEM, because the
    // alternative rule - skip what does not parse - makes a mistyped pad address
    // indistinguishable from a deliberate placeholder.
    const bad = await discover(fakeRpc([]), {chainId: 5042, pads: ["PLACEHOLDER-NOT-DEPLOYED"], deployers: []}, {});
    assert.equal(bad.problems.length, 1);
    assert.match(bad.problems[0], /is not a 20-byte address/);
    assert.match(bad.problems[0], /belongs under `awaiting`/);

    // And an `awaiting` entry that has been filled in is a live pad in the one
    // list nothing verifies.
    const filled = await discover(fakeRpc([]), {
      chainId: 5042, pads: [], deployers: [], awaiting: [{name: "ArgusV4Portal7", address: PAD7}],
    }, {});
    assert.equal(filled.problems.length, 1);
    assert.match(filled.problems[0], /now carries a REAL address/);
    assert.match(filled.problems[0], /Move it into `pads`/);
  });

  /** KILLED BY: `M103-budget-failure-kills-the-watch`, `M104-unreadable-budget-planned-anyway`. */
  it("keeps watching a queue whose BUDGET it cannot read, and refuses to size it", async () => {
    // 🔴 THE SHAPE THE SECURITY REVIEW IS ABOUT TO IMPOSE. `convertWindow()`
    // answers ONE word where three are expected - a getter changing shape under
    // the keeper, which is what moving the budget to `ArgusKeeperForwarder`
    // does to it. Read the old way, that single failure discarded the whole
    // conversion record and the stuck-launch warning went silent with it.
    const moved = await readPadLaunches(
      pad7Chain({splitter: {clock: NOW - 25 * 3600, windowRet: ret(w(0))}}), PAD7, "v4hooked"
    );
    const L = moved.launches[0];
    assert.equal(L.ok, true, L.why);
    assert.equal(L.converts, true);
    assert.equal(L.conversionUnreadable, undefined, "one budget read failing does not write the launch off whole");
    assert.ok(L.conversion, "the record the watch needs survives a budget read that failed");
    assert.match(L.conversion.budgetUnreadable, /convertWindow\(\)/);
    // Everything the watch needs is here, and so is the route that groups it -
    // read BEFORE the window, so a later failure cannot retract it.
    assert.equal(L.conversion.queue.total, QUEUE);
    assert.equal(L.conversion.staleAfter, 7 * DAY);
    assert.equal(L.conversion.route.pool, ARGUS_POOL);
    assert.equal(L.conversion.window, undefined, "the read that failed is the one that is missing");

    // THE ALARM STILL RINGS. This is the entire point of the split: the keeper
    // loses its crank and keeps the one warning that is not about latency.
    const watch = watchConversion(L, {now: NOW, quotePrice: pxOk});
    assert.equal(watch.watched, true);
    assert.equal(watch.stuck, true);
    assert.match(watch.why, /CONVERSION STUCK/);
    assert.match(watch.why, /releaseStale/);

    // And nothing is SIZED against a budget that was never read.
    const row = await planOne(convertChain(), L, {});
    assert.equal(row.ok, false);
    assert.equal(row.act, false);
    assert.match(row.why, /BUDGET could not be read/);
    assert.match(row.why, /still watched/);
  });

  it("prints a convert row whole: the queue, the shared budget, every term of minOut and the forwarder", async () => {
    const {printReport} = await import("./keeper.mjs");
    const row = await planOne(convertChain(), launch7(), {});
    assert.equal(row.act, true, row.why);
    // 🔴 THE REPORT IS THE PRODUCT, AND IT HAD NEVER BEEN RUN OVER A CONVERT
    // ROW. Every convert test above calls the planner directly; the branch that
    // prints one reaches into `a.budget`, `a.minOutDerivation` and `a.depth`,
    // and formats bigints that are `undefined` on any row that held. A throw
    // here would take down the whole run's output at the last step.
    const lines = [];
    const log = console.log;
    console.log = (s = "") => lines.push(String(s));
    try {
      printReport({
        chainId: 5042, head: "1", headTime: "t", pinned: false,
        endpoint: "x", gasPriceGwei: "40.00", blockGasLimit: "30000000", armed: false,
        seed: {deployers: [], pads: []}, awaiting: [], pads: [], discoveredPads: {},
        launches: [], actions: [row], problems: [], wouldSend: 1,
        rpcCalls: 0, rpcRateLimited: 0, rpcTransportFailures: 0,
      });
    } finally {
      console.log = log;
    }
    const text = lines.join("\n");
    assert.match(text, /CRANK\s+convert/);
    assert.match(text, /queue\s+[\d.]+ ARGUS queued/);
    assert.match(text, /budget route ceiling [\d.]+ ARGUS/);
    assert.match(text, /its own cap 5000 ppm/);
    assert.match(text, /minOut .*less the 100 bps surcharge buffer/);
    assert.match(text, /less the 1% pool fee/);
    assert.match(text, /less 100 bps/);
    assert.match(text, new RegExp(`through forwarder ${FORWARDER}`));
    assert.match(text, new RegExp(`as ${KEEPER_KEY}`));
  });

  it("refuses a --keeper-address that is not an address, and a slippage that removes the floor", async () => {
    const {parseArgs} = await import("./keeper.mjs");
    // A public address, lowercased once so every later comparison holds.
    const mixed = "0x" + KEEPER_KEY.slice(2).toUpperCase();
    assert.equal(parseArgs(["--keeper-address", mixed]).keeperAddress, KEEPER_KEY);
    assert.equal(parseArgs([]).keeperAddress, null, "no flag, no key: the run is a measurement");
    assert.ok(parseArgs(["--keeper-address", "0xnope"]).bad, "a typo must not reach isKeeper() and read as a Safe that never accepted it");
    assert.ok(parseArgs(["--keeper-address"]).bad);
    assert.equal(parseArgs(["--convert-slippage", "250"]).convertSlippageBps, 250);
    // At 10,000 bps minOut is zero, which is precisely what a stolen key passes.
    assert.ok(parseArgs(["--convert-slippage", "10000"]).bad);
    assert.ok(parseArgs(["--convert-slippage", "1.5"]).bad);
    assert.equal(parseArgs(["--convert-stuck-after", "7200"]).convertStuckAfterSeconds, 7200);
  });

  it("pins Portal #7's surfaces, and the #6 counterparts that lack them", () => {
    const sels7 = (name) => surfaceOf7(name).sels;
    // THE DISCRIMINATOR, FROM BOTH SIDES. One side is recorded from #7's
    // compiled ABI; the other is asserted against the artifact in this tree.
    assert.ok(sels7("ArgusV4Portal7").has(SEL.registry), "#7 declares registry()");
    assert.ok(!surfaceOf("ArgusV4Portal6").sels.has(SEL.registry), "#6 does NOT, which is what tells them apart");
    assert.ok(surfaceOf("ArgusV4Portal6").sels.has(SEL.launchStructWords), "both declare the width, so it cannot discriminate");
    assert.ok(sels7("ArgusV4Portal7").has(SEL.launchStructWords));

    // Every #7-only splitter getter this keeper sends, and the #6 splitter that
    // declares none of them - the premise the "#6 is never read as #7" test rests on.
    const six = surfaceOf("ArgusV4HookedSplitter6").sels;
    for (const sel of [
      SEL.converts, SEL.route, SEL.convertWindow, SEL.convertCapPpm, SEL.convertClock, SEL.staleAfter,
      SEL.toConvertTreasury, SEL.toConvertCreator, SEL.toConvertDividend, SEL.accountedUsdc6,
      SEL.converter, SEL.claimableUsdc6, SEL.splitterConvert, SEL.keeper, SEL.registry,
    ]) {
      assert.ok(sels7("ArgusV4HookedSplitter7").has(sel), `Splitter7 must declare ${sel}`);
      assert.ok(!six.has(sel), `Splitter6 must NOT declare ${sel}`);
    }
    // 🔴 AND THE ONE THAT IS NOT #7's AT ALL. `trackerPayoutAsset()` is #6 code
    // that #7 carries unchanged, so it is NOT a discriminator - it is read on a
    // #7 launch because it answers what the tracker is funded in, and a test
    // that listed it above would have been asserting something false about #6.
    assert.ok(six.has(SEL.trackerPayoutAsset) && sels7("ArgusV4HookedSplitter7").has(SEL.trackerPayoutAsset));
    // Both carry the claim; only #7's returns a third word.
    assert.ok(sels7("ArgusV4HookedSplitter7").has(SEL.claimFor) && six.has(SEL.claimFor));
    // The forwarder, the registry and the converter, for the calls the keeper makes.
    assert.ok(sels7("ArgusKeeperForwarder").has(SEL.forwarderConvert));
    assert.ok(sels7("ArgusKeeperForwarder").has(SEL.isKeeper));
    assert.ok(!sels7("ArgusKeeperForwarder").has(SEL.splitterConvert), "the forwarder's convert takes the splitter");
    assert.ok(sels7("ArgusQuoteRouteRegistry").has(SEL.keeper) && sels7("ArgusQuoteRouteRegistry").has(SEL.usdc));
    assert.ok(sels7("ArgusUsdcConverter").has(SEL.quoteDepth));

    // 🔴 THE PREMISE THE DEPTH READ RESTS ON, PINNED. `route()` returns a STATIC
    // tuple, so its return encoding IS the argument encoding `quoteDepth((...))`
    // expects - which is why `readConversion` hands the eight words straight
    // back instead of re-encoding a struct by hand. Add one dynamic field to
    // `QuoteRoute` and that stops being true silently: the words would start
    // with an offset, and the depth - the ppm cap's denominator - would be read
    // off garbage with nothing anywhere going red.
    const fields = ["uint8", "address", "address", "address", "uint24", "int24", "uint16", "uint256"];
    assert.equal(SEL.quoteDepth, sig4(`quoteDepth((${fields.join(",")}))`), "the selector this keeper sends IS this tuple");
    assert.equal(fields.length, 8, "eight fields, and `route()` is checked for exactly eight words");
    for (const t of fields) {
      assert.ok(/^(address|bool|bytes32|u?int(8|16|24|32|64|128|256))$/.test(t), `${t} must be a STATIC ABI type`);
    }
  });
});

describe("the rehearsal", () => {
  const LOCKER = "0x52aecd78ce71a40f8ddee8db02b63ae9f6ef62f3";
  const SPLITTER = "0x96192b3f93333d82cecf174b4ea2766fd7f670e3";

  const twoCranks = () => [
    {action: "collect", ok: true, act: true, locker: LOCKER, quoteIsToken0: true, cost: 0n, calldata: SEL.collect},
    {action: "splitter-distribute", ok: true, act: true, splitter: SPLITTER, symbol: "HOOKED", calldata: SEL.splitterDistribute},
  ];
  const answering = {
    async call(to) {
      return to.toLowerCase() === SPLITTER
        ? {ok: true, ret: ret(w(500n * 10n ** 6n), w(0))}
        : {ok: true, ret: ret(w(500n * 10n ** 6n), w(0))};
    },
  };

  /** KILLED BY: `M43-a-rehearsal-broadcasts`. */
  it("runs the whole send path and calls the sender exactly never", async () => {
    const actions = twoCranks();
    const problems = [];
    let sends = 0;
    await broadcast({
      actions, rpc: answering, url: "http://x", rpcEnvName: "R", flags: {real: [], shown: ["<signer>"]},
      quiet: true, problems, rehearse: true,
      send: () => { sends++; return {transactionHash: "0xNEVER", gasUsed: "1", logs: []}; },
    });
    assert.equal(sends, 0, "a rehearsal that reached the sender is not a rehearsal");
    assert.equal(problems.length, 0);
    // It still has to prove the steps a dry run skips: the ADDRESS each crank
    // resolves to, and that the pre-send re-simulation said go.
    assert.deepEqual(actions.map((a) => a.rehearsed[0].to), [LOCKER, SPLITTER]);
    assert.deepEqual(actions.map((a) => a.rehearsed[0].calldata), [SEL.collect, SEL.splitterDistribute]);
    assert.ok(actions[0].rehearsed[0].why.length > 0);
    assert.deepEqual(actions[0].receipts, [], "nothing was sent, so there is no receipt to claim");

    // THE CONTROL, identical but for the flag: the same loop over the same
    // actions DOES reach the sender, so the assertion above is about `rehearse`
    // and not about a broadcast loop that never sends anything.
    const armedActions = twoCranks();
    let armedSends = 0;
    await broadcast({
      actions: armedActions, rpc: answering, url: "http://x", rpcEnvName: "R", flags: {real: [], shown: []},
      quiet: true, problems: [],
      send: () => { armedSends++; return {transactionHash: "0xsent", gasUsed: "1", logs: [{topics: [TOPIC_.distributed]}]}; },
    });
    assert.equal(armedSends, 2, "the same loop must send when it is not rehearsing");
    assert.equal(armedActions[0].rehearsed, undefined);
  });

  /** KILLED BY: `M44-rehearse-and-send-can-be-combined`. */
  it("refuses --send and --rehearse together rather than picking one", async () => {
    const {parseArgs} = await import("./keeper.mjs");
    assert.equal(parseArgs(["--rehearse"]).rehearse, true);
    assert.equal(parseArgs(["--rehearse"]).send, false);
    // The control: each alone is fine, so the refusal is about the pair.
    assert.equal(parseArgs(["--send", "--key", "K"]).send, true);
    assert.equal(parseArgs(["--send", "--key", "K"]).conflict, undefined);

    const both = parseArgs(["--send", "--key", "K", "--rehearse"]);
    assert.ok(both.conflict, "a rehearsal that could broadcast must be refused, not resolved");
    assert.match(both.conflict, /opposites/);
  });
});

describe("the RPC fake roster", () => {
  it("binds every RPC test double, and names the ones it cannot bind", () => {
    const BOUND = [
      "bondpad",
      "bondpad-hook",
      "bondpad-splitter",
      "bondpad-token",
      "bounds-hooked-as-hooked",
      "bounds-hooked-as-v3",
      "bounds-v3-as-hooked",
      "bounds-v3-as-v3",
      "ceiling-1000",
      "ceiling-1000-hook",
      "ceiling-1000-splitter",
      "ceiling-1000-token",
      "ceiling-200",
      "ceiling-200-hook",
      "ceiling-200-splitter",
      "ceiling-200-token",
      "collect-locker",
      "distribute-tracker",
      "hookbond-gate",
      "hookbond-live",
      "hookbond-not-reached",
      "hookbond-reached",
      "hookbond-unbound",
      "joanpad-splitter",
      "joanpad-token",
      "launch-v3-pad",
      "launch-v3-tenwords",
      "launch-v4-pad",
      "launch-v4bond-agreed",
      "launch-v4bond-as-nine",
      "launch-v4bond-as-ten",
      "launch-v4bond-live",
      "launch-v4bond-live-as-nine",
      "launch-v4bond-pad",
      "launch-v4hooked-misread",
      "launch-v4hooked-pad",
      "launch-v4hooked-short",
      "mixedpad",
      "ninepad",
      "owed-v3-tracker",
      "owed-v4-tracker",
      "owed-v4-tracker-inkind",
      "padkind-v3",
      "padkind-v4",
      "padkind-v4bond",
      // A #5 splitter that declares claim(address) and must never be asked it.
      "portal5-claim-splitter",
      // The malformed-registry-page fallback's own parts. Same contracts as
      // the Portal #6 set below, separate ids so the roster stays one-to-one.
      "portal6-badpage-hook",
      "portal6-badpage-quote",
      "portal6-badpage-splitter",
      "portal6-badpage-token",
      // Portal #6's parts. Its token, splitter and hook are bound to the in-tree
      // contracts whose selectors #6's own compiled ABIs (763b8fd) keep for
      // every call the keeper makes; its locker IS `ArgusV4HookedLocker`, and
      // its quote is any ERC-20 that answers `decimals()`.
      "portal6-claim-splitter",
      "portal6-hook",
      "portal6-locker",
      "portal6-owed-tracker",
      "portal6-quote",
      "portal6-route-splitter",
      "portal6-route-tracker",
      "portal6-splitter",
      "portal6-splitter-stage",
      "portal6-token",
      // Portal #7's parts that ARE in this tree, bound to the contracts #7
      // reuses unchanged: `ArgusV4RewardTracker6` is byte-identical and is what
      // Token7 clones, `ArgusV4TaxHook` is the same blob, Token7 is Token6 plus
      // a tenth `initialize` argument and shares every getter the keeper calls,
      // and the #6 pad, splitter and token are the CONTROL that a #6 launch is
      // never read as a #7 one.
      "portal7-hook",
      // The address a #7 Portal's registry() points at, when it is not a route
      // registry: bound to a contract that declares neither of the two getters.
      "portal7-not-a-registry",
      "portal7-quote",
      "portal7-six-hook",
      "portal7-six-pad",
      "portal7-six-quote",
      "portal7-six-splitter",
      "portal7-six-token",
      "portal7-token",
      "portal7-tracker",
      // Pricing a non-gas quote: BABYARGUS's locker and splitter, Portal #6
      // itself (its artifact is in this tree now), USDC's balanceOf, and the
      // v3 factory, each bound to the in-tree ABI that declares what it answers.
      "price-baby-locker",
      "price-baby-splitter",
      "price-baby-tracker",
      "price-claim-splitter",
      "price-pad6",
      "price-usdc",
      "price-v3-factory",
      "quoteside-v3-locker",
      "quoteside-v3-pool",
      "quoteside-v4-locker",
      "route-hooked-splitter",
      "route-hooked-tracker",
      "route-locker",
      "route-tracker",
      "splitter-stage",
      "splitter-tracker",
      "sync-tracker",
      "token-tracker-unreadable",
      "token-tracker-zero",
      "walk-v3-pad",
      "widepad",
    ];
    /** Six kinds, and each one is a case where binding would assert the
     *  OPPOSITE of the premise: a transport test that never reads the address,
     *  a stand-in for a contract that is deliberately not a pad, a stand-in for
     *  a v4 Portal of a line that does not exist yet, a stand-in for a Portal
     *  that is LIVE but no longer has a source in this tree, a pad whose two
     *  width sources disagree - which no contract can do - and the arbitrary
     *  non-tracker creators the stranding controls turn on. */
    const UNBOUND = [
      // Not a fake of a contract at all: an address with no code, which is what
      // a Portal struct read at the wrong offsets puts in the `hook` field. A
      // bound double could not stand in for it - `ArgusV4TaxHook` declares
      // `bonded()`, so a fake bound to it may not refuse the call.
      "hookbond-no-code",
      // 🔴 THE REAL NINE-WORD PORTAL, UNBOUND BY LOSS RATHER THAN BY DESIGN, and
      // the reason it had to move here is the merge itself. `0x7A17Ab01…` is
      // LIVE with `JOAN` on it and it REVERTS `LAUNCH_STRUCT_WORDS()`; the
      // keeper now ASKS that selector, and `src/ArgusV4HookedPortal.sol` is the
      // TEN-word Portal, whose artifact declares it. So a double bound to that
      // name may not refuse the call - it would be a false witness in exactly
      // the direction this suite's fidelity rule exists to catch. Re-adding the
      // nine-word source as a frozen `legacy/` copy would let it be bound again.
      "joanpad",
      "padkind-not-a-pad",
      // A pad answering BOTH v4 sub-discriminators. No compiled contract
      // declares both, which is the premise `padKind`'s refusal rests on, so
      // binding it would assert the opposite of what it demonstrates.
      "padkind-v4-ambiguous",
      // The same loss as `joanpad`, in the width-resolution test: a hooked
      // Portal that reverts the declaration and is read from the probe instead.
      "padkind-v4hooked-nineword",
      // Its sibling arm. Bound would be possible here - the ten-word artifact
      // does declare the selector - but the four arms share one helper, and a
      // helper that binds one arm and not the others is a helper that hides
      // which arm is which. Unbound together, stated together.
      "padkind-v4hooked-tenword",
      // A hooked Portal declaring a width nobody has written a row for.
      "padkind-v4hooked-unknownwidth",
      // 🔴 AND THE ONE NO CONTRACT CAN BE: a pad whose declaration and whose
      // `launches(address(0))` return DISAGREE. One getter cannot have two ABI
      // widths, so there is nothing to bind this to - which is precisely why
      // the keeper refuses that pad instead of choosing between the two.
      "padkind-v4hooked-widthsplit",
      // 🔴 PORTAL #6 ITSELF, UNBOUND BECAUSE ITS SOURCE IS NOT IN THIS TREE.
      // `ArgusV4Portal6.sol` lives on `feat/portal6-quote-allowlist`; binding
      // these to the in-tree `ArgusV4HookedPortal` would assert its ten-word
      // ABI about an eleven-word pad. When #6 lands here, both become bound.
      "portal6-badpage",
      "portal6-launches",
      "portal6-pad",
      // 🔴 PORTAL #7's OWN CONTRACTS, RECORDED RATHER THAN UNBOUND. Their source
      // is on `feat/portal7` and not in this tree, so there is no artifact to
      // bind to - but they are NOT hand-written doubles either: each is checked
      // against the surface recorded from that branch's compiled ABI, in both
      // directions, and `surfaceOf7` prefers the artifact and asserts the record
      // matches it the moment #7 lands here. See PORTAL7_SURFACE.
      "portal7-converter",
      "portal7-forwarder",
      "portal7-pad",
      "portal7-registry",
      "portal7-splitter",
      // Uniswap's own contracts, whose in-tree interfaces are minimal: the v3
      // pool without observations() and the v4 StateView without getLiquidity().
      "price-stateview",
      "price-v3-pool",
      "route-eoa",
      // The frozen hooked splitter under JOAN and the bond pad: live, measured
      // to lack claim(address), and with no source in this tree to bind to.
      "route-frozen-splitter",
      "route-half",
      "route-plain",
      "rpc-rate-limited",
      "rpc-reverting",
    ];

    const bound = [...ROUTERS].filter(([, b]) => !b.startsWith("(")).map(([id]) => id).sort();
    const unbound = [...ROUTERS].filter(([, b]) => b.startsWith("(")).map(([id]) => id).sort();

    assert.deepEqual(bound, BOUND, "a bound RPC fake was added or removed without updating this roster");
    assert.deepEqual(unbound, UNBOUND, "an UNBOUND RPC fake was added or removed; every one of these needs a stated reason");

    // The load-bearing statement, and the one the finding could not make: every
    // double in this suite is accounted for, and each unbound one is unbound on
    // purpose rather than by omission.
    assert.equal(ROUTERS.size, BOUND.length + UNBOUND.length);
  });
});

// ------------------------------------------- the endpoint a send goes out on --

/**
 * 🔴 THE FAILOVER FIX ALMOST BROKE BROADCASTING, AND THIS IS THE GUARD.
 *
 * `lib/rpc.mjs` learned to take a LIST in `ARC_RPC_URL` so a discovery pass
 * stops depending on one host. Nothing taught the SEND path the same thing:
 * `keeper.mjs` read `process.env.ARC_RPC_URL` and handed that string, whole, to
 * `cast send --rpc-url`. `cast` takes exactly one endpoint and does not refuse a
 * list - it folds the separators into the request PATH - so the endpoint list
 * that was merged to stop the keeper READING through one host would have stopped
 * it WRITING through any, with an error naming neither the list nor the cause.
 *
 * Measured on 2026-09-15, cast 1.5.1:
 *
 *     cast block-number --rpc-url "https://warp…/rpc,https://rpc.arc-scan.org"
 *     Error: HTTP error 404 with body: {"error":"Not found"}
 *     cast block-number --rpc-url "https://warp…/rpc"
 *     20925465
 */
describe("the endpoint a send actually goes out on", () => {
  const ONE = "https://warp-arc-production.up.railway.app/rpc";
  const LIST = `${ONE}, https://arcorigin.xyz/api/onchain/rpc, https://rpc.arc-scan.org`;
  const FLAGS = {real: ["--account", "k"], shown: ["--account", "k"]};
  const CRANK = {to: "0xabc", calldata: "0xe5225381", flags: FLAGS, rpcUrlEnvName: "ARC_RPC_URL"};

  /** KILLED BY: reverting `castSendArgs` to `["--rpc-url", rpcUrl]` with no check. */
  it("refuses an endpoint LIST rather than handing cast a url that 404s", () => {
    assert.throws(
      () => castSendArgs({...CRANK, rpcUrl: LIST}),
      (e) => {
        // The message has to name the fix, not just the fault: an operator
        // reading it in a crank's `problems` line cannot see this file.
        assert.match(e.message, /exactly one --rpc-url/);
        assert.match(e.message, /rpc\.url/);
        assert.match(e.message, /\$ARC_RPC_URL/);
        // 🔴 AND IT MUST NOT ECHO THE ENDPOINTS RAW. A keyed endpoint carries
        // its credential in its path, and this message can reach a log.
        assert.ok(!e.message.includes("/api/onchain/rpc"), "the message printed an endpoint path unredacted");
        return true;
      }
    );
    // Whitespace-separated is the same list; `parseEndpoints` accepts both, so
    // the guard has to cover both or half of the shapes still reach `cast`.
    assert.throws(() => castSendArgs({...CRANK, rpcUrl: `${ONE} https://rpc.arc-scan.org`}), /exactly one --rpc-url/);
  });

  /** KILLED BY: the same mutation, via the control below going the other way. */
  it("sends through the ACTIVE endpoint of a multi-endpoint transport", () => {
    // This is what `keeper.mjs` now passes: not the variable, the endpoint the
    // run's reads and simulations were actually made against.
    const rpc = new Rpc(LIST);
    const {args, shown} = castSendArgs({...CRANK, rpcUrl: rpc.url, rpcUrlShown: rpc.safeUrl});

    const at = args.indexOf("--rpc-url");
    assert.equal(args[at + 1], ONE, "the send did not go to the endpoint the reads went to");
    assert.equal(args.filter((a) => a === "--rpc-url").length, 1);
    // The property that actually matters, stated as itself: whatever the
    // variable held, what reaches `cast` is ONE url with no separator in it.
    assert.ok(!/[\s,]/.test(args[at + 1]), `cast was handed a list: ${args[at + 1]}`);

    // Shown, not sent. With a list the variable NAME would print a command that
    // cannot run, so the redacted active URL is printed instead - and redacted
    // really means redacted.
    assert.equal(shown[shown.indexOf("--rpc-url") + 1], "https://warp-arc-production.up.railway.app/…");
  });

  /** KILLED BY: dropping the `rpcUrlShown ?? …` fallback in `castSendArgs`. */
  it("still prints the variable NAME when that variable holds one endpoint", () => {
    // The single-endpoint case is the one the redaction was written for, and it
    // does not change: `"$ARC_RPC_URL"` is both safe and pasteable there, while
    // printing the resolved URL would leak a keyed endpoint's credential.
    const {args, shown} = castSendArgs({...CRANK, rpcUrl: ONE});
    assert.equal(args[args.indexOf("--rpc-url") + 1], ONE);
    assert.equal(shown[shown.indexOf("--rpc-url") + 1], '"$ARC_RPC_URL"');
    assert.ok(!shown.includes(ONE), "the redacted copy carried the endpoint's value");
  });
});
