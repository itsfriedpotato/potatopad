/**
 * JSON-RPC transport for the Arc keeper.
 *
 * THE RULES THIS FILE ENFORCES, each of which was a real failure somewhere in
 * this monorepo before it was a rule:
 *
 *   - A BODY STARTING WITH "<" IS A FAILURE, NOT DATA. An endpoint under load
 *     answers with an HTML error page; `JSON.parse` then throws something that
 *     reads like a protocol bug.
 *   - NO ERROR TEXT IS EVER MATCHED TO DECIDE ANYTHING. Rate-limit messages
 *     arrive in languages the author does not read. Only JSON-RPC error CODES
 *     drive control flow; text is carried for a human to read.
 *   - 🔴 A JSON-RPC ERROR IS NOT AUTOMATICALLY AN ANSWER, AND THE FIRST VERSION
 *     OF THIS FILE GOT THAT WRONG IN THE MOST EXPENSIVE POSSIBLE WAY. It treated
 *     every `error` object as the node's considered verdict and returned it to
 *     the caller as a failed `eth_call`. `arc-scan.org` answers an over-rate
 *     client with `-32005 ... is rate limiting requests from this client`, which
 *     is an error object - so a rate-limited `tokenCount()` came back
 *     indistinguishable from "this contract has no tokenCount()", and the
 *     deployer walk reported ZERO PADS on a deployer that has created THREE.
 *     It exited 0, printed a clean report, and was wrong about every address it
 *     looked at. That is the exact defect class this engagement keeps finding:
 *     a green run that never took the measurement.
 *
 *     So the classification is explicit and it does NOT read the message text:
 *
 *       AN ANSWER   error code 3, or an error carrying `data` that is revert
 *                   bytes. The EVM ran and refused. Returned to the caller.
 *       A FAILURE   anything else. Retried with backoff, honouring the
 *                   endpoint's own `retry_after_seconds` when it sends one, and
 *                   THROWN if it does not clear. Never converted into "the
 *                   contract does not have that function".
 *
 *     `test_rateLimitIsNotAnAnswer` in `keeper.test.mjs` holds this, and the
 *     mutation that reverts it goes red.
 *   - `eth_getLogs` IS CAPPED AT 10,000 BLOCKS on Arc, measured: a 10,000-block
 *     span answers and a 50,000-block one returns error -32614. {getLogsPaged}
 *     is the only way this tool reads logs, so no caller can forget.
 *
 * The transport counts its own calls. A keeper that quietly makes 40,000 RPC
 * calls per tick is a keeper that will be rate-limited into looking broken, so
 * the count is printed with every report.
 */

/**
 * Did the EVM actually run and refuse?
 *
 * NO MESSAGE TEXT IS READ. Two signals, both structural: the node's standard
 * `execution reverted` code, and the presence of revert `data`. A rate-limit,
 * a gateway error and a node restart carry neither, so none of them can be
 * mistaken for a contract that lacks a function.
 */
export function isExecutionAnswer(error) {
  if (!error) return false;
  if (error.code === 3) return true;
  const d = error.data;
  if (typeof d === "string" && d.startsWith("0x")) return true;
  return false;
}

export class RpcError extends Error {
  constructor(message, code, data) {
    super(message);
    this.name = "RpcError";
    this.code = code;
    this.data = data;
  }
}

/** Arc's measured `eth_getLogs` span cap. A 50,000-block request returns -32614. */
export const MAX_LOG_SPAN = 10_000n;

/**
 * The block every state read in a run is taken at.
 *
 * 🔴 THIS EXISTS BECAUSE A KEEPER REPORT NAMED A HEIGHT IT WAS NOT TAKEN AT.
 * Every `eth_call` in this file used the literal `"latest"`, while the report
 * header printed the block number the run STARTED at. On Arc a run of a thousand
 * calls spans many blocks, so the header was a timestamp and not a pin - the
 * same hazard the keeper's own report warns about one layer up ("the population
 * moved while I was measuring it"), reproduced by the instrument.
 *
 * The cost of not having it was concrete: an audit could not re-derive a figure
 * this repository had published (`planned crank rows: 51`) because the tool
 * could not be aimed at the height it was measured at, and the FIRST explanation
 * offered - that the endpoint keeps no archive state - was invented. It does:
 * `eth_call` at 19,853,567 answers, and the obstacle was this line.
 *
 * `"latest"` remains the default, and a pin is refused for anything that
 * broadcasts. See `keeper.mjs --at-block`.
 */
