/// Tests for the three ways a multi-Portal read goes silently wrong.
///
/// WHY THIS FILE EXISTS. A Portal has no owner and no upgrade path, so a fix
/// ships as a SECOND Portal deployed beside the first, and the first keeps
/// running with its launches still trading. Every consumer here used to read one
/// address. Repointed at the new Portal, ARGUS would have dropped off the board,
/// off /stats, and its own page would have started answering "not an Argus
/// launch" - with no error anywhere, because each of those is a SUCCESSFUL read
/// of a Portal that has genuinely never heard of it. That is the same shape as
/// the failure this pad has already had in production, where the Railway keeper
/// pointed at the retired pad and silently did nothing.
///
/// NOTHING HERE OPENS A SOCKET, and the fakes are not a convenience. Only one
/// Portal has ever been deployed, so the interesting half of this code - a token
/// on a Portal that is not the newest, and a Portal that will not answer - is
/// unreachable from a live read until the day it ships, which is the day it has
/// to already work. `resolveLaunch` and `readBoardWith` both take the client and
/// the Portal list as arguments for exactly that reason.
///
/// The fakes reproduce the shapes viem's `multicall({allowFailure: true})`
/// actually returns, MEASURED against Arc on 2026-09-03 rather than assumed,
/// because the whole design rests on the two being separable: a Portal that has
/// never seen a token answers `success` carrying a zero creator, while an
/// address holding no code answers `failure`, as does a contract that is not a
/// Portal. Were a codeless address to answer success-with-zero instead, a
/// mistyped Portal would read as a Portal that has simply launched nothing, and
/// the silent failure would be right back.
import assert from "node:assert/strict";
import {describe, it} from "node:test";
import type {Address} from "viem";

import {ARGUS_PORTALS} from "./arc.js";
import {readBoardWith, type BoardReader} from "./board.js";
import {LAUNCH_READS_PER_PORTAL, resolveLaunch, type LaunchRecord, type LaunchReader} from "./portals.js";

const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const TOKEN = "0xece5ca8bf9220718e5727754026757512212cb3c" as Address;
const POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02" as Address;
const CREATOR = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4" as Address;
const LOCKER = "0x10c4e510c4e510c4e510c4e510c4e510c4e510c4" as Address;

/// The two Portals every case below is expressed against: NEWEST is the audited
/// redeploy, OLDEST is the one live today that launched ARGUS.
const NEWEST = "0x2222222222222222222222222222222222222222" as Address;
const OLDEST = "0x0F1C7Cb26D6cD36BD4189E41947658b39437587A" as Address;
const BOTH: readonly Address[] = [NEWEST, OLDEST];

/// A launch record as the Portal returns it: ten words, positional. creator 0,
/// bonded 4, pool 5, tracker 7, locker 8.
const record = (creator: Address): LaunchRecord => [creator, -100, 100, false, false, POOL, ZERO, ZERO, LOCKER, 1n];

/// An all-zero struct, which is what a Portal returns for a token it never
/// launched. It is a SUCCESSFUL read, and confusing it with a failure - in
/// either direction - is the entire subject of this file.
const UNKNOWN = record(ZERO);

type Answer = {status: "success"; result: LaunchRecord} | {status: "failure"; error: unknown};

const claims = (creator: Address): Answer => ({status: "success", result: record(creator)});
const doesNotKnow: Answer = {status: "success", result: UNKNOWN};
const failed: Answer = {status: "failure", error: new Error("no code at address")};

