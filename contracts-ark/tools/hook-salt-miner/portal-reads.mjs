/**
 * The three reads a miner needs, over plain JSON-RPC `eth_call`.
 *
 * Uses `fetch` and nothing else, so it runs unchanged in Node 18+ and in a
 * browser. A front end that already has viem or ethers should use its own
 * contract instance instead - these functions exist so the CLI has no
 * dependency and so the encoding is written down somewhere a reader can check
 * against `cast`.
 *
 * Selectors are computed from the signature with this repository's own
 * keccak256 and then asserted against literals `cast sig` produced, so a broken
 * hash cannot silently produce a call to some other function.
 */
import {keccak256} from "./keccak256.mjs";
import {bytesToHex, hexToBytes, toAddressBytes, toBytes32} from "./hook-salt-miner.mjs";

const utf8 = (s) => new TextEncoder().encode(s);
const sig = (s) => bytesToHex(keccak256(utf8(s))).slice(0, 10);

/** The miner-facing views on `ArgusV4HookedPortal` (#3 to #5) and `ArgusV4Portal6`. */
export const SELECTORS = {
  predictSplitter: sig("predictSplitter(address,bytes32)"),
  hookInitCodeHash: sig("hookInitCodeHash(address,uint16,uint16)"),
  predictHook: sig("predictHook(address,bytes32,bytes32,uint16,uint16)"),
  hookCreate2Salt: sig("hookCreate2Salt(address,bytes32)"),
  // 🔴 PORTAL #6 TAKES THE QUOTE, BECAUSE ITS HOOK'S INIT CODE CARRIES IT.
  // #5 wrote the quote its constructor pinned into every hook's init code; #6
  // names the quote per launch, so the two views that build or hash that init
  // code take it as one more argument. New signatures, new selectors: the
  // three-argument hash does not exist on #6 and the four-argument one does not
  // exist on #5, so asking the wrong Portal REVERTS rather than answering for a
  // hook that launch would never deploy. `predictSplitter` and
  // `hookCreate2Salt` are the same on both.
  hookInitCodeHashQuoted: sig("hookInitCodeHash(address,uint16,uint16,address)"),
  predictHookQuoted: sig("predictHook(address,bytes32,bytes32,uint16,uint16,address)"),
};

// Pinned from `cast sig` on 2026-09-06, and the two quoted ones from forge's
// `methodIdentifiers` for ArgusV4Portal6 at 763b8fd. If keccak256 is wrong
// these disagree and the module refuses to load, rather than calling an
// unrelated function whose return value happens to decode.
const PINNED = {
  predictSplitter: "0x249f9fe0",
  hookInitCodeHash: "0x806848b4",
  predictHook: "0x5ade5a25",
  hookCreate2Salt: "0x170b292d",
  hookInitCodeHashQuoted: "0x73c84451",
  predictHookQuoted: "0x3ae04f1d",
};
for (const [name, want] of Object.entries(PINNED)) {
  if (SELECTORS[name] !== want) {
    throw new Error(
      `selector for ${name} is ${SELECTORS[name]}, pinned as ${want} - keccak256 is wrong`,
    );
  }
}

