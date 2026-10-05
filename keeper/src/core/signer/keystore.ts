/**
 * Web3 Secret Storage v3 decryption, the format `cast wallet new` writes
 * (measured 2026-10-05, Foundry 1.7.1: scrypt n=8192 r=8 p=1 dklen=32,
 * aes-128-ctr, no `address` field).
 *
 * DEPENDENCIES. scrypt and AES-128-CTR come from node:crypto (built in, native,
 * nothing added to the tree). keccak-256 for the MAC is viem's, already a
 * dependency for signing. No ethers, and no direct @noble/* import.
 *
 * Only scrypt + aes-128-ctr is accepted: it is what Foundry writes, and every
 * other branch is code that would run on a production key without ever having
 * been exercised. scrypt parameters are bounded so a hostile file cannot ask
 * for gigabytes of memory.
 *
 * Nothing here logs, and no error carries the password, the derived key or the
 * plaintext. The private key leaves only as a `Secret`.
 */
import { scrypt as scryptCb, createDecipheriv, timingSafeEqual } from "node:crypto";
import { keccak256 } from "viem";
import { Secret } from "../log/index.ts";

export class KeystoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KeystoreError";
  }
}

const MAX_N = 2 ** 18; // geth's "standard" strength; Foundry uses 2^13
const MAX_R = 16;
const MAX_P = 4;

function hexBytes(v: unknown, what: string, len?: number): Buffer {
  if (typeof v !== "string" || !/^(0x)?([0-9a-fA-F]{2})+$/.test(v)) throw new KeystoreError(`keystore: ${what} is not hex`);
  const b = Buffer.from(v.replace(/^0x/, ""), "hex");
  if (len !== undefined && b.length !== len) throw new KeystoreError(`keystore: ${what} must be ${len} bytes, got ${b.length}`);
  return b;
}

function scrypt(password: Buffer, salt: Buffer, n: number, r: number, p: number, dklen: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password, salt, dklen, { N: n, r, p, maxmem: 256 * n * r * p + 1024 * 1024 }, (err, dk) =>
      err ? reject(new KeystoreError(`keystore: scrypt failed (${err.message.split(":")[0]})`)) : resolve(dk),
    ),
  );
}

/** Decrypts a v3 keystore. Throws KeystoreError on anything unexpected, including a wrong password. */
export async function decryptKeystore(json: string, password: Secret): Promise<Secret> {
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new KeystoreError("keystore: not JSON");
  }
  if (doc === null || typeof doc !== "object") throw new KeystoreError("keystore: not an object");
  if (doc["version"] !== 3) throw new KeystoreError(`keystore: version ${JSON.stringify(doc["version"])} is not 3`);
  const c = (doc["crypto"] ?? doc["Crypto"]) as Record<string, unknown> | undefined;
  if (!c || typeof c !== "object") throw new KeystoreError("keystore: no crypto section");
  if (c["kdf"] !== "scrypt") throw new KeystoreError(`keystore: kdf ${JSON.stringify(c["kdf"])} is not supported (scrypt only)`);
  if (c["cipher"] !== "aes-128-ctr") throw new KeystoreError(`keystore: cipher ${JSON.stringify(c["cipher"])} is not supported (aes-128-ctr only)`);
  const kp = c["kdfparams"] as Record<string, unknown> | undefined;
  const n = kp?.["n"], r = kp?.["r"], p = kp?.["p"], dklen = kp?.["dklen"];
  if (typeof n !== "number" || !Number.isInteger(n) || n < 2 || n > MAX_N || (n & (n - 1)) !== 0)
    throw new KeystoreError(`keystore: scrypt n must be a power of two in [2, ${MAX_N}]`);
  if (typeof r !== "number" || !Number.isInteger(r) || r < 1 || r > MAX_R) throw new KeystoreError(`keystore: scrypt r must be in [1, ${MAX_R}]`);
  if (typeof p !== "number" || !Number.isInteger(p) || p < 1 || p > MAX_P) throw new KeystoreError(`keystore: scrypt p must be in [1, ${MAX_P}]`);
  if (dklen !== 32) throw new KeystoreError("keystore: dklen must be 32");
  const salt = hexBytes(kp?.["salt"], "salt");
  const iv = hexBytes((c["cipherparams"] as Record<string, unknown> | undefined)?.["iv"], "iv", 16);
  const ciphertext = hexBytes(c["ciphertext"], "ciphertext", 32);
  const mac = hexBytes(c["mac"], "mac", 32);

  const pw = Buffer.from(password.reveal(), "utf8");
  const dk = await scrypt(pw, salt, n, r, p, 32);
  pw.fill(0);
  try {
    const expected = Buffer.from(keccak256(Buffer.concat([dk.subarray(16, 32), ciphertext]), "bytes"));
    if (!timingSafeEqual(expected, mac)) throw new KeystoreError("keystore: MAC mismatch (wrong password or corrupted file)");
    const d = createDecipheriv("aes-128-ctr", dk.subarray(0, 16), iv);
    const plain = Buffer.concat([d.update(ciphertext), d.final()]);
    const key = new Secret("0x" + plain.toString("hex"));
    plain.fill(0);
    return key;
  } finally {
    dk.fill(0);
  }
}
