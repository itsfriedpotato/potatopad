/**
 * SOAK HARNESS ONLY. Writes an anvil dev key as the Web3 Secret Storage v3 file `cast wallet new`
 * produces (scrypt n=8192 r=8 p=1, aes-128-ctr, keccak MAC; src/core/signer/keystore.ts reads it), so
 * the keeper opens its keys exactly as in production: a keystore file plus a password FILE, and no raw
 * key in its environment. Refuses any key that is not an anvil dev key.
 */
import { createCipheriv, randomBytes, scryptSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ANVIL_KEYS, GuardError } from "./guard.ts";

export function writeKeystore(path: string, key: string, password: string, mode = 0o600): string {
  if (!(ANVIL_KEYS as readonly string[]).includes(key)) throw new GuardError("only anvil dev keys may be written by the soak harness");
  const salt = randomBytes(32), iv = randomBytes(16);
  const dk = scryptSync(Buffer.from(password), salt, 32, { N: 8192, r: 8, p: 1 });
  const cipher = createCipheriv("aes-128-ctr", dk.subarray(0, 16), iv);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(key.slice(2), "hex")), cipher.final()]);
  const mac = keccak256(Buffer.concat([dk.subarray(16, 32), ciphertext])).slice(2);
  writeFileSync(path, JSON.stringify({ crypto: { cipher: "aes-128-ctr", cipherparams: { iv: iv.toString("hex") }, ciphertext: ciphertext.toString("hex"),
    kdf: "scrypt", kdfparams: { dklen: 32, n: 8192, p: 1, r: 8, salt: salt.toString("hex") }, mac }, id: crypto.randomUUID(), version: 3 }), { mode });
  return privateKeyToAccount(key as `0x${string}`).address.toLowerCase();
}
