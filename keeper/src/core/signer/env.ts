/**
 * R-SND-5 / R-SEC-2: raw private keys in the environment are refused. Kept free
 * of viem so config can run it at startup.
 *
 * A variable is refused if its NAME only ever holds a key (including the legacy
 * keeper's ARK_KEEPER_KEY and FEE_DURABLE_KEY), or if its VALUE is a bare
 * 32-byte hex string: no variable this process reads holds one, and a private
 * key looks exactly like that. Problems name the variable, never the value.
 */
const RAW_KEY_NAME = /private_?key|mnemonic|seed_?phrase|^ark_keeper_key$|^fee_durable_key$/i;
const RAW_KEY_VALUE = /^(0x)?[0-9a-fA-F]{64}$/;

export function rawKeyProblems(env: NodeJS.ProcessEnv): string[] {
  const bad: string[] = [];
  for (const [k, v] of Object.entries(env)) {
    if (RAW_KEY_NAME.test(k)) bad.push(`${k} (name)`);
    else if (typeof v === "string" && RAW_KEY_VALUE.test(v.trim())) bad.push(`${k} (value is 32-byte hex)`);
  }
  return bad;
}

export class RawKeyRefused extends Error {
  constructor(bad: string[]) {
    super(
      `raw private keys in the environment are refused (R-SND-5, R-SEC-2): ${bad.join(", ")}. ` +
        `Use a Foundry keystore (KEEPER_KEYSTORES) and a password file (KEEPER_PASSWORD_FILE).`,
    );
    this.name = "RawKeyRefused";
  }
}

export function refuseRawKeys(env: NodeJS.ProcessEnv): void {
  const bad = rawKeyProblems(env);
  if (bad.length) throw new RawKeyRefused(bad);
}
