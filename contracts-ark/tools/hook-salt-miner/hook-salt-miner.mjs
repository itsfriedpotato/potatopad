/**
 * The off-chain hook-salt miner for the ArgusPad hooked v4 line.
 *
 * `ArgusV4HookedPortal.launch()` takes `hookSalt` as a caller-supplied
 * parameter and NOTHING LAUNCHES WITHOUT A MINED ONE. This module is the
 * reference derivation. `HOOK_SALT_MINING.md` is the specification; this is the
 * implementation, and `HookSaltMinerCrossCheck.t.sol` is the proof that the two
 * agree with the Portal on a real Arc fork.
 *
 * -------------------------------------------------------------------------
 * NO DEPENDENCIES, AND NO `node:` IMPORTS IN THIS FILE
 * -------------------------------------------------------------------------
 * A front end loads this file unchanged, in a browser or in a Web Worker. It
 * uses Uint8Array and DataView and nothing else. `keccak256.mjs` beside it has
 * the same property.
 *
 * If you would rather use the hash function your app already ships - viem's
 * `keccak256`, ethers' `keccak256`, `@noble/hashes/sha3`'s `keccak_256` - pass
 * it as `opts.keccak256`. It must take a Uint8Array and return a 32-byte
 * Uint8Array. 🔴 IT MUST BE KECCAK-256 AND NOT SHA3-256. They differ only in
 * one pad byte and a wrong one produces a plausible hash, a salt the Portal
 * refuses, and an error message that cannot tell you why. `selftest.mjs` has
 * the positive control.
 *
 * -------------------------------------------------------------------------
 * THE DERIVATION, WHICH IS READ OFF THE CONTRACT AND NOT OFF A BRIEF
 * -------------------------------------------------------------------------
 * From `src/ArgusV4HookedPortal.sol`:
 *
 *   _splitterSalt   :1146  keccak256(abi.encode(creator, tokenSalt, SPLITTER_SALT_DOMAIN))
 *   predictSplitter :1010  Clones.predictDeterministicAddress(splitterImpl, ^, portal)
 *   _hookInitCode   :1098  ArgusV4TaxHook.creationCode ++ abi.encode(
 *                            poolManager, portal, splitter, quoteAsset,
 *                            POOL_FEE, TICK_SPACING, taxBps)
 *   hookInitCodeHash: 998  keccak256(^)
 *   _hookCreate2Salt:1112  keccak256(abi.encode(creator, hookSalt))
 *   _create2Address :1120  keccak256(0xff ++ portal ++ ^ ++ initCodeHash)[12:]
 *   the target      : 795  (uint160(hook) & ALL_MASK) == REQUIRED
 *
 * and from `src/ArgusV4TaxHook.sol:72`:
 *
 *   ALL_MASK  = (1 << 14) - 1        = 0x3FFF
 *   REQUIRED  = 1<<13 | 1<<6 | 1<<2  = 0x2044
 *
 * 🔴 THE MINER DOES NOT REBUILD THE INIT CODE, AND THAT IS DELIBERATE. Only the
 * last two lines are computed here. `initCodeHash` is ASKED FOR, by calling
 * `hookInitCodeHash(predictSplitter(creator, tokenSalt), taxBps)` on the Portal.
 * The Portal's own natspec at :985 says why: a miner that reconstructed the
 * hook's constructor arguments would be mining against its own copy of them and
 * would produce a salt the Portal rejects for a reason no error message could
 * explain. Every constructor argument except the splitter is Portal state a
 * front end would otherwise have to mirror.
 *
 * -------------------------------------------------------------------------
 * 🔴 WHY THE SALT WRAPS msg.sender, WHICH A FRONT END MUST NOT UNDO
 * -------------------------------------------------------------------------
 * `_hookCreate2Salt` mixes the CALLER into the salt the Portal actually uses.
 * From the Portal's H-1: a raw caller salt is visible in the mempool, and
 * CREATE2 to an occupied address fails. An observer watching a pending launch
 * could deploy the identical hook at the identical address first and every retry
 * would fail identically. Mixing in the creator moves an attacker's hook
 * somewhere else, so a salt lifted out of the mempool is worthless against
 * anyone but the wallet that mined it.
 *
 * The consequence for a front end is the thing most likely to be got wrong:
 * A MINED SALT IS PER (caller, tokenSalt, taxBps) AND CANNOT BE CACHED ACROSS
 * ANY OF THEM. See {@link mineHookSalt}'s docblock and §5 of the report.
 */
import {keccak256 as builtinKeccak256, low16OfAddress} from "./keccak256.mjs";

/** `ArgusV4HookFlags.ALL_MASK` - the low 14 bits, read from the contract. */
export const ALL_MASK = (1 << 14) - 1; // 0x3FFF

