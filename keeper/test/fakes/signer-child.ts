/**
 * Child process for the "password never in argv/logs" test. Opens a keystore with
 * a password FILE, logs through the keeper logger (stdout), signs once, tries a
 * wrong password and logs the error, then waits on stdin so the parent can
 * inspect its command line while the key is in memory.
 */
import { openKeystore } from "../../src/core/signer/index.ts";
import { createLogger, Secret } from "../../src/core/log/index.ts";

const [keystore, pwFile] = process.argv.slice(2) as [string, string];
const log = createLogger();
const signer = await openKeystore(keystore, { file: pwFile }, { chainId: 31337, gate: () => true, chainIdOf: async () => 31337 });
log.info("ready", { signer });
await new Promise((r) => process.stdin.once("data", r));
const s = await signer.sign({ nonce: 0, to: signer.address, data: "0x", gas: 21_000n, gasPrice: 1n });
log.info("signed", { hash: s.hash, signer });
try {
  await openKeystore(keystore, new Secret("definitely-not-it-123"), { chainId: 31337, gate: () => true, chainIdOf: async () => 31337 });
} catch (e) {
  log.error("refused", { err: e });
}
process.exit(0);