/// One answer per Portal, in list order, so a case reads as "the newest says X
/// and the older one says Y".
///
/// How many Portals were asked is RECORDED and checked by the caller afterwards
/// rather than asserted in here. `resolveLaunch` catches everything the client
/// throws - it has to, since a failed read is one of its answers - so an
/// assertion raised inside this fake would be swallowed and reported as a clean
/// `unreadable`, turning the check into decoration.
/// 🔴 THE SAME STRIDE THE LOOKUP USES, IMPORTED RATHER THAN RESTATED. A
/// double that hardcodes its own copy of this number agrees with the
/// implementation only until somebody changes one of them, and a stride
/// disagreement does not throw: viem decodes multicall results positionally,
/// so the test would go on passing over answers belonging to a different
/// Portal. This file used to keep its own copy, under this same warning.
function launchReader(answers: Answer[]): LaunchReader & {asked: () => number} {
  let asked = -1;
  return {
    // The number of PORTALS asked, not the number of contracts. The lookup
    // makes LAUNCH_READS_PER_PORTAL reads of each Portal, so `contracts.length`
    // is that many times this.
    asked: () => asked,
    async multicall({contracts}) {
      asked = contracts.length / LAUNCH_READS_PER_PORTAL;
      // 🔴 EACH ANSWER IS RETURNED ONCE PER SHAPE, because that is what
      // the chain does. Every one of the three older decodes succeeds against
      // a ten-word record - the legacy and bonded ABIs are both ten outputs,
      // and the nine-output hooked one simply reads fewer words and ignores the
      // tenth. The lookup is written to prefer them in a specific order, and a
      // double that failed the later entries would never exercise that
      // preference - it would pass over exactly the ambiguity the ordering
      // exists to resolve.
      //
      // THE DISCRIMINATOR IS THE EXCEPTION, AND IT FAILS HERE. These fixture
      // Portals are the older lines, which revert on `LAUNCH_STRUCT_WORDS()`.
      // A double that answered it would send every Portal down the
      // declared-width branch and leave the ordering above untested.
      // `lib/portal6.test.ts` owns the Portals that do answer it, with records
      // encoded and decoded by viem rather than handed back as arrays.
      return contracts.map((c, i) =>
        // 🔴 THE TWO PROBES BOTH FAIL HERE, AND FOR THE SAME REASON THE
        // DISCRIMINATOR DOES: these fixture Portals are the OLDER lines, which
        // have neither `LAUNCH_STRUCT_WORDS()` nor Portal #7's `registry()`.
        // A double that answered `registry()` would hand a launch RECORD back
        // as the answer to it and mark every one of these Portals as #7 - which
        // is exactly the misreading `lib/portal7.test.ts` exists to rule out.
        c.functionName === "LAUNCH_STRUCT_WORDS" || c.functionName === "registry"
          ? {status: "failure" as const, error: new Error("function does not exist")}
          : answers[Math.floor(i / LAUNCH_READS_PER_PORTAL)]
      );
    },
  };
}

/// Every Portal must be asked, in the ONE multicall. A loop that stops at the
/// first claim can never see a Portal that failed, and costs an eth_call per
/// Portal on the miss - which is every address a stranger types into the URL.
function askedAll(reader: {asked: () => number}, portals: readonly Address[]) {
  assert.equal(reader.asked(), portals.length, "every Portal must be asked, in one multicall");
}