/** `ArgusV4HookFlags.REQUIRED` - BEFORE_INITIALIZE | AFTER_SWAP | AFTER_SWAP_RETURNS_DELTA. */
export const REQUIRED = (1 << 13) | (1 << 6) | (1 << 2); // 0x2044

// ------------------------------------------------------------------ hex --

const HEX = [];
for (let i = 0; i < 256; i++) HEX.push(i.toString(16).padStart(2, "0"));

/** @param {Uint8Array} bytes @returns {string} 0x-prefixed lowercase hex */
export function bytesToHex(bytes) {
  let s = "0x";
  for (let i = 0; i < bytes.length; i++) s += HEX[bytes[i]];
  return s;
}

/**
 * Parse 0x-prefixed hex. Refuses an odd length and refuses a non-hex character
 * rather than silently producing NaN bytes, which is how a mistyped address
 * becomes a mined salt for the wrong caller.
 *
 * @param {string} hex @returns {Uint8Array}
 */
export function hexToBytes(hex) {
  if (typeof hex !== "string") throw new TypeError(`expected a hex string, got ${typeof hex}`);
  const s = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (s.length % 2 !== 0) throw new Error(`hex string has an odd length: ${hex}`);
  if (s.length !== 0 && !/^[0-9a-fA-F]+$/.test(s)) throw new Error(`not hex: ${hex}`);
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(2 * i, 2), 16);
  return out;
}

/** Parse a 20-byte address. Case-insensitive; no EIP-55 checksum is enforced. */
export function toAddressBytes(v) {
  const b = v instanceof Uint8Array ? v : hexToBytes(v);
  if (b.length !== 20) throw new Error(`expected a 20-byte address, got ${b.length} bytes`);
  return b;
}

/** Parse a 32-byte word. */
export function toBytes32(v) {
  const b = v instanceof Uint8Array ? v : hexToBytes(v);
  if (b.length !== 32) throw new Error(`expected 32 bytes, got ${b.length} bytes`);
  return b;
}

// ----------------------------------------------------------- derivation --

/**
 * `abi.encode(address, bytes32)` - 64 bytes, the address left-padded into its
 * own word. This is the preimage of `_hookCreate2Salt`.
 */
export function abiEncodeAddressBytes32(addr20, word32) {
  const out = new Uint8Array(64);
  out.set(addr20, 12);
  out.set(word32, 32);
  return out;
}

/**
 * `ArgusV4HookedPortal.hookCreate2Salt(creator, hookSalt)`.
 *
 * The Portal exposes this as a `public pure` view, so a front end can and
 * should check this function against it once. It is reimplemented here only
 * because the mining loop runs it 16,384 times.
 */
export function hookCreate2Salt(creator, hookSalt, opts = {}) {
  const k = opts.keccak256 ?? builtinKeccak256;
  return k(abiEncodeAddressBytes32(toAddressBytes(creator), toBytes32(hookSalt)));
}

/**
 * CREATE2: `keccak256(0xff ++ deployer ++ salt ++ initCodeHash)`, low 20 bytes.
 * @returns {string} a 0x-prefixed lowercase address
 */
export function create2Address(deployer, salt, initCodeHash, opts = {}) {
  const k = opts.keccak256 ?? builtinKeccak256;
  const pre = new Uint8Array(85);
  pre[0] = 0xff;
  pre.set(toAddressBytes(deployer), 1);
  pre.set(toBytes32(salt), 21);
  pre.set(toBytes32(initCodeHash), 53);
  return "0x" + bytesToHex(k(pre)).slice(26);
}

/**
 * The whole chain, for ONE candidate: what `predictHook` would return.
 *
 * @returns {{hook: string, mask: number, valid: boolean}}
 */
export function predictHookAddress({portal, creator, hookSalt, initCodeHash}, opts = {}) {
  const c2 = hookCreate2Salt(creator, hookSalt, opts);
  const hook = create2Address(portal, c2, initCodeHash, opts);
  const mask = parseInt(hook.slice(-4), 16) & ALL_MASK;
  return {hook, mask, valid: mask === REQUIRED};
}

// --------------------------------------------------------------- mining --

/**
 * Random 32-byte entropy, from the platform CSPRNG. Present in Node 19+ and in
 * every browser; `crypto.getRandomValues` is the only global this module
 * touches, and only when the caller does not pin a `start`.
 */
function randomBytes32() {
  const b = new Uint8Array(32);
  if (typeof globalThis.crypto?.getRandomValues !== "function") {
    throw new Error(
      "no crypto.getRandomValues in this runtime - pass opts.start to mine from a pinned salt",
    );
  }
  globalThis.crypto.getRandomValues(b);
  return b;
}

