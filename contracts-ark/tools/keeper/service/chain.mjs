import { keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { Rpc } from "../lib/rpc.mjs";
const hex = (n) => "0x" + BigInt(n).toString(16);
export class Chain {
  constructor(c, key) {
    this.id = c.chainId;
    this.rpc = new Rpc(process.env.ARC_RPC_URL);
    this.account = privateKeyToAccount(key);
    this.signer = this.account.address.toLowerCase();
    this.maxGas = BigInt(c.maxGas);
    this.maxGasPrice = BigInt(c.maxGasPriceWei);
    if (this.maxGas <= 0n || this.maxGasPrice <= 0n)
      throw new Error("Explicit gas ceilings required");
    if (c.keeperAddress?.toLowerCase() !== this.signer)
      throw new Error("Configured public keeper does not match signer");
  }
  async head() {
    return this.rpc.headBlockNumber();
  }
  async block(n) {
    return this.rpc.send("eth_getBlockByNumber", [hex(n), false]);
  }
  async nonce(who, tag) {
    return BigInt(await this.rpc.send("eth_getTransactionCount", [who, tag]));
  }
  async receipt(hash) {
    return this.rpc.send("eth_getTransactionReceipt", [hash]);
  }
  async prepare({ to, calldata, nonce }) {
    if (Number(await this.rpc.send("eth_chainId", [])) !== this.id)
      throw new Error("Chain mismatch");
    const call = { to, data: calldata, from: this.signer, value: "0x0" };
    // Final simulation is from the actual signer, including permissionless calls.
    await this.rpc.send("eth_call", [call, "latest"]);
    const gas =
      (BigInt(await this.rpc.send("eth_estimateGas", [call])) * 120n) / 100n;
    const gasPrice = BigInt(await this.rpc.send("eth_gasPrice", []));
    if (gas > this.maxGas || gasPrice > this.maxGasPrice)
      throw new Error("Gas ceiling exceeded");
    if (
      BigInt(await this.rpc.send("eth_getBalance", [this.signer, "latest"])) <
      gas * gasPrice
    )
      throw new Error("Signer underfunded");
    if (BigInt(nonce) > BigInt(Number.MAX_SAFE_INTEGER))
      throw new Error("Nonce out of range");
    const raw = await this.account.signTransaction({
      chainId: this.id,
      type: "legacy",
      to,
      data: calldata,
      value: 0n,
      nonce: Number(nonce),
      gas,
      gasPrice,
    });
    return { raw, hash: keccak256(raw), calldataHash: keccak256(calldata) };
  }
  async sendRaw(raw) {
    const hash = keccak256(raw);
    try {
      const result = await this.rpc.send("eth_sendRawTransaction", [raw]);
      if (result.toLowerCase() !== hash.toLowerCase())
        throw new Error("Broadcast hash mismatch");
      return result;
    } catch (e) {
      // Already-known is recoverable only when the exact hash is observable.
      if (await this.rpc.send("eth_getTransactionByHash", [hash])) return hash;
      throw new Error("Broadcast acknowledgement unavailable");
    }
  }
}
