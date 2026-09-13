import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  createWalletClient,
  createPublicClient,
  http,
  parseTransaction,
  keccak256,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { Chain } from "./chain.mjs";
// Public Anvil fixture key, never used outside this isolated local chain.
const key =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
test("local EVM: exact signed bytes, nonce, signer, chain and gas bounds", async () => {
  const port = 18565,
    url = `http://127.0.0.1:${port}`;
  const proc = spawn(
    "anvil",
    ["--port", String(port), "--chain-id", "5042", "--silent"],
    { stdio: "ignore" },
  );
  let error;
  proc.on("error", (e) => {
    error = e;
  });
  const old = process.env.ARC_RPC_URL;
  process.env.ARC_RPC_URL = url;
  const client = createPublicClient({
    transport: http(url, { retryCount: 0 }),
  });
  try {
    let ready = false;
    for (let n = 0; n < 50; n++) {
      if (error) throw error;
      try {
        await client.getBlockNumber();
        ready = true;
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    assert.ok(ready, "Anvil started");
    const account = privateKeyToAccount(key),
      wallet = createWalletClient({ account, transport: http(url) });
    const deploy = await wallet.deployContract({
      abi: [],
      bytecode: "0x600a600c600039600a6000f3600160005260206000f3",
      chain: null,
    });
    const receipt = await client.waitForTransactionReceipt({ hash: deploy });
    const c = {
      chainId: 5042,
      keeperAddress: account.address,
      maxGas: "1000000",
      maxGasPriceWei: "1000000000000",
    };
    const chain = new Chain(c, key),
      nonce = await chain.nonce(account.address, "pending");
    const signed = await chain.prepare({
      to: receipt.contractAddress,
      calldata: "0x12345678",
      nonce,
    });
    const decoded = parseTransaction(signed.raw);
    assert.equal(decoded.chainId, 5042);
    assert.equal(decoded.nonce, Number(nonce));
    assert.equal(decoded.data, "0x12345678");
    assert.equal(
      decoded.to.toLowerCase(),
      receipt.contractAddress.toLowerCase(),
    );
    assert.equal(signed.hash, keccak256(signed.raw));
    await chain.sendRaw(signed.raw);
    const landed = await client.waitForTransactionReceipt({
      hash: signed.hash,
    });
    assert.equal(landed.status, "success");
    // Sending the same signed transaction again cannot increment the nonce twice.
    await chain.sendRaw(signed.raw);
    assert.equal(await chain.nonce(account.address, "latest"), nonce + 1n);
    await assert.rejects(
      new Chain({ ...c, maxGas: "1" }, key).prepare({
        to: receipt.contractAddress,
        calldata: "0x12345678",
        nonce: nonce + 1n,
      }),
      /Gas ceiling/,
    );
    await assert.rejects(
      new Chain({ ...c, chainId: 1 }, key).prepare({
        to: receipt.contractAddress,
        calldata: "0x12345678",
        nonce: nonce + 1n,
      }),
      /Chain mismatch/,
    );
  } finally {
    if (old === undefined) delete process.env.ARC_RPC_URL;
    else process.env.ARC_RPC_URL = old;
    proc.kill("SIGTERM");
  }
});