/**
 * Mine a `hookSalt` such that the hook the Portal would CREATE2 carries exactly
 * `REQUIRED` in its low 14 bits.
 *
 * -----------------------------------------------------------------------
 * 🔴 THE RESULT IS BOUND TO (caller, tokenSalt, taxBps) AND TO THIS PORTAL
 * -----------------------------------------------------------------------
 * A cached salt is a reverted launch. Each input enters the derivation by a
 * different route and each is a real way to get this wrong:
 *
 *   caller     enters `keccak256(abi.encode(creator, hookSalt))`, so the same
 *              salt from a different wallet lands on a different address.
 *   tokenSalt  fixes the SPLITTER's clone address, which is a constructor
 *              argument inside the init code, so it moves `initCodeHash`.
 *   taxBps     is also inside the init code, for the same reason.
 *   portal     is the CREATE2 deployer.
 *
 * `HOOK_SALT_MINING.md` §4 proves each of the four on a fork.
 *
 * -----------------------------------------------------------------------
 * COST
 * -----------------------------------------------------------------------
 * The target is an EXACT 14-bit value, so each try succeeds with probability
 * 2**-14 independently of which bits are set: mean 16,384 tries, and the tail
 * is geometric and unbounded. Measured on this machine over 500 mines: mean
 * 16,213, median 11,167, worst 96,443 - see §6. Budget for the worst case, not
 * the mean, and never block a UI thread on it.
 *
 * @param {object} args
 * @param {string} args.portal        the ArgusV4HookedPortal address
 * @param {string} args.creator       the wallet that will send `launch()`
 * @param {string} args.initCodeHash  from `hookInitCodeHash(predictSplitter(creator, tokenSalt), taxBps)`
 * @param {object} [opts]
 * @param {Uint8Array|string} [opts.start]  pin the search origin (reproducible runs)
 * @param {number} [opts.maxTries]    give up after this many (default 2_000_000)
 * @param {number} [opts.required]    override the target (only the deliberate-break prover does)
 * @param {number} [opts.allMask]     override the mask (only the deliberate-break prover does)
 * @param {function} [opts.keccak256] your own Keccak-256
 * @param {function} [opts.onProgress] called every `opts.progressEvery` tries with {tries}
 * @param {number} [opts.progressEvery] default 4096
 * @param {function} [opts.wrapSalt]  override how the caller is mixed in. ONLY the
 *                                    deliberate-break prover passes this; a front
 *                                    end that "simplifies" it reintroduces the
 *                                    front-running the wrap exists to prevent.
 * @returns {{hookSalt: string, hook: string, mask: number, tries: number, ms: number}}
 */
export function mineHookSalt(args, opts = {}) {
  const {portal, creator, initCodeHash} = args;
  const k = opts.keccak256 ?? builtinKeccak256;
  const required = opts.required ?? REQUIRED;
  const allMask = opts.allMask ?? ALL_MASK;
  const maxTries = opts.maxTries ?? 2_000_000;
  const progressEvery = opts.progressEvery ?? 4096;
  const onProgress = opts.onProgress;
  const wrapSalt = opts.wrapSalt ?? null;

  const portalBytes = toAddressBytes(portal);
  const creatorBytes = toAddressBytes(creator);
  const initHashBytes = toBytes32(initCodeHash);

  // Search origin. Random by default so two runs do not return the same salt,
  // pinned when the caller wants a reproducible one.
  const origin = opts.start === undefined ? randomBytes32() : toBytes32(opts.start);

  // Two fixed-size scratch buffers, reused. The counter lives in the LAST 8
  // bytes of the candidate salt, so an iteration rewrites 8 bytes rather than
  // rebuilding 64 + 85. Nothing is allocated in the loop except the two digests.
  const saltPre = abiEncodeAddressBytes32(creatorBytes, origin); // 64 bytes
  const c2Pre = new Uint8Array(85);
  c2Pre[0] = 0xff;
  c2Pre.set(portalBytes, 1);
  c2Pre.set(initHashBytes, 53);

  const saltView = new DataView(saltPre.buffer, saltPre.byteOffset, saltPre.byteLength);
  // The candidate salt occupies bytes 32..63 of `saltPre`; its low 8 bytes are
  // at 56..63. Start from whatever the origin already had there and count up,
  // wrapping naturally in 64 bits.
  let counter = saltView.getBigUint64(56);

  const t0 = Date.now();
  for (let tries = 1; tries <= maxTries; tries++) {
    saltView.setBigUint64(56, counter & 0xffffffffffffffffn);

    let c2;
    if (wrapSalt === null) {
      c2 = k(saltPre);
    } else {
      c2 = wrapSalt(saltPre.subarray(32, 64), creatorBytes, k);
    }
    c2Pre.set(c2, 21);
    const digest = k(c2Pre);

    if ((low16OfAddress(digest) & allMask) === required) {
      const hookSalt = bytesToHex(saltPre.subarray(32, 64));
      const hook = "0x" + bytesToHex(digest).slice(26);
      return {
        hookSalt,
        hook,
        mask: low16OfAddress(digest) & ALL_MASK,
        tries,
        ms: Date.now() - t0,
      };
    }

    counter = (counter + 1n) & 0xffffffffffffffffn;
    if (onProgress !== undefined && tries % progressEvery === 0) {
      onProgress({tries, ms: Date.now() - t0});
    }
  }
  throw new Error(
    `no hook salt found in ${maxTries} tries - at p = 2**-14 that is a ${maxTries / 16384}x ` +
      `mean run and almost certainly means the derivation inputs are wrong, not bad luck`,
  );
}

