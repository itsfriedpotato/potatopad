/**
 * The in-process signer (GK-PRD R-SND-5, R-SEC-2).
 *
 *  - Keys come ONLY from Foundry keystores, decrypted in this process. A raw
 *    private key in the environment is refused at startup: `refuseRawKeys`
 *    names the variable and never prints its value.
 *  - The password comes from a FILE PATH (a mounted secret) or an in-process
 *    `Secret`, never from argv and never from a KEEPER_* variable. This module
 *    starts no child process, so the password cannot reach a child's argv.
 *  - eth_chainId is asserted before the FIRST signature (lifted from
 *    service/chain.mjs:31), on top of the pool's per-endpoint check.
 *  - Every signature passes the kill switch first (`gate`, read live each
 *    time; R-SUP-4). Nothing signs while KEEPER_SEND is off.
 *  - The key lives in a private field of a viem account. The signer renders
 *    as its address in JSON, template strings and util.inspect.
 */
import { readFileSync } from "node:fs";
import { inspect } from "node:util";
import { keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { PrivateKeyAccount } from "viem/accounts";
import { Secret, registerSecret } from "../log/index.ts";
import { decryptKeystore, KeystoreError } from "./keystore.ts";

export { refuseRawKeys, rawKeyProblems } from "./env.ts";

export { KeystoreError } from "./keystore.ts";

export class SignerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignerError";
  }
}

/**
 * Reads a password file. One trailing newline (\n or \r\n) is removed, because
 * `echo pw > file` writes one; anything else is the password verbatim.
 */
export function readPasswordFile(path: string): Secret {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new SignerError(`password file unreadable: ${(e as NodeJS.ErrnoException).code ?? "error"}`);
  }
  const pw = text.replace(/\r?\n$/, "");
  if (pw.length === 0) throw new SignerError("password file is empty");
  return new Secret(pw);
}

export type PasswordSource = { file: string } | Secret;

export interface UnsignedTx {
  value?: bigint;
  nonce: number;
  to: `0x${string}`;
  data: `0x${string}`;
  gas: bigint;
  gasPrice: bigint;
}

export class Signer {
  readonly address: `0x${string}`;
  readonly chainId: number;
  readonly #account: PrivateKeyAccount;
  readonly #gate: () => boolean;
  readonly #chainIdOf: () => Promise<number>;
  #chainChecked = false;
  signatures = 0;

  constructor(key: Secret, o: { chainId: number; gate: () => boolean; chainIdOf: () => Promise<number> }) {
    const hex = key.reveal() as `0x${string}`;
    registerSecret(hex.slice(2)); // the bare form too: a library may print it without 0x
    try {
      this.#account = privateKeyToAccount(hex);
    } catch {
      throw new SignerError("keystore decrypted to an invalid secp256k1 key");
    }
    this.address = this.#account.address.toLowerCase() as `0x${string}`;
    this.chainId = o.chainId;
    this.#gate = o.gate;
    this.#chainIdOf = o.chainIdOf;
  }

  /** Signs a legacy (type 0) transaction with value 0. Returns the raw bytes and keccak(raw). */
  async sign(tx: UnsignedTx, actionGate:()=>boolean=()=>true): Promise<{ raw: `0x${string}`; hash: `0x${string}` }> {
    if (!this.#gate() || !actionGate()) throw new SignerError("kill switch: module/global SEND is off; nothing signs");
    if (!this.#chainChecked) {
      const got = await this.#chainIdOf();
      if (got !== this.chainId) throw new SignerError(`chain mismatch before first signature: eth_chainId ${got} ≠ ${this.chainId}`);
      this.#chainChecked = true;
    }
    if (!Number.isSafeInteger(tx.nonce) || tx.nonce < 0) throw new SignerError("nonce out of range");
    if(!this.#gate() || !actionGate())throw new SignerError("kill switch: config changed before signing");
    let raw: `0x${string}`;
    try {
      raw = await this.#account.signTransaction({
        chainId: this.chainId,
        type: "legacy",
        to: tx.to,
        data: tx.data,
        value: tx.value ?? 0n,
        nonce: tx.nonce,
        gas: tx.gas,
        gasPrice: tx.gasPrice,
      });
    } catch (e) {
      // viem's errors describe the transaction, not the key, but the detail is not needed: say what failed.
      throw new SignerError(`signTransaction failed (${(e as Error).name})`);
    }
    this.signatures++;
    return { raw, hash: keccak256(raw) };
  }

  toString(): string {
    return `Signer(${this.address})`;
  }
  toJSON(): { address: string; chainId: number } {
    return { address: this.address, chainId: this.chainId };
  }
  [inspect.custom](): string {
    return this.toString();
  }
}

/** Decrypt one keystore file into a Signer. The password is read here and not kept. */
export async function openKeystore(
  path: string,
  password: PasswordSource,
  o: { chainId: number; gate: () => boolean; chainIdOf: () => Promise<number> },
): Promise<Signer> {
  const pw = password instanceof Secret ? password : readPasswordFile(password.file);
  let json: string;
  try {
    json = readFileSync(path, "utf8");
  } catch (e) {
    throw new KeystoreError(`keystore file unreadable: ${(e as NodeJS.ErrnoException).code ?? "error"}`);
  }
  const key = await decryptKeystore(json, pw);
  return new Signer(key, o);
}