describe("resolveLaunch", () => {
  it("finds a token on a Portal that is NOT the newest", async () => {
    // The case the whole change exists for. ARGUS lives on the first Portal,
    // which stops being the newest the moment the audited one is deployed.
    // Single-Portal code answers "none" here, and the token page then tells the
    // holders of a live, trading coin that it was never launched.
    const reader = launchReader([doesNotKnow, claims(CREATOR)]);
    const found = await resolveLaunch(reader, TOKEN, BOTH);
    askedAll(reader, BOTH);
    assert.equal(found.kind, "found");
    assert.equal(found.kind === "found" && found.portal, OLDEST);
    assert.equal(
      found.kind === "found" && found.launch[8],
      LOCKER,
      "the locker must come from the Portal that actually launched the token, or the " +
        "fee card resolves a creator's money through the wrong vault",
    );
  });

  it("finds a token on the newest Portal too", async () => {
    const found = await resolveLaunch(launchReader([claims(CREATOR), doesNotKnow]), TOKEN, BOTH);
    assert.equal(found.kind === "found" && found.portal, NEWEST);
  });

  it("says not-a-launch ONLY when every Portal answered and none claimed it", async () => {
    const reader = launchReader([doesNotKnow, doesNotKnow]);
    const found = await resolveLaunch(reader, TOKEN, BOTH);
    askedAll(reader, BOTH);
    assert.equal(found.kind, "none");
  });

  it("says unreadable, NOT not-a-launch, when a Portal could not be asked", async () => {
    // The single most likely bug in this change. `not-a-launch` has to mean "no
    // Portal knows it", never "the ones that answered did not". If this returns
    // `none`, one RPC hiccup is enough to tell a creator their coin does not
    // exist - and the page will say it with complete confidence.
    for (const answers of [
      [failed, doesNotKnow],
      [doesNotKnow, failed],
      [failed, failed],
    ]) {
      const reader = launchReader(answers);
      const found = await resolveLaunch(reader, TOKEN, BOTH);
      askedAll(reader, BOTH);
      assert.equal(
        found.kind,
        "unreadable",
        "a Portal that did not answer must never be reported as a Portal that said no",
      );
    }
  });

  it("prefers a claim over a failure, because one Portal owns the token outright", async () => {
    // A token belongs to exactly one Portal, so its owner's answer is complete
    // whatever any other Portal did. Degrading to `unreadable` here would blank
    // a page that can be rendered correctly.
    const found = await resolveLaunch(launchReader([failed, claims(CREATOR)]), TOKEN, BOTH);
    assert.equal(found.kind, "found");
    assert.equal(found.kind === "found" && found.portal, OLDEST);
  });

  it("takes the NEWEST claimant when two Portals claim one token", async () => {
    // Impossible on chain - each Portal mints through its own factory - so this
    // is only reachable when a listed address is not the contract we think it
    // is. It is not averaged and not silently preferred; resolveLaunch logs the
    // contradiction and renders rather than blanking a live page.
    const found = await resolveLaunch(launchReader([claims(CREATOR), claims(TOKEN)]), TOKEN, BOTH);
    assert.equal(found.kind === "found" && found.portal, NEWEST);
  });

  it("says unreadable when the multicall itself throws", async () => {
    const found = await resolveLaunch(
      {
        async multicall() {
          throw new Error("rpc: endpoint returned HTML, not JSON (rate limited or down)");
        },
      },
      TOKEN,
      BOTH,
    );
    assert.equal(found.kind, "unreadable");
  });

  it("says unreadable rather than not-a-launch when no Portal is configured", async () => {
    const found = await resolveLaunch(launchReader([]), TOKEN, []);
    assert.equal(found.kind, "unreadable");
  });
});

/* -------------------------------------------------------------------------- */

const A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Address;
const B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as Address;

