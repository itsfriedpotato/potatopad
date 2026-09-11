import assert from "node:assert/strict";
import {afterEach, describe, it} from "node:test";

import {arcTransport, isBudgetError} from "./rpc";
import {isEndpointFault} from "./rpcEndpoints";

/* --------------------------------------------------------------------------- *
 * WHY THIS FILE EXISTS.
 *
 * A creator opened their token page while Infura's `eth_call` budget was spent.
 * The server rendered fine. Their browser showed "Held here for your wallet: -"
 * with "This wallet's parked balance has not been read", and they reported
 * their fees as missing.
 *
 * Nothing was missing and nothing was down. `lib/rpc.ts` re-asks a
 * budget-refused `eth_call` as `trace_call`, which providers meter separately,
 * and that rescue works perfectly on the server because the server reads
 * Infura's own words: "project ID exceeded quota".
 *
 * The browser does not read Infura's words. It reads `/api/rpc`, which skips a
 * quota-refused upstream and, once every upstream is skipped, says "upstream
 * unreachable" in its own voice. `isBudgetError` had never been shown that
 * sentence, so the browser treated a spent budget as a dead chain.
 *
 * Every assertion below names an input that would break it.
 * --------------------------------------------------------------------------- */

/// The four error messages `app/api/rpc/route.ts` can actually put in front of
/// the browser. Not invented: each one is quoted from the route or from an
/// upstream body the route passes through verbatim.
const PROXY_SAYS = {
  /// route.ts: every upstream was skipped. THE ONE THAT WAS BROKEN.
  everyUpstreamSkipped: "upstream unreachable",
  /// route.ts: the per-IP window.
  rateLimited: "rate limited",
  /// arc-scan's body. The route's skip-regex does not match "capacity", so this
  /// reaches the browser unchanged.
  arcScanCapacity: "temporarily out of capacity for eth_call",
  /// Infura's body, on the days the route hands it back rather than skipping.
  infuraQuota: "project ID exceeded quota",
};

describe("isBudgetError sees what the browser is actually shown", () => {
  it("treats a proxy that exhausted every upstream as a spent budget", () => {
    // THE REGRESSION TEST FOR THE INCIDENT. Before the fix this was false, so
    // the browser never re-asked as trace_call and a readable balance rendered
    // as unread. Deleting this line restores the bug in full.
    assert.equal(
      isBudgetError(PROXY_SAYS.everyUpstreamSkipped),
      true,
      "the browser still cannot recognise the proxy's own exhaustion message"
    );
  });

  it("recognises every message the proxy can return", () => {
    for (const [name, message] of Object.entries(PROXY_SAYS)) {
      assert.equal(isBudgetError(message), true, `${name}: "${message}" is not retried`);
    }
  });

  it("still refuses to retry a revert, which is an ANSWER and not a fault", () => {
    // The property the whole transport is built around. Retrying a revert under
    // another method name turns one honest answer into two round trips and the
    // same answer, and `predictSplitter` on a codeless address is SUPPOSED to
    // revert - a capability probe that retries it reads the wrong result.
    for (const revert of [
      "execution reverted",
      "execution reverted: NothingToClaim()",
      "invalid params",
      "invalid argument 0",
      "method not supported: eth_sendRawTransaction",
    ]) {
      assert.equal(isBudgetError(revert), false, `"${revert}" must not be retried`);
    }
  });

  it("does not answer yes to everything, which would be the same bug inverted", () => {
    // A predicate that always returns true would pass every assertion above.
    assert.equal(isBudgetError(""), false);
    assert.equal(isBudgetError(null), false);
    assert.equal(isBudgetError(undefined), false);
  });
});

describe("the two sides of /api/rpc agree about what a fault is", () => {
  // THE DRIFT IS THE BUG, NOT EITHER LIST. `isEndpointFault` decides whether
  // the SERVER moves to the next endpoint; `isBudgetError` decides whether the
  // BROWSER re-asks as trace_call. They are the same question asked on opposite
  // sides of the proxy, they disagreed on exactly one string, and that string is
  // the one a spent eth_call budget produces.
  const CORPUS: [string, boolean][] = [
    [PROXY_SAYS.everyUpstreamSkipped, true],
    [PROXY_SAYS.rateLimited, true],
    [PROXY_SAYS.arcScanCapacity, true],
    [PROXY_SAYS.infuraQuota, true],
    ["rpc: endpoint returned HTML, not JSON (rate limited or down)", true],
    ["execution reverted", false],
    ["execution reverted: NothingToClaim()", false],
    ["invalid params", false],
  ];

  for (const [message, expected] of CORPUS) {
    it(`agrees that "${message}" is ${expected ? "a fault" : "an answer"}`, () => {
      assert.equal(isBudgetError(message), expected, `browser disagrees about "${message}"`);
      assert.equal(isEndpointFault(message), expected, `server disagrees about "${message}"`);
    });
  }
});

