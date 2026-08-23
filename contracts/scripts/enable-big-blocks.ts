import { ethers } from "hardhat";

/**
 * Turns on HyperEVM big blocks for the deployer.
 *
 * Why this exists: creating a HyperSwap pool costs ~4.62M gas and HyperEVM's
 * ordinary ("small") blocks cap at 3M, so a stock.fun launch — and three of the
 * four deploy transactions — can never be *included* in one. Big blocks hold
 * 30M but arrive only every 61 blocks (~60s), and eligibility is not something a
 * transaction can ask for. It is a per-address flag living on HyperCore, the L1
 * side, toggled by a signed action rather than by an EVM call.
 *
 * So this does not touch the EVM at all. It signs the L1 action
 * `{"type":"evmUserModify","usingBigBlocks":true}` and posts it to Hyperliquid's
 * exchange endpoint.
 *
 * ## Signing, which is not standard EIP-712
 *
 * Hyperliquid hashes the msgpack encoding of the action, appends the nonce and a
 * vault byte, and only then signs that digest inside an `Agent` struct. Two
 * consequences worth knowing before debugging a rejection:
 *
 *   - The msgpack MAP KEY ORDER IS PART OF THE SIGNATURE. Re-ordering the JSON
 *     produces a different hash and a valid signature over the wrong thing, so
 *     the action is hand-encoded here rather than passed through a JSON encoder
 *     that might normalise it.
 *   - `chainId` in the EIP-712 domain is **1337**, a constant, not 999. It is
 *     not the chain the action affects.
 *
 * The flag is sticky: it stays on until explicitly unset. Run with UNSET=1 to
 * turn it back off.
 *
 * Run: npx hardhat run scripts/enable-big-blocks.ts --network hyperEvm
 */

const API = "https://api.hyperliquid.xyz/exchange";
const INFO = "https://api.hyperliquid.xyz/info";

/** msgpack for `{"type":"evmUserModify","usingBigBlocks":<flag>}`, key order fixed. */
function packAction(usingBigBlocks: boolean): Uint8Array {
  const str = (s: string) => {
    const b = Buffer.from(s, "utf8");
    if (b.length >= 32) throw new Error("hand-encoder only covers fixstr");
    return Buffer.concat([Buffer.from([0xa0 | b.length]), b]);
  };
  return Buffer.concat([
    Buffer.from([0x82]), // fixmap, 2 entries
    str("type"),
    str("evmUserModify"),
    str("usingBigBlocks"),
    Buffer.from([usingBigBlocks ? 0xc3 : 0xc2]), // true / false
  ]);
}

async function main() {
  const [signer] = await ethers.getSigners();
  if (!signer) throw new Error("no signer — set DEPLOYER_PRIVATE_KEY in contracts/.env");
  const want = process.env.UNSET === "1" ? false : true;

  const before = await ethers.provider.send("eth_usingBigBlocks", [signer.address]);
  console.log(`address        : ${signer.address}`);
  console.log(`usingBigBlocks : ${before}  ->  requesting ${want}`);
  if (before === want) {
    console.log("\nalready set. nothing to do.");
    return;
  }

  const nonce = BigInt(Date.now());
  const packed = packAction(want);
  const nonceBuf = Buffer.alloc(8);
  nonceBuf.writeBigUInt64BE(nonce);
  // trailing 0x00 == "no vault address"
  const digest = ethers.keccak256(
    Buffer.concat([packed, nonceBuf, Buffer.from([0x00])]),
  );

  const sig = await signer.signTypedData(
    {
      name: "Exchange",
      version: "1",
      // Constant, and deliberately NOT 999 — this is Hyperliquid's signing
      // domain, not the chain the action lands on.
      chainId: 1337,
      verifyingContract: "0x0000000000000000000000000000000000000000",
    },
    { Agent: [{ name: "source", type: "string" }, { name: "connectionId", type: "bytes32" }] },
    { source: "a", connectionId: digest }, // "a" = mainnet
  );
  const { r, s, v } = ethers.Signature.from(sig);

  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: { type: "evmUserModify", usingBigBlocks: want },
      nonce: Number(nonce),
      signature: { r, s, v },
      vaultAddress: null,
    }),
  });
  const body = await res.text();
  console.log(`\nHTTP ${res.status}: ${body}`);
  if (!res.ok) throw new Error("exchange rejected the action");

  // The flag is what actually matters, so read it back rather than trusting the
  // response body. HyperCore needs a moment to propagate it to the EVM view.
  for (let i = 0; i < 10; i++) {
    await new Promise((r2) => setTimeout(r2, 1500));
    const now = await ethers.provider.send("eth_usingBigBlocks", [signer.address]);
    if (now === want) {
      console.log(`\nconfirmed: usingBigBlocks = ${now}`);
      return;
    }
  }
  throw new Error("action accepted but eth_usingBigBlocks never reflected it");
}

main().catch((e) => {
  console.error(String(e.message ?? e).slice(0, 400));
  process.exitCode = 1;
});