/// The board's reader. EVERY read is a multicall now - the board batches by
/// dependency phase, so there are four of them and no per-token `readContract`
/// at all. `readContract` is kept and THROWS: if the board ever regresses to a
/// per-token fan-out, these tests fail loudly instead of quietly costing 9
/// eth_calls per token again.
///
/// The fake dispatches on the first contract's `functionName`, which is what
/// makes a phase visible. For `tokenCount` it answers only for the Portals it
/// was ASKED about - `counts.slice(0, contracts.length)` - which is what a real
/// multicall does and what makes a narrowed fan-out visible here. Returning
/// every count regardless would let a board that consults one Portal and
/// ignores the rest pass every case below.
function boardReader(
  counts: (bigint | "fail")[],
  tokens: Record<string, Address[]>,
  onMulticall?: () => void,
): BoardReader {
  type Call = {address: Address; functionName: string; args?: readonly unknown[]};
  const ok = (result: unknown) => ({status: "success", result});
  // The per-token answers. The board drops any row it cannot complete, so these
  // have to succeed or the assertions below would pass for the wrong reason - a
  // missing row rather than a missing Portal.
  const answer = (c: Call) => {
    switch (c.functionName) {
      case "allTokens":
        return ok((tokens[c.address.toLowerCase()] ?? [])[Number(c.args?.[0] as bigint)]);
      case "launches":
        return ok(record(CREATOR));
      case "name":
        return ok("Argus");
      case "symbol":
        return ok("ARGUS");
      case "decimals":
        return ok(18);
      case "totalSupply":
        return ok(1_000_000_000n * 10n ** 18n);
      case "slot0":
        return ok([79228162514264337593543950336n, 0, 0, 0, 0, 0, true]);
      case "logo":
        return ok("");
      case "currentTaxes":
        return ok([100, 100]);
      default:
        return {status: "failure", error: new Error(`unexpected read: ${c.functionName}`)};
    }
  };
  const impl = {
    async multicall({contracts}: {contracts: readonly Call[]}) {
      onMulticall?.();
      // The tokenCount phase is the only one keyed off `counts`, and it is the
      // only one that can report a Portal as unreadable.
      if (contracts[0]?.functionName === "tokenCount") {
        // 🔴 TWO QUESTIONS PER PORTAL, and the second one FAILS here on
        // purpose. The board asks `tokenCount()` and then `splitterImpl()`,
        // which exists only on the hooked line and is how it decides whether a
        // Portal's `launches` has nine outputs or ten. None of these fixture
        // Portals is the hooked line, so every probe reverts - which is exactly
        // what they do on chain, and is what makes the board read them with the
        // ten-output shape.
        //
        // Modelling this matters: a double that answered the probe would mark
        // every Portal hooked, decode ten-output records positionally as nine,
        // and hand `poolIdFor` a bool where an address belongs.
        return contracts.map((c, i) => {
          // 🔴 BOTH PROBES FAIL HERE, because none of these fixture Portals
          // is a hooked or a bonded one. `splitterImpl()` exists only on the
          // hooked line and `LAUNCH_STRUCT_WORDS()` only on the bonded one, and
          // the older Portals revert on both - which is what makes the board
          // read them with the ten-output LEGACY shape.
          //
          // Modelling this is not bookkeeping. A double that ANSWERED
          // `LAUNCH_STRUCT_WORDS` would mark every fixture Portal bonded, and
          // the bonded record is the same WIDTH as the legacy one and differs
          // only in types - so every decode would succeed and hand back
          // garbage, with `locker` read out of `tickBond`'s slot. The test
          // would stay green over exactly the bug it exists to catch.
          if (c.functionName === "splitterImpl" || c.functionName === "LAUNCH_STRUCT_WORDS") {
            return {status: "failure", error: new Error("function does not exist")};
          }
          // Three contracts per Portal, so the count for Portal n is at 3n.
          const v = counts[Math.floor(i / 3)];
          return v === "fail" ? {status: "failure", error: new Error("no code at address")} : ok(v);
        });
      }
      return contracts.map(answer);
    },
    async readContract(args: {functionName: string}) {
      throw new Error(
        `readContract(${args.functionName}) - the board batches every read into a ` +
          "multicall by phase. A per-token fan-out here is the regression this throw exists to catch.",
      );
    },
  };
  // viem's client types are generic over the ABI at every call site, which a
  // hand-written fake cannot satisfy without re-deriving them. The shape is
  // asserted by the tests themselves.
  return impl as unknown as BoardReader;
}

