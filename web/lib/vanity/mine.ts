/**
 * CREATE2 vanity mining for Potato Pad launches.
 *
 * No contract change is needed to brand a token's address: both pads already
 * deploy every token with CREATE2 off a caller-supplied salt, so grinding that
 * salt until the predicted address carries our prefix is enough. The chain sees
 * an ordinary launch. {PotatoCurvePad._launch} derives it as:
 *
 *   seed = keccak256(abi.encode(msg.sender, salt))
 *   addr = keccak256(0xff ++ tokenFactory ++ seed ++ initCodeHash)[12:]
 *
 * Note the DOUBLE hash. The pad folds the caller into the salt before CREATE2,
 * so a mined salt is bound to one creator address and cannot be pre-mined,
 * cached, or handed to someone else. `initCodeHash` covers name/symbol/isReward,
 * so it is bound to one exact launch too: every launch mines from scratch.
 *
 * Deployer note: the deployer is the FACTORY, not the pad, and the curve pad
 * picks between two of them (`kind == 2 ? poorTokenFactory : tokenFactory`).
 * Mining against the wrong one still launches fine, it just silently drops the
 * prefix, so callers read the factory off the pad rather than hardcoding it.
 */

import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";

/**
 * The prefix every launch gets.
 *
 * Addresses are hex, so the alphabet is 0-9a-f and the literal word "potato"
 * can never appear in one: p, t and o are not hex digits. `7a70` is the closest
 * legal rendering (7=T, a=A, 7=T, 0=O, i.e. 'TATO).
 *
 * Four hex chars is ~65k expected tries, well under a second of one core, which
 * is what lets this run unconditionally on every launch without a Web Worker.
 * Each extra character costs 16x, so a longer target would need a worker fleet
 * and a visible wait. Do not lengthen this without moving the grind off the
 * main thread.
 *
 * It must also stay above 0x0c: Robinhood WETH is 0x0Bd7D308..., and a token
 * sorting BELOW it flips `tokenIs0` in the pad's pool-seeding and dev-buy paths
 * onto the branch only ~5% of random launches exercise today. Pinning the
 * prefix high keeps every launch on the well-travelled branch.
 */
export const VANITY_BASE = "7a70";

/** A prefix compiled to byte compares, with a half-byte mask for odd lengths. */
type CompiledPrefix = { bytes: Uint8Array; mask: Uint8Array };

function compilePrefix(hex: string): CompiledPrefix {
  if (!/^[0-9a-f]+$/.test(hex)) throw new Error("vanity prefix must be lowercase hex");
  const n = Math.ceil(hex.length / 2);
  const bytes = new Uint8Array(n);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const hi = parseInt(hex[2 * i], 16);
    const loChar = hex[2 * i + 1];
    if (loChar === undefined) {
      bytes[i] = hi << 4;
      mask[i] = 0xf0;
    } else {
      bytes[i] = (hi << 4) | parseInt(loChar, 16);
      mask[i] = 0xff;
    }
  }
  return { bytes, mask };
}

/** Reusable scratch buffers plus the compiled target for one launch. */
export type MineContext = {
  /** abi.encode(creator, salt): 12 zero bytes, the 20-byte creator, 32-byte salt. */
  enc: Uint8Array;
  /** 0xff ++ factory(20) ++ seed(32) ++ initCodeHash(32), the CREATE2 preimage. */
  pre: Uint8Array;
  target: CompiledPrefix;
};

export type MineOptions = {
  /** Launching wallet, i.e. the pad's msg.sender. 0x-prefixed. */
  creator: string;
  /** CREATE2 deployer: the pad's tokenFactory (or poorTokenFactory). 0x-prefixed. */
  factory: string;
  /** tokenFactory.initCodeHash(name, symbol, isReward). 0x-prefixed. */
  initCodeHash: string;
  /** 32 random bytes. Its low 6 bytes are overwritten by the grind counter. */
  saltSeed: Uint8Array;
  /** Lowercase hex prefix to grind for. Defaults to {@link VANITY_BASE}. */
  target?: string;
};

const strip = (h: string) => (h.startsWith("0x") || h.startsWith("0X") ? h.slice(2) : h);

export function createContext(opts: MineOptions): MineContext {
  const creator = hexToBytes(strip(opts.creator).toLowerCase());
  const factory = hexToBytes(strip(opts.factory).toLowerCase());
  const ich = hexToBytes(strip(opts.initCodeHash).toLowerCase());
  if (creator.length !== 20) throw new Error("creator must be 20 bytes");
  if (factory.length !== 20) throw new Error("factory must be 20 bytes");
  if (ich.length !== 32) throw new Error("initCodeHash must be 32 bytes");
  if (opts.saltSeed.length !== 32) throw new Error("saltSeed must be 32 bytes");

  // abi.encode(address,bytes32) left-pads the address to a full word.
  const enc = new Uint8Array(64);
  enc.set(creator, 12);
  enc.set(opts.saltSeed, 32);

  const pre = new Uint8Array(85);
  pre[0] = 0xff;
  pre.set(factory, 1);
  pre.set(ich, 53);

  return { enc, pre, target: compilePrefix(opts.target ?? VANITY_BASE) };
}

/**
 * Write the grind counter into the salt's low 6 bytes (big-endian).
 *
 * 48 bits is 2.8e14 salts, far past anything a browser can chew through, and it
 * keeps the arithmetic inside Number range so the hot loop never touches BigInt.
 * The other 26 bytes stay at their random seed, so two runs sharing a counter
 * range still search disjoint salt space.
 */
function writeCounter(enc: Uint8Array, n: number): void {
  const hi = Math.floor(n / 0x100000000);
  const lo = n >>> 0;
  enc[58] = (hi >>> 8) & 0xff;
  enc[59] = hi & 0xff;
  enc[60] = (lo >>> 24) & 0xff;
  enc[61] = (lo >>> 16) & 0xff;
  enc[62] = (lo >>> 8) & 0xff;
  enc[63] = lo & 0xff;
}

export type Hit = {
  /** The 32-byte salt to pass to createToken / createRewardToken. */
  salt: Uint8Array;
  /** The 20-byte address that salt lands on. */
  address: Uint8Array;
};

export type ChunkResult = {
  hit: Hit | null;
  /** Counter value to resume from. */
  next: number;
  /** Salts actually tried, which is short of `count` when a hit cut the chunk. */
  tried: number;
};

/**
 * Grind up to `count` salts from counter `from`, stopping at the first address
 * that carries the target prefix.
 *
 * Chunked rather than run to completion so the caller can yield to the browser
 * between calls: the whole grind is under a second of CPU, but spending it in
 * one blocking call would drop frames on the create form.
 */
export function mineChunk(ctx: MineContext, from: number, count: number): ChunkResult {
  const { enc, pre, target } = ctx;
  const bytes = target.bytes;
  const mask = target.mask;
  const n = bytes.length;

  for (let i = 0; i < count; i++) {
    writeCounter(enc, from + i);
    pre.set(keccak_256(enc), 21);
    const hash = keccak_256(pre);

    // The address is hash[12:32], so the compare only touches its first byte or
    // two and rejects ~99.998% of candidates before anything is allocated.
    let matched = true;
    for (let b = 0; b < n; b++) {
      if ((hash[12 + b] & mask[b]) !== bytes[b]) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;

    return {
      hit: { salt: enc.slice(32, 64), address: hash.slice(12, 32) },
      next: from + i + 1,
      tried: i + 1,
    };
  }
  return { hit: null, next: from + count, tried: count };
}

export const toHex = (b: Uint8Array): `0x${string}` => `0x${bytesToHex(b)}`;