const word = (bytes) => {
  const w = new Uint8Array(32);
  w.set(bytes, 32 - bytes.length);
  return w;
};
const uintWord = (n) => {
  const w = new Uint8Array(32);
  let v = BigInt(n);
  for (let i = 31; i >= 0 && v > 0n; i--) {
    w[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return w;
};
const cat = (...parts) => {
  const len = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

let nextId = 1;

/**
 * 🔴 REFUSE SHORT RETURN DATA RATHER THAN SLICING IT.
 *
 * `eth_call` to an address with NO CODE returns `0x` and does NOT revert. Every
 * decoder below is a fixed-offset slice, so without this check a call to a
 * mistyped Portal address returns the zero address as a "splitter", the zero
 * word as an "init code hash", and a mine against them succeeds - producing a
 * salt for a contract that does not exist. `prove-portal-reads.mjs` §D
 * measured the `0x` and this is the response to it.
 *
 * @param {string} ret hex return data
 * @param {number} words how many 32-byte words the function returns
 * @param {string} fn for the message
 */
function requireWords(ret, words, fn) {
  const bytes = (ret.length - 2) / 2;
  if (bytes < 32 * words) {
    throw new Error(
      `${fn} returned ${bytes} bytes, expected at least ${32 * words}. ` +
        (bytes === 0
          ? "An empty return means there is NO CONTRACT at that address - check the Portal address and the chain."
          : "The address has code but it is not this Portal."),
    );
  }
}

/** One `eth_call`. Throws on an RPC error or on a reverted call. */
export async function ethCall(rpcUrl, to, data, blockTag = "latest") {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: nextId++,
      method: "eth_call",
      params: [{to, data}, blockTag],
    }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status} ${res.statusText}`);
  const body = await res.json();
  if (body.error) throw new Error(`RPC error ${body.error.code}: ${body.error.message}`);
  if (typeof body.result !== "string") throw new Error(`RPC returned no result: ${JSON.stringify(body)}`);
  return body.result;
}

/** `predictSplitter(creator, tokenSalt)` */
export async function predictSplitter(rpcUrl, portal, creator, tokenSalt, blockTag) {
  const data =
    SELECTORS.predictSplitter +
    bytesToHex(cat(word(toAddressBytes(creator)), toBytes32(tokenSalt))).slice(2);
  const r = await ethCall(rpcUrl, portal, data, blockTag);
  requireWords(r, 1, "predictSplitter");
  return "0x" + r.slice(2).slice(24, 64);
}

/**
 * `hookInitCodeHash(splitter, buyTaxBps, sellTaxBps)`
 *
 * BOTH LEGS, and both are load-bearing. The buy and sell rates are separate
 * immutables on the hook, so both enter its creation code and therefore its
 * ADDRESS. Mining against one rate and launching with another produces a salt
 * the Portal refuses, and the only symptom on chain is a bare
 * `HookDeployFailed()` with nothing to say which of the inputs moved.
 */
export async function hookInitCodeHash(rpcUrl, portal, splitter, buyTaxBps, sellTaxBps, blockTag) {
  const data =
    SELECTORS.hookInitCodeHash +
    bytesToHex(
      cat(word(toAddressBytes(splitter)), uintWord(buyTaxBps), uintWord(sellTaxBps)),
    ).slice(2);
  const r = await ethCall(rpcUrl, portal, data, blockTag);
  requireWords(r, 1, "hookInitCodeHash");
  return "0x" + r.slice(2, 66);
}

/** `predictHook(creator, tokenSalt, hookSalt, buyTaxBps, sellTaxBps)` -> {hook, mask, valid} */
export async function predictHook(
  rpcUrl,
  portal,
  creator,
  tokenSalt,
  hookSalt,
  buyTaxBps,
  sellTaxBps,
  blockTag,
) {
  const data =
    SELECTORS.predictHook +
    bytesToHex(
      cat(
        word(toAddressBytes(creator)),
        toBytes32(tokenSalt),
        toBytes32(hookSalt),
        uintWord(buyTaxBps),
        uintWord(sellTaxBps),
      ),
    ).slice(2);
  const r = await ethCall(rpcUrl, portal, data, blockTag);
  requireWords(r, 3, "predictHook");
  const b = r.slice(2);
  return {
    hook: "0x" + b.slice(24, 64),
    mask: Number(BigInt("0x" + b.slice(64, 128))),
    valid: BigInt("0x" + b.slice(128, 192)) === 1n,
  };
}

/**
 * `hookInitCodeHash(splitter, buyTaxBps, sellTaxBps, quote)`, Portal #6.
 *
 * THE QUOTE IS A THIRD LOAD-BEARING INPUT. It is a constructor argument of the
 * hook, so it is in the init code and therefore in the address: a salt mined
 * for one quote is a salt for a different hook under any other. Pass the exact
 * `quoteAsset` the launch will send.
 */
export async function hookInitCodeHashQuoted(
  rpcUrl,
  portal,
  splitter,
  buyTaxBps,
  sellTaxBps,
  quote,
  blockTag,
) {
  const data =
    SELECTORS.hookInitCodeHashQuoted +
    bytesToHex(
      cat(
        word(toAddressBytes(splitter)),
        uintWord(buyTaxBps),
        uintWord(sellTaxBps),
        word(toAddressBytes(quote)),
      ),
    ).slice(2);
  const r = await ethCall(rpcUrl, portal, data, blockTag);
  requireWords(r, 1, "hookInitCodeHash");
  return "0x" + r.slice(2, 66);
}

/** `predictHook(creator, tokenSalt, hookSalt, buyTaxBps, sellTaxBps, quote)` -> {hook, mask, valid}, Portal #6 */
export async function predictHookQuoted(
  rpcUrl,
  portal,
  creator,
  tokenSalt,
  hookSalt,
  buyTaxBps,
  sellTaxBps,
  quote,
  blockTag,
) {
  const data =
    SELECTORS.predictHookQuoted +
    bytesToHex(
      cat(
        word(toAddressBytes(creator)),
        toBytes32(tokenSalt),
        toBytes32(hookSalt),
        uintWord(buyTaxBps),
        uintWord(sellTaxBps),
        word(toAddressBytes(quote)),
      ),
    ).slice(2);
  const r = await ethCall(rpcUrl, portal, data, blockTag);
  requireWords(r, 3, "predictHook");
  const b = r.slice(2);
  return {
    hook: "0x" + b.slice(24, 64),
    mask: Number(BigInt("0x" + b.slice(64, 128))),
    valid: BigInt("0x" + b.slice(128, 192)) === 1n,
  };
}

/**
 * Everything a mine needs, in the order the Portal's natspec at :985 gives it.
 * @returns {{splitter: string, initCodeHash: string}}
 */
export async function readMiningInputs(
  rpcUrl,
  portal,
  creator,
  tokenSalt,
  buyTaxBps,
  sellTaxBps,
  blockTag,
) {
  const splitter = await predictSplitter(rpcUrl, portal, creator, tokenSalt, blockTag);
  const initCodeHash =
    await hookInitCodeHash(rpcUrl, portal, splitter, buyTaxBps, sellTaxBps, blockTag);
  return {splitter, initCodeHash};
}

/**
 * {@link readMiningInputs} for Portal #6: the same two reads in the same
 * order, with the hash asked for the launch's quote.
 * @returns {{splitter: string, initCodeHash: string}}
 */
export async function readMiningInputsQuoted(
  rpcUrl,
  portal,
  creator,
  tokenSalt,
  buyTaxBps,
  sellTaxBps,
  quote,
  blockTag,
) {
  const splitter = await predictSplitter(rpcUrl, portal, creator, tokenSalt, blockTag);
  const initCodeHash = await hookInitCodeHashQuoted(
    rpcUrl,
    portal,
    splitter,
    buyTaxBps,
    sellTaxBps,
    quote,
    blockTag,
  );
  return {splitter, initCodeHash};
}