describe("readBoardWith", () => {
  it("keeps a readable Portal's tokens and NAMES the Portal it could not read", async () => {
    // A board that drops a Portal's launches and says nothing is
    // indistinguishable from a pad where those launches never existed. A list
    // may be short; it may not be short and silent.
    const board = await readBoardWith(boardReader([1n, "fail"], {[NEWEST.toLowerCase()]: [A]}), BOTH);
    assert.notEqual(board, null, "one readable Portal is not a dead chain");
    assert.equal(board?.entries.length, 1);
    assert.deepEqual(
      board?.unreadable,
      [OLDEST],
      "the Portal that failed must reach the caller, or the page cannot disclose the gap",
    );
  });

  it("does not drop the OLDER Portal's tokens when the newest is the one that fails", async () => {
    const board = await readBoardWith(boardReader(["fail", 1n], {[OLDEST.toLowerCase()]: [A]}), BOTH);
    assert.equal(board?.entries.length, 1);
    assert.deepEqual(board?.unreadable, [NEWEST]);
  });

  it("lists every Portal's tokens, newest Portal first", async () => {
    const board = await readBoardWith(
      boardReader([1n, 1n], {[NEWEST.toLowerCase()]: [A], [OLDEST.toLowerCase()]: [B]}),
      BOTH,
    );
    assert.deepEqual(
      board?.entries.map((e) => e.address),
      [A, B],
    );
    assert.deepEqual(board?.unreadable, []);
  });

  it("returns null - not an empty board - when NO Portal could be read", async () => {
    const board = await readBoardWith(boardReader(["fail", "fail"], {}), BOTH);
    assert.equal(
      board,
      null,
      "an empty array is the claim 'nothing has launched', and a failed read is not evidence for it",
    );
  });

  it("reports an empty board with nothing unreadable when nothing has launched", async () => {
    const board = await readBoardWith(boardReader([0n, 0n], {}), BOTH);
    // FOUR ZEROES, AND EACH IS A DIFFERENT CLAIM. Both Portals answered, so
    // `reported` is a measured nought rather than an unknown; nothing was left
    // out for want of a price; and nothing went missing to a cap or a failed
    // read. An empty pad is the one board on which every one of these agrees,
    // which is what makes it the right place to pin the whole shape.
    //
    // `quotes` is empty here for the same reason the rows are: there was no
    // launch to have a quote asset. It is the map the board priced its rows
    // with, carried out so the trade tape can turn a raw quote leg into
    // dollars without reading it a second time - see {Board.quotes}.
    assert.deepEqual(board, {
      entries: [],
      unreadable: [],
      reported: 0,
      unpriced: [],
      omitted: 0,
      quotes: new Map(),
    });
  });

  it("asks every Portal's tokenCount in ONE multicall, so Portals cost no extra reads", async () => {
    // The cost claim the design rests on: adding a Portal must not add an
    // eth_call per page load. A loop of readContract calls would satisfy every
    // other test in this file.
    //
    // ONE, not four: an empty board skips the three phases that would have had
    // nothing to ask about. A pad whose Portals have launched nothing is the
    // normal state of a new deployment, not an edge case.
    let calls = 0;
    await readBoardWith(boardReader([0n, 0n], {}, () => calls++), BOTH);
    assert.equal(calls, 1);
  });

  it("costs FOUR calls for a populated board, and four is independent of the token count", async () => {
    // The reason this number is pinned rather than bounded. The board reads
    // nine things per token, and it used to read them one at a time: measured
    // on the live board, two launches cost 19 eth_calls. `eth_call` is metered
    // separately on Arc and the board refreshes itself every 20 seconds, so
    // that shape is paid three times a minute per open tab.
    //
    // Four is the number of DEPENDENCY phases, not a batch size: counts, then
    // addresses, then launch records, then the per-token detail. Each needs the
    // previous answer. Six tokens across two Portals still cost four, which is
    // the property that would silently regress if somebody reintroduced a
    // per-token read - and `boardReader` throws on `readContract` for exactly
    // that reason.
    const six = Array.from({length: 3}, (_, i) => `0x${String(i + 1).repeat(40)}` as Address);
    let calls = 0;
    const board = await readBoardWith(
      boardReader([3n, 3n], {[NEWEST.toLowerCase()]: six, [OLDEST.toLowerCase()]: six}, () => calls++),
      BOTH,
    );
    assert.equal(calls, 4, "a populated board must cost four calls, whatever the token count");
    assert.ok(board !== null && board.entries.length > 0, "premise: the board was populated");
  });
});

/* -------------------------------------------------------------------------- */

describe("the Portal list itself", () => {
  it("still contains the Portal that launched ARGUS", async () => {
    // The regression the rest of this file is machinery for. ARGUS is live and
    // trading on this address; the day it leaves this list its page starts
    // answering "not an Argus launch" and its creator's fee locker becomes
    // unreachable from the site. A new Portal is PREPENDED, never substituted.
    assert.ok(
      ARGUS_PORTALS.some((p) => p.toLowerCase() === OLDEST.toLowerCase()),
      `${OLDEST} launched ARGUS and must stay readable forever`,
    );
  });

  it("holds no duplicates, since one Portal listed twice is every read twice", async () => {
    const lower = ARGUS_PORTALS.map((p) => p.toLowerCase());
    assert.equal(new Set(lower).size, lower.length);
  });
});