function normalizeBlockTag(tag) {
  if (tag === undefined || tag === null || tag === "latest") return "latest";
  if (typeof tag === "bigint") return "0x" + tag.toString(16);
  if (typeof tag === "number") {
    if (!Number.isInteger(tag) || tag < 0) throw new Error(`block pin ${tag} is not a whole block number`);
    return "0x" + BigInt(tag).toString(16);
  }
  if (typeof tag === "string") {
    if (/^0x[0-9a-fA-F]+$/.test(tag)) return tag.toLowerCase();
    if (/^\d+$/.test(tag)) return "0x" + BigInt(tag).toString(16);
  }
  // 🔴 NO SILENT FALLBACK TO `latest`. A pin that could not be understood must
  // not become "the newest state" - that is the exact collapse this file's
  // header rejects for rate limits, one field over.
  throw new Error(`block pin ${JSON.stringify(tag)} is not a block number or 0x-quantity`);
}

/** Non-secret per-instance pacing; the public endpoint default remains 200ms. */
export function defaultRpcInterval(env = process.env) {
  if (env.FEE_RPC_MIN_INTERVAL_MS === undefined) return 200;
  const value = Number(env.FEE_RPC_MIN_INTERVAL_MS);
  if (!Number.isSafeInteger(value) || value < 1 || value > 60000) throw Error("FEE_RPC_MIN_INTERVAL_MS must be an integer from 1 to 60000");
  return value;
}

/**
 * The endpoint list, in preference order.
 *
 * 🔴 ONE ENDPOINT IS A SINGLE POINT OF FAILURE, AND IT FAILED. On 2026-09-14 the
 * production fee keeper had not completed a run in 27 consecutive attempts, every
 * one abandoned in discovery with `-32603 arc-scan.org could not complete this
 * request`. Measured the same hour, 300 calls paced at 20/s:
 *
 *     rpc.arc-scan.org    92/300 ok   59x -32603, 149x -32005
 *     warp-arc            300/300 ok
 *     arcorigin.xyz       297/300 ok  3x -32005
 *
 * arc-scan was refusing 69% of requests, including `eth_chainId` sent one at a
 * time. No retry count survives that across the hundreds of calls one discovery
 * pass needs, so the keeper stopped cranking and creator fees stopped arriving.
 *
 * `ARC_RPC_URL` therefore accepts a LIST, separated by commas or whitespace. A
 * single URL behaves exactly as before, so nothing that sets one changes.
 *
 * 🔴 ORDER IS PREFERENCE, NOT ROUND-ROBIN. The first endpoint carries the traffic
 * and the rest are held in reserve, because rotating by default would spread
 * every pass across endpoints of different depth and different pruning and make
 * a disagreement between them look like a change on chain.
 */
export function parseEndpoints(spec) {
  const parts = String(spec ?? "")
    .split(/[\s,]+/)
    .map((u) => u.trim())
    .filter(Boolean);
  const urls = [];
  for (const u of parts) {
    if (!/^https?:\/\//.test(u)) {
      throw new Error(`ARC_RPC_URL entry is not an http(s) URL: ${u}`);
    }
    if (!urls.includes(u)) urls.push(u);
  }
  if (urls.length === 0) {
    throw new Error(`ARC_RPC_URL is not an http(s) URL: ${spec ?? "(unset)"}`);
  }
  return urls;
}