/* ----------------------------------------------------------- the fallback -- */

type Call = {method: string; params: unknown};

/// Stand in for the network. Returns whatever `reply` makes of each call and
/// records what was asked, so a test can assert the SECOND request happened and
/// what it was.
function stubFetch(reply: (call: Call) => unknown) {
  const seen: Call[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: {body: string}) => {
    const body = JSON.parse(init.body) as Call;
    seen.push({method: body.method, params: body.params});
    return {
      // `post()` reads .text() and refuses anything starting with "<".
      text: async () => JSON.stringify(reply(body)),
    };
  }) as unknown as typeof fetch;
  return {seen, restore: () => {globalThis.fetch = real;}};
}

describe("a browser eth_call refused for budget is rescued by trace_call", () => {
  let stub: ReturnType<typeof stubFetch> | null = null;
  afterEach(() => {
    stub?.restore();
    stub = null;
  });

  /// viem wraps our request function; retryCount 0 keeps one failure to one call
  /// so `seen` reads as the sequence rather than as viem's retries.
  const request = () => arcTransport()({retryCount: 0}).request;

  it("re-asks as trace_call when the proxy reports every upstream spent", async () => {
    const OUTPUT = "0x00000000000000000000000000000000000000000000000000000000019cf2c7";
    stub = stubFetch((call) =>
      call.method === "eth_call"
        ? {jsonrpc: "2.0", id: 1, error: {code: -32603, message: "upstream unreachable"}}
        : {jsonrpc: "2.0", id: 1, result: {output: OUTPUT, trace: [{error: null}]}}
    );

    // This is `claimableQuote6(creator)` - the exact read that came back "not
    // read" in the creator's browser.
    const out = await request()({
      method: "eth_call",
      params: [{to: "0x9902f030a334f23c4da9ce27121708888db00902", data: "0x00"}, "latest"],
    });

    assert.equal(out, OUTPUT, "the rescued read did not return the node's answer");
    assert.deepEqual(
      stub.seen.map((c) => c.method),
      ["eth_call", "trace_call"],
      "the browser did not fall back, so the balance renders as unread"
    );
    // The call object and block tag must survive the substitution, with the
    // trace type added between them. A dropped block tag silently reads latest.
    const traced = stub.seen[1].params as unknown[];
    assert.deepEqual(traced[1], ["trace"]);
    assert.equal(traced[2], "latest");
    assert.deepEqual(
      (traced[0] as {to: string}).to,
      "0x9902f030a334f23c4da9ce27121708888db00902"
    );
  });

  it("does NOT fall back on a revert, and surfaces it as a revert", async () => {
    stub = stubFetch((call) => {
      if (call.method === "eth_call") {
        return {jsonrpc: "2.0", id: 1, error: {code: 3, message: "execution reverted"}};
      }
      throw new Error("trace_call must not be reached for a revert");
    });

    await assert.rejects(
      () => request()({method: "eth_call", params: [{to: "0x00", data: "0x00"}, "latest"]}),
      /execution reverted/
    );
    assert.deepEqual(stub.seen.map((c) => c.method), ["eth_call"]);
  });

  it("preserves a revert that only the TRACE can see", async () => {
    // The three-way distinction lib/rpc.ts documents: output "0x" with a trace
    // error is a revert, not an empty return. Returning "0x" here would invert
    // every capability check built on one.
    stub = stubFetch((call) =>
      call.method === "eth_call"
        ? {jsonrpc: "2.0", id: 1, error: {code: -32603, message: "upstream unreachable"}}
        : {jsonrpc: "2.0", id: 1, result: {output: "0x", trace: [{error: "Reverted"}]}}
    );

    await assert.rejects(
      () => request()({method: "eth_call", params: [{to: "0x00", data: "0x00"}, "latest"]}),
      /reverted/i
    );
  });

  it("leaves every other method alone", async () => {
    // Only eth_call has a separately metered twin. A blockNumber that fails is
    // just a failure, and re-asking it as trace_call would be nonsense.
    stub = stubFetch(() => ({
      jsonrpc: "2.0",
      id: 1,
      error: {code: -32603, message: "upstream unreachable"},
    }));

    await assert.rejects(() => request()({method: "eth_blockNumber", params: []}));
    assert.deepEqual(stub.seen.map((c) => c.method), ["eth_blockNumber"]);
  });
});
