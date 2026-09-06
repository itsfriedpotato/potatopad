/**
 * THE ONLY CODE IN THIS TOOL THAT CAN MOVE ANYTHING, AND IT IS OFF BY DEFAULT.
 *
 * DRY RUN IS NOT A MODE, IT IS THE DEFAULT AND THE FLAG IS THE EXCEPTION.
 * `keeper.mjs` never constructs an `Armed` unless `--send` was passed, so an
 * operator who mistypes a flag gets a report and not a transaction. `armed()`
 * additionally refuses when there is no key source, so `--send` with nothing to
 * sign with is a refusal rather than a silent no-op that reads as success.
 *
 * SIGNING IS DELEGATED TO `cast`, as everywhere else in this repository. This
 * process never sees key material: it passes either a keystore ACCOUNT NAME or
 * the NAME of an environment variable, and `cast` reads the value. The key is
 * never printed, never logged and never written to the state file.
 *
 * 🔴 WHAT IS BROADCAST IS THE EXACT BYTES THAT WERE SIMULATED. `cast send TO
 * 0x<calldata>` is a supported form - a `0x`-prefixed signature argument is
 * treated as complete calldata - and it is used here rather than
 * `"distribute(address[])" "[0x..,0x..]"` because re-encoding the argument list
 * for cast would mean sending bytes nobody simulated. A dry run that does not
 * describe the transaction that follows it is decoration.
 */

import {spawnSync} from "node:child_process";

/** Key flags for `cast`, plus a redacted copy safe to print. */
export function walletFlags({account, keyEnv}) {
  if (account) return {real: ["--account", account], shown: ["--account", account]};
  if (keyEnv) {
    const v = process.env[keyEnv];
    return {real: v ? ["--private-key", v] : null, shown: ["--private-key", `"$${keyEnv}"`]};
  }
  return {real: null, shown: ["--account", "<KEYSTORE-NAME>"]};
}

/**
 * Refuse to arm without a key rather than arming and failing later.
 *
 * The failure this prevents is specific: a keeper started with `--send` and no
 * key would report every action as "would send" and exit 0, which is exactly
 * what it prints in dry run. Two very different states, one indistinguishable
 * output.
 */
export function armed({send, account, keyEnv}) {
  if (!send) return {armed: false, why: "dry run (no --send)"};
  const f = walletFlags({account, keyEnv});
  if (!f.real) {
    throw new Error(
      "--send was passed but there is no key source. Use --account <keystore-name> " +
        "or --key <ENV_VAR_NAME>, and note that --key takes the NAME of the variable, not its value."
    );
  }
  return {armed: true, flags: f};
}

/**
 * One `cast send`.
 *
 * @returns the parsed receipt. THROWS on a reverted transaction rather than
 *          returning it: a receipt with `status: 0` cost its gas and did nothing,
 *          and a keeper that counts it as done is a keeper whose success total
 *          is a lie.
 */
export function castSend({to, calldata, rpcUrlEnvName, rpcUrl, flags, label, quiet}) {
  const args = ["send", to, calldata, "--rpc-url", rpcUrl, ...flags.real, "--json"];
  // The URL is printed as the NAME of the variable that holds it, never as its
  // value: a keyed endpoint carries its credential in the path, and a keeper
  // that redacts the private key and then writes the RPC key beside it has
  // redacted nothing.
  const shown = ["send", to, calldata, "--rpc-url", `"$${rpcUrlEnvName}"`, ...flags.shown, "--json"];
  if (!quiet) console.log(`    cast ${shown.join(" ")}`);

  const res = spawnSync("cast", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  if (res.error) throw new Error(`${label}: could not run cast: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`${label}: cast exited ${res.status}: ${String(res.stderr).slice(0, 400)}`);
  }
  let receipt;
  try {
    receipt = JSON.parse(res.stdout);
  } catch {
    throw new Error(`${label}: cast did not return a receipt`);
  }
  if (receipt.status !== undefined && BigInt(receipt.status) !== 1n) {
    throw new Error(`${label}: transaction REVERTED (${receipt.transactionHash}); its gas is spent`);
  }
  return receipt;
}