// ------------------------------------------------------------ diagnosis --

/**
 * Why the Portal would refuse this salt, as a name a UI can put in front of a
 * user.
 *
 * -----------------------------------------------------------------------
 * 🔴 THIS EXISTS BECAUSE THE CHAIN CANNOT ANSWER THE QUESTION
 * -----------------------------------------------------------------------
 * All four ways of getting a hook salt wrong revert with the SAME bare
 * `HookDeployFailed()` - no arguments, nothing about which input was wrong.
 * The hook's own constructor checks its address first and refuses to exist, so
 * the CREATE2 returns zero before the Portal's own `HookSaltInvalid(produced,
 * mask)` - the one error that DOES carry detail - is ever reached. The Portal
 * says as much at :1085: with the shipped hook that refusal has n = 0.
 * `HookSaltMinerCrossCheck.t.sol:test_I` measures it.
 *
 * So the explanation has to be computed off chain, from what the front end
 * recorded WHEN IT MINED against what it is about to send now.
 *
 * @param {object} now      {portal, creator, tokenSalt, taxBps, initCodeHash, hookSalt}
 * @param {object} minedFor the same five fields, as recorded at mining time
 * @returns {{code: string, message: string}}
 */
export function diagnose(now, minedFor, opts = {}) {
  const eq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

  if (!now.hookSalt) {
    return {
      code: "SALT_MISSING",
      message: "No hook salt has been mined for this launch yet. Mine one before sending.",
    };
  }
  if (!minedFor) {
    return {
      code: "PROVENANCE_MISSING",
      message:
        "A hook salt was supplied with no record of what it was mined for, so it cannot be " +
        "checked. Mine again rather than sending it.",
    };
  }
  if (!eq(now.portal, minedFor.portal)) {
    return {
      code: "PORTAL_CHANGED",
      message:
        "This salt was mined against a different Portal address. The Portal is the CREATE2 " +
        "deployer, so the hook would land somewhere else. Mine again.",
    };
  }
  if (!eq(now.creator, minedFor.creator)) {
    return {
      code: "CALLER_CHANGED",
      message:
        "This salt was mined for a different wallet. The Portal mixes msg.sender into the " +
        "CREATE2 salt, so salts are not portable between wallets - that is deliberate, it is " +
        "what stops someone front-running your launch. Mine again for the connected wallet.",
    };
  }
  if (!eq(now.tokenSalt, minedFor.tokenSalt)) {
    return {
      code: "TOKEN_SALT_CHANGED",
      message:
        "This salt was mined for a different token salt. The token salt fixes the splitter's " +
        "address, which is baked into the hook's constructor arguments. Mine again.",
    };
  }
  if (Number(now.taxBps) !== Number(minedFor.taxBps)) {
    return {
      code: "TAX_BPS_CHANGED",
      message:
        "The tax was changed after this salt was mined. taxBps is a hook constructor argument, " +
        "so it changes the address being mined for. Mine again.",
    };
  }
  if (!eq(now.initCodeHash, minedFor.initCodeHash)) {
    return {
      code: "INIT_CODE_HASH_CHANGED",
      message:
        "The Portal now reports a different hook init code hash for the same inputs. The Portal " +
        "or its splitter implementation has been redeployed. Re-read hookInitCodeHash and mine " +
        "again.",
    };
  }

  const {valid, hook, mask} = predictHookAddress(
    {
      portal: now.portal,
      creator: now.creator,
      hookSalt: now.hookSalt,
      initCodeHash: now.initCodeHash,
    },
    opts,
  );
  if (!valid) {
    return {
      code: "SALT_OFF_TARGET",
      message:
        `Every input matches what this salt was mined for, and the address it produces (${hook}) ` +
        `still carries 0x${mask.toString(16)} rather than 0x${REQUIRED.toString(16)}. That is not ` +
        "a user error - the miner and the Portal have diverged. Do not send this transaction.",
    };
  }
  return {code: "OK", message: `On target: the hook will deploy at ${hook}.`};
}
