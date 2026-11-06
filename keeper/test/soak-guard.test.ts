/**
 * The soak harness (keeper/soak/) runs the keeper with KEEPER_SEND=1. Its guard must refuse every
 * target that is not the harness's own local anvil, with no override. These tests pin that guard,
 * the dev-key-only keystore writer, and the mocks' fidelity to the committed Portal 9 ABI.
 * Pure: no anvil, no network, no key other than anvil's public dev keys.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { ANVIL_ADDRESSES, ANVIL_KEYS, assertEnvironment, assertLocalAnvil, assertLoopbackUrl, assertSigners, assertSoakTarget, loopbackHost } from "../soak/lib/guard.ts";
import { writeKeystore } from "../soak/lib/keystore.ts";
import { fidelity } from "../soak/lib/fidelity.ts";
import { decryptKeystore } from "../src/core/signer/keystore.ts";
import { Secret } from "../src/core/log/index.ts";

const fakeRpc = (over: Record<string, unknown> = {}) => async (method: string) => ({
  eth_chainId: "0x7a69", web3_clientVersion: "anvil/v1.7.1", anvil_nodeInfo: { forkConfig: { forkUrl: null } }, ...over,
} as Record<string, unknown>)[method];

test("soak guard: only loopback / container-local hosts", () => {
  for (const h of ["127.0.0.1", "127.9.9.9", "localhost", "::1", "[::1]", "LOCALHOST"]) assert.equal(loopbackHost(h), true, h);
  for (const h of ["rpc.mainnet.arc.io", "10.0.0.1", "192.168.1.2", "0.0.0.0", "127.0.0.1.nip.io", "host.docker.internal", "::ffff:8.8.8.8"]) assert.equal(loopbackHost(h), false, h);
  assert.doesNotThrow(() => assertLoopbackUrl("http://127.0.0.1:8546", "x"));
  for (const u of ["https://rpc.mainnet.arc.io", "https://5042.rpc.thirdweb.com", "http://10.0.0.5:8545", "ws://127.0.0.1:8546", "http://user:pw@127.0.0.1:1", "not a url"])
    assert.throws(() => assertLoopbackUrl(u, "x"), { name: "GuardError" }, u);
});

test("soak guard: a parent environment pointing at Arc is refused", () => {
  assert.throws(() => assertEnvironment({ KEEPER_RPC_URLS: "http://127.0.0.1:1,https://rpc.mainnet.arc.io" }), /not loopback/);
  assert.throws(() => assertEnvironment({ KEEPER_RPC_SEND_URLS: "https://arc.drpc.org" }), /not loopback/);
  assert.doesNotThrow(() => assertEnvironment({}));
});

test("soak guard: the chain must be the local anvil (31337, anvil client, no fork), never a live chain id", async () => {
  assert.deepEqual(await assertLocalAnvil("http://127.0.0.1:1", fakeRpc()), { chainId: 31337, client: "anvil/v1.7.1" });
  await assert.rejects(assertLocalAnvil("http://127.0.0.1:1", fakeRpc({ eth_chainId: "0x13b2" })), /5042 is a live network/);
  await assert.rejects(assertLocalAnvil("http://127.0.0.1:1", fakeRpc({ eth_chainId: "0x1" })), /live network/);
  await assert.rejects(assertLocalAnvil("http://127.0.0.1:1", fakeRpc({ eth_chainId: "0x2a" })), /not the local anvil/);
  await assert.rejects(assertLocalAnvil("http://127.0.0.1:1", fakeRpc({ web3_clientVersion: "Geth/v1.14" })), /not anvil/);
  await assert.rejects(assertLocalAnvil("http://127.0.0.1:1", fakeRpc({ anvil_nodeInfo: { forkConfig: { forkUrl: "https://rpc.mainnet.arc.io" } } })), /forking/);
  await assert.rejects(assertLocalAnvil("https://rpc.mainnet.arc.io", fakeRpc()), /not loopback/);
  await assert.rejects(assertSoakTarget({ upstream: "http://127.0.0.1:1", keeperUrls: ["https://rpc.mainnet.arc.io"], signers: [ANVIL_ADDRESSES[1]], env: {}, rpc: fakeRpc() }), /keeper RPC/);
});

test("soak guard: signers are anvil dev accounts only, and the address table matches the keys", () => {
  ANVIL_KEYS.forEach((k, i) => assert.equal(privateKeyToAccount(k).address.toLowerCase(), ANVIL_ADDRESSES[i]));
  assert.doesNotThrow(() => assertSigners([ANVIL_ADDRESSES[1], ANVIL_ADDRESSES[2].toUpperCase().replace("0X", "0x")]));
  assert.throws(() => assertSigners(["0x000000000000000000000000000000000000dead"]), /not an anvil dev account/);
});

test("soak keystore: writes only anvil dev keys, in the format the keeper's signer decrypts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gk-soak-"));
  try {
    const path = join(dir, "crank1");
    assert.equal(writeKeystore(path, ANVIL_KEYS[1], "soak-password-1"), ANVIL_ADDRESSES[1]);
    const key = await decryptKeystore(readFileSync(path, "utf8"), new Secret("soak-password-1"));
    assert.equal(privateKeyToAccount(key.reveal() as `0x${string}`).address.toLowerCase(), ANVIL_ADDRESSES[1]);
    assert.throws(() => writeKeystore(join(dir, "x"), "0x" + "11".repeat(32), "p"), /only anvil dev keys/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("soak mocks: every mocked function and event keeps the committed ArgusV6 selector and layout", () => {
  const r = fidelity();
  assert.deepEqual(r.mismatches, []);
  assert.ok(r.checked >= 70, `checked ${r.checked}`);
  for (const c of ["Portal", "LaneExecutor", "Escrow", "Token", "FeeRouter", "TakeoverDesk", "CreatorRegistry", "QuoteRegistry", "TaxHook"]) assert.ok(r.implemented[c]?.length, c);
});
