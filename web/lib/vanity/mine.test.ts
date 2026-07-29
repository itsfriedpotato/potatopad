import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeAbiParameters, getCreate2Address, keccak256, type Hex } from "viem";
import { createContext, mineChunk, toHex, VANITY_BASE, type Hit } from "./mine";

// Stand-ins for a real launch. Values are arbitrary but fixed, so a regression
// in the derivation shows up as a hard mismatch rather than a flaky run.
const CREATOR = "0xd3358b1F39A6a71911c6e33717D185F99d43e80d" as const;
const FACTORY = "0x713fA9c01E9605F45a46284AbE848A32Ae7917fc" as const;
const INIT_CODE_HASH = keccak256("0xdeadbeefcafef00dba5eba11");

/**
 * The address PotatoCurvePad._launch lands on, rebuilt with viem rather than the
 * miner's own hashing. This is the point of the test: the grind is only worth
 * anything if a second implementation of the pad's spec agrees on the address.
 *
 *   seed = keccak256(abi.encode(msg.sender, salt))
 *   addr = keccak256(0xff ++ tokenFactory ++ seed ++ initCodeHash)[12:]
 */
function padAddress(creator: Hex, salt: Hex, factory: Hex, initCodeHash: Hex): string {
  const seed = keccak256(
    encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [creator, salt]),
  );
  return getCreate2Address({ from: factory, salt: seed, bytecodeHash: initCodeHash }).toLowerCase();
}

/** Grind until a hit lands, the way the hook drives it chunk by chunk. */
function mine(target: string, seedByte: number, maxTries = 20_000_000): Hit {
  const ctx = createContext({
    creator: CREATOR,
    factory: FACTORY,
    initCodeHash: INIT_CODE_HASH,
    saltSeed: new Uint8Array(32).fill(seedByte),
    target,
  });
  let cursor = 0;
  while (cursor < maxTries) {
    const result = mineChunk(ctx, cursor, 100_000);
    cursor = result.next;
    if (result.hit) return result.hit;
  }
  throw new Error(`no hit for ${target} within ${maxTries} tries`);
}

describe("VANITY_BASE", () => {
  it("only uses hex digits, because addresses have no other alphabet", () => {
    // This is why "potato" and "p0tat0" are impossible rather than merely
    // expensive: p, t and o are not hex digits, at any position, on any chain.
    assert.match(VANITY_BASE, /^[0-9a-f]+$/);
  });

  it("stays short enough to grind on the main thread", () => {
    // Each extra hex char is 16x the work. Past 4 chars the grind stops fitting
    // in the sub-second budget the create form assumes.
    assert.ok(VANITY_BASE.length <= 4);
  });

  it("sorts above Robinhood WETH (0x0Bd7...), keeping tokenIs0 on its usual branch", () => {
    // A token below WETH flips the pad's token0/token1 branch in pool seeding and
    // dev buys. Fixing the prefix makes that choice permanent, so it must land on
    // the side ~95% of random launches already take.
    assert.ok(parseInt(VANITY_BASE.slice(0, 4).padEnd(4, "0"), 16) > 0x0bd7);
  });
});

describe("mineChunk", () => {
  it("produces a salt whose address viem agrees on", () => {
    const hit = mine(VANITY_BASE, 0x11);
    const expected = padAddress(CREATOR, toHex(hit.salt), FACTORY, INIT_CODE_HASH);
    assert.equal(toHex(hit.address), expected);
  });

  it("lands the prefix", () => {
    const hit = mine(VANITY_BASE, 0x22);
    assert.ok(toHex(hit.address).startsWith(`0x${VANITY_BASE}`));
  });

  it("honours an odd-length target, where the last hex char is a half byte", () => {
    const target = `${VANITY_BASE}e`;
    const hit = mine(target, 0x33);
    assert.ok(toHex(hit.address).startsWith(`0x${target}`));
    assert.equal(toHex(hit.address), padAddress(CREATOR, toHex(hit.salt), FACTORY, INIT_CODE_HASH));
  });

  it("returns distinct salts from distinct seeds", () => {
    assert.notEqual(toHex(mine(VANITY_BASE, 0x44).salt), toHex(mine(VANITY_BASE, 0x55).salt));
  });

  it("reports how far it walked so the next chunk resumes without re-grinding", () => {
    const ctx = createContext({
      creator: CREATOR,
      factory: FACTORY,
      initCodeHash: INIT_CODE_HASH,
      saltSeed: new Uint8Array(32).fill(0x66),
      // 6 hex chars: ~16.7M expected tries, so 1k is a guaranteed miss.
      target: "abcdef",
    });
    const miss = mineChunk(ctx, 0, 1_000);
    assert.equal(miss.hit, null);
    assert.equal(miss.next, 1_000);
    assert.equal(miss.tried, 1_000);
  });

  it("rejects malformed inputs rather than mining against garbage", () => {
    const seed = new Uint8Array(32);
    const ok = { creator: CREATOR, factory: FACTORY, initCodeHash: INIT_CODE_HASH, saltSeed: seed };
    assert.throws(() => createContext({ ...ok, creator: "0x00" }));
    assert.throws(() => createContext({ ...ok, initCodeHash: "0xbeef" }));
    assert.throws(() => createContext({ ...ok, saltSeed: new Uint8Array(16) }));
    assert.throws(() => createContext({ ...ok, target: "potato" }));
  });
});