/** A URL with any key-shaped path or query stripped, for printing. */
export function safeUrlOf(url) {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname.length > 1 ? "/…" : ""}`;
  } catch {
    return "(unparseable url)";
  }
}

export class Rpc {
  /**
   * @param {string} url
   * @param {{retries?: number, timeoutMs?: number, log?: (s: string) => void,
   *          blockTag?: string|number|bigint}} [opts]
   */
  constructor(url, opts = {}) {
    /** Preference order. `parseEndpoints` throws if none of them is a URL. */
    this.endpoints = parseEndpoints(url);
    /** Index into {endpoints} of the one currently carrying traffic. */
    this._active = 0;
    /**
     * Per-endpoint pacing and health. The pacer is PER ENDPOINT because the
     * 200ms interval below was measured against arc-scan alone, and making a
     * healthy reserve wait out a failing primary's pacing is how a failover
     * ends up slower than the failure it is escaping.
     */
    // `failures` is the run total and exists for the report. `consecutive` is
    // what retirement reads, and it is reset by any answer. See {_credit}.
    this.health = this.endpoints.map((u) => ({
      url: u, calls: 0, failures: 0, consecutive: 0, nextSlot: 0, retired: false,
    }));
    this.rotations = 0;
    /**
     * 🔴 AT LEAST ONE ATTEMPT PER ENDPOINT, WHATEVER THE CALLER ASKED FOR. A
     * caller that sets `retries: 1` beside four endpoints means "do not sit on
     * a failing host", not "never reach the reserves"; without this floor the
     * last two would never be tried and adding them would be decoration.
     */
    this.retries = Math.max(opts.retries ?? 4, this.endpoints.length - 1);
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.calls = 0;
    this.transportFailures = 0;
    this.rateLimited = 0;
    this._id = 0;
    // 🔴 MEASURED, NOT CHOSEN, AND THE FIRST GUESS WAS WRONG BY 4x. 120 parallel
    // `eth_blockNumber` calls against `rpc.arc-scan.org`, repeated at five
    // spacings:
    //
    //     50ms  = 19.5 req/s attempted -> 30 of 120 rate-limited (25%)
    //    100ms  =  9.9 req/s           -> 35 of 120 (29%)
    //    150ms  =  6.6 req/s           ->  4 of 120 (3.3%)
    //    200ms  =  5.0 req/s           ->  0 of 120
    //    250ms  =  4.0 req/s           ->  0 of 120
    //
    // So the endpoint sustains 5 req/s and 200ms is the pacing that reaches it
    // without paying for retries. A SEQUENTIAL loop cannot find this: awaiting
    // each call caps the rate at 1/RTT ~= 3.9 req/s whatever the interval says,
    // and the first version of this measurement did exactly that and concluded
    // 40ms was safe. The load only appears when requests overlap.
    this.minIntervalMs = opts.minIntervalMs ?? defaultRpcInterval();
    if (!Number.isSafeInteger(this.minIntervalMs) || this.minIntervalMs < 0 || this.minIntervalMs > 60000) throw Error("Invalid RPC pacing interval");
    this.log = opts.log;
    /**
     * Failures on ONE endpoint before it is set aside for the rest of the run.
     * Four, so a brief wobble does not cost a reserve, but a host that is down
     * stops costing an attempt on every subsequent call.
     */
    this.retireAfter = opts.retireAfter ?? 4;
    /** The block tag every state read uses. `"latest"` unless pinned. */
    this.blockTag = normalizeBlockTag(opts.blockTag);
    /** True when this transport is aimed at a fixed height. */
    this.pinned = this.blockTag !== "latest";
    if (opts.cacheReads && !this.pinned) throw new Error("Read caching requires a fixed block");
    this.readCache = opts.cacheReads ? new Map() : null;
    this.cacheHits = 0;
  }

  /** The endpoint currently carrying traffic. */
  get url() {
    return this.endpoints[this._active];
  }

  /**
   * Move to the next endpoint that has not been retired, if there is one.
   *
   * 🔴 RETIREMENT IS FOR THIS PROCESS ONLY AND NEVER FOR ALL OF THEM. An
   * endpoint is set aside after it has failed `retireAfter` times, so a dead
   * host stops costing an attempt on every call for the rest of the run. If
   * that would retire the last one standing, nothing is retired: a keeper with
   * no endpoints cannot report anything, and "every endpoint looks bad" is far
   * more often a local network fault than four independent outages.
   *
   * @returns {boolean} true when the active endpoint actually changed
   */
  _rotate() {
    if (this.endpoints.length < 2) return false;
    const from = this._active;
    for (let step = 1; step < this.endpoints.length; step++) {
      const next = (from + step) % this.endpoints.length;
      if (this.health[next].retired) continue;
      this._active = next;
      this.rotations++;
      this.log?.(
        `rpc: switching to reserve endpoint ${this.health[next].url} ` +
          `after ${this.health[from].failures} failure(s) on ${this.health[from].url}`
      );
      return true;
    }
    return false;
  }

  /**
   * Count a failure against an endpoint, retiring it if it is hopeless.
   *
   * 🔴 CONSECUTIVE FAILURES, NOT LIFETIME ONES, AND THE DIFFERENCE INVERTED THE
   * WHOLE FAILOVER. This counted `failures`, which is cumulative over a run and
   * was never reset by a success, so an endpoint was retired on its FOURTH
   * failure however many thousand answers it had given in between. The endpoint
   * carrying the traffic reaches four failures first, so the transport retired
   * its BEST host first and kept whichever one had been used least - which,
   * because rotation only moves to a reserve on failure, is the last entry in
   * the list. Measured on a real discovery pass, 1,688 calls over three
   * endpoints:
   *
   *     warp       1098/1102 ok  RETIRED
   *     arcorigin   301/305  ok  RETIRED
   *     arc-scan    163/281  ok  (kept, and the pass died on it)
   *
   * Two endpoints at better than 98% were set aside and the one at 58% was left
   * carrying the run, which is the exact opposite of what a failover is for.
   * A dead host fails consecutively; a healthy host being rate-limited now and
   * then does not, so the streak is the signal and the total is only a report.
   */
  _penalise(index = this._active) {
    const h = this.health[index];
    h.failures++;
    h.consecutive++;
    if (h.consecutive >= this.retireAfter && this.health.filter((x) => !x.retired).length > 1) {
      h.retired = true;
      this.log?.(
        `rpc: retiring ${h.url} for this run after ${h.consecutive} consecutive failures ` +
          `(${h.calls - h.failures}/${h.calls} ok overall)`
      );
    }
  }

  /**
   * An endpoint answered, so it is not dead. Clears its retirement streak.
   *
   * Called for a result AND for an execution revert, because a node that ran the
   * EVM and refused is a node that is working. Only transport and non-execution
   * JSON-RPC errors are failures here.
   */
  _credit(index = this._active) {
    this.health[index].consecutive = 0;
  }

  /** A one-line health summary, for the report footer. */
  endpointReport() {
    return this.health
      .filter((h) => h.calls > 0 || h.failures > 0)
      .map((h) => `${safeUrlOf(h.url)} ${h.calls - h.failures}/${h.calls} ok${h.retired ? " RETIRED" : ""}`)
      .join("  |  ");
  }

  /** The URL with any key-shaped path or query stripped, for printing. */
  get safeUrl() {
    return safeUrlOf(this.url);
  }

  /**
   * The request pacer: starts are `minIntervalMs` apart, tracked PER ENDPOINT
   * so a reserve does not inherit the primary's queue.
   *
   * 🔴 IT DOES NOT SERIALISE, AND THE COMMENT HERE USED TO SAY IT DID. Slots
   * are RESERVED monotonically, so N overlapping callers still leave one
   * interval between successive requests: the RATE is pinned at 1/interval
   * however concurrent the caller is, while more than one request can be in
   * flight. That distinction matters now that discovery reads several launches
   * at once - see `defaultLaunchConcurrency` - because it is what makes that
   * safe for the rate limit while still being something an operator may want to
   * turn down for a host that limits connections.
   */
  async _slot() {
    const h = this.health[this._active];
    const now = Date.now();
    const at = Math.max(now, h.nextSlot);
    h.nextSlot = at + this.minIntervalMs;
    h.calls++;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }

  async send(method, params) {
    // Per-instance, explicit historical reads only, at or before the run's pin.
    // Pricing revisits earlier blocks for shared routes; those identical reads
    // are reusable too. Never cache head, canonical headers, receipts, gas,
    // estimates, or sends. The caller still verifies the canonical block hash.
    const tag = params[1];
    const cacheable = this.readCache &&
      ["eth_call", "eth_getCode", "eth_getTransactionCount", "eth_getBalance"].includes(method) &&
      typeof tag === "string" && /^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(tag) &&
      BigInt(tag) <= BigInt(this.blockTag);
    if (!cacheable) return this._send(method, params);
    const key = JSON.stringify([method, params]);
    if (this.readCache.has(key)) {
      this.cacheHits++;
      return this.readCache.get(key);
    }
    // Bound memory on large registries; evicting a pending entry is safe and
    // merely permits a duplicate read. Failed transport answers are never sticky.
    if (this.readCache.size >= 4096) this.readCache.delete(this.readCache.keys().next().value);
    const pending = this._send(method, params);
    this.readCache.set(key, pending);
    try {
      const value = await pending;
      if (typeof value !== "string" || !/^0x[0-9a-f]*$/i.test(value)) this.readCache.delete(key);
      return value;
    } catch (e) {
      if (this.readCache.get(key) === pending) this.readCache.delete(key);
      throw e;
    }
  }

  async _send(method, params) {
    for (let attempt = 0; ; attempt++) {
      await this._slot();
      this.calls++;
      // 🔴 PIN THE ENDPOINT FOR THE WHOLE ATTEMPT. Callers overlap, so `_active`
      // can move between this request being sent and its answer arriving, and
      // crediting or penalising `_active` at that point would score the wrong
      // host - which is how a healthy endpoint inherits a failing one's streak.
      const index = this._active;
      let text;
      try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), this.timeoutMs);
        try {
          const res = await fetch(this.endpoints[index], {
            method: "POST",
            headers: {"content-type": "application/json"},
            body: JSON.stringify({jsonrpc: "2.0", id: ++this._id, method, params}),
            signal: ac.signal,
          });
          text = await res.text();
        } finally {
          clearTimeout(timer);
        }
        if (text.startsWith("<")) throw new Error("endpoint answered with HTML, not JSON");
      } catch (e) {
        // TRANSPORT. Retryable.
        this.transportFailures++;
        this._penalise(index);
        if (attempt >= this.retries) {
          throw new Error(
            `${method}: transport failed after ${attempt + 1} attempts: ${e.message}` +
              (this.endpoints.length > 1 ? ` [${this.endpointReport()}]` : "")
          );
        }
        // A FRESH ENDPOINT HAS NOT FAILED YET, SO IT IS NOT MADE TO WAIT. The
        // backoff exists to give ONE host room to recover; paying it before
        // trying a different host just adds the outage to the queue.
        await new Promise((r) => setTimeout(r, this._rotate() ? 0 : 250 * 2 ** attempt));
        continue;
      }

      let body;
      try {
        body = JSON.parse(text);
      } catch {
        this.transportFailures++;
        this._penalise(index);
        if (attempt >= this.retries) throw new Error(`${method}: unparseable body`);
        await new Promise((r) => setTimeout(r, this._rotate() ? 0 : 250 * 2 ** attempt));
        continue;
      }

      if (body.error) {
        const err = new RpcError(
          `${method}: ${body.error.code} ${body.error.message}`,
          body.error.code,
          body.error.data
        );
        // AN ANSWER: the EVM ran and refused. Hand it to the caller.
        // The node RAN. Whatever it decided, it is alive, so clear its streak.
        if (isExecutionAnswer(body.error)) {
          this._credit(index);
          throw err;
        }

        // A FAILURE: the node did not run anything. Back off and ask again.
        this.rateLimited++;
        this._penalise(index);
        if (attempt >= this.retries) {
          err.exhausted = true;
          if (this.endpoints.length > 1) err.endpoints = this.endpointReport();
          throw err;
        }
        // A reserve endpoint is not rate-limiting us and is not the host that
        // asked for the wait, so its `retry_after_seconds` does not apply to it.
        if (this._rotate()) {
          continue;
        }
        const hinted = Number(body.error?.data?.retry_after_seconds);
        const waitMs = Number.isFinite(hinted) && hinted > 0
          ? Math.min(hinted * 1000 + 250, 10_000)
          : 250 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      this._credit(index);
      return body.result;
    }
  }

  /**
   * The height this transport reads at: the pin when pinned, the chain head
   * otherwise. A pinned run must not print the head - the point of the pin is
   * that every number in the report belongs to one block.
   */
  async blockNumber() {
    if (this.pinned) return BigInt(this.blockTag);
    return BigInt(await this.send("eth_blockNumber", []));
  }

  /** The chain head, whatever this transport is pinned to. */
  async headBlockNumber() {
    return BigInt(await this.send("eth_blockNumber", []));
  }

  async block(tag = this.blockTag) {
    const b = await this.send("eth_getBlockByNumber", [
      typeof tag === "bigint" ? "0x" + tag.toString(16) : tag,
      false,
    ]);
    return {
      number: BigInt(b.number),
      timestamp: BigInt(b.timestamp),
      gasLimit: BigInt(b.gasLimit),
      gasUsed: BigInt(b.gasUsed),
      baseFeePerGas: b.baseFeePerGas ? BigInt(b.baseFeePerGas) : 0n,
    };
  }

  async gasPrice() {
    return BigInt(await this.send("eth_gasPrice", []));
  }

  async code(address) {
    return this.send("eth_getCode", [address, this.blockTag]);
  }

  async balance(address) {
    return BigInt(await this.send("eth_getBalance", [address, this.blockTag]));
  }

  async nonce(address) {
    return Number(BigInt(await this.send("eth_getTransactionCount", [address, this.blockTag])));
  }

  /**
   * `eth_call`. Returns `{ok, ret}` for a success and `{ok: false, err, data}`
   * for a REVERT - because a revert is an answer here and half this tool's
   * decisions are made from one.
   *
   * 🔴 IT THROWS FOR ANYTHING ELSE, AND THAT IS THE WHOLE POINT. An error that
   * survived {send}'s retries is an endpoint that will not answer, not a
   * contract that refused, and the two must never arrive at a caller wearing the
   * same shape. The first version of this method returned `{ok:false}` for every
   * `RpcError` - including a rate limit - and that single line is what let the
   * deployer walk report zero pads for a deployer that has created three.
   * Callers that want per-launch tolerance catch this and record a PROBLEM,
   * which is what makes the difference visible in the report and in the exit
   * code.
   */
  async call(to, data, from) {
    try {
      const ret = await this.send("eth_call", [from ? {to, data, from} : {to, data}, this.blockTag]);
      return {ok: true, ret};
    } catch (e) {
      if (e instanceof RpcError && isExecutionAnswer(e)) {
        return {ok: false, err: e.message, code: e.code, data: e.data};
      }
      throw e;
    }
  }

  /**
   * `eth_call` at an EXPLICIT height, whatever this transport is pinned to.
   * Same answer/failure rule as {call}.
   *
   * WHY A SECOND FORM. Pricing a quote reads one pool at several heights and
   * requires them to agree (`lib/price.mjs`), so the height is an argument
   * there rather than a property of the run. Everything else keeps {call}.
   */
  async callAt(to, data, blockTag, from) {
    const tag = normalizeBlockTag(blockTag);
    try {
      const ret = await this.send("eth_call", [from ? {to, data, from} : {to, data}, tag]);
      return {ok: true, ret};
    } catch (e) {
      if (e instanceof RpcError && isExecutionAnswer(e)) {
        return {ok: false, err: e.message, code: e.code, data: e.data};
      }
      throw e;
    }
  }

  /** Same rule as {call}: a revert is an answer, an unreachable node is not. */
  async estimateGas(to, data, from, value) {
    try {
      const tx = {to, data, from};
      if (value !== undefined) tx.value = "0x" + BigInt(value).toString(16);
      return {ok: true, gas: BigInt(await this.send("eth_estimateGas", [tx, this.blockTag]))};
    } catch (e) {
      if (e instanceof RpcError && isExecutionAnswer(e)) {
        return {ok: false, err: e.message, code: e.code, data: e.data};
      }
      throw e;
    }
  }

  /**
   * Logs over an arbitrary span, paged to Arc's cap.
   *
   * THE PAGING IS NOT OPTIONAL AND IT IS NOT A CONVENIENCE. A single request
   * spanning more than {MAX_LOG_SPAN} blocks fails with -32614 rather than
   * truncating, so a caller that forgets gets an exception rather than a silent
   * short answer - but only if it asked for a big span. A caller that asks for a
   * span it believes is small and is not gets the exception at 3am. This is the
   * only log reader in the tool.
   */
  async getLogsPaged(filter, fromBlock, toBlock, onPage) {
    const out = [];
    let from = BigInt(fromBlock);
    const to = BigInt(toBlock);
    if (from > to) return out;
    while (from <= to) {
      const end = from + MAX_LOG_SPAN - 1n > to ? to : from + MAX_LOG_SPAN - 1n;
      const page = await this.send("eth_getLogs", [
        {...filter, fromBlock: "0x" + from.toString(16), toBlock: "0x" + end.toString(16)},
      ]);
      for (const l of page) out.push(l);
      if (onPage) onPage(from, end, page.length);
      from = end + 1n;
    }
    return out;
  }
}
