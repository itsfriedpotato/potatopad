/**
 * R-SND-5 / R-SEC-2: raw private keys in the environment are refused. Kept free
 * of viem so config can run it at startup.
 *
 * A variable is refused if its NAME only ever holds a key (including the legacy
 * keeper's ARK_KEEPER_KEY and FEE_DURABLE_KEY), or if its VALUE is a bare
 * 32-byte hex string: no variable this process reads holds one, and a private
 * key looks exactly like that. Problems name the variable, never the value.
 *
 * AF-115 (c) (R3): the value is normalised first, as an env file can leave it: a
 * trailing `# comment` and surrounding quotes (docker --env-file keeps both) are
 * removed and the 0x prefix matches in either case (0X). The names also match
 * with a hyphen (PRIVATE-KEY) and the PRIVKEY, SIGNER_KEY, DEPLOYER_PK and
 * RECOVERY_PHRASE spellings.
 */
const RAW_KEY_NAME = /private[_-]?key|privkey|signer[_-]?key(?!store)|deployer[_-]?pk|recovery[_-]?phrase|mnemonic|seed[_-]?phrase|^ark[_-]keeper[_-]key$|^fee[_-]durable[_-]key$/i;
const RAW_KEY_VALUE = /^(0x)?[0-9a-f]{64}$/i;

/** A value as an env file may carry it: without a trailing `# comment` and without one pair of surrounding quotes. */
export function envValueCore(v: string): string {
  const t = v.replace(/\s*#.*$/s, "").trim();
  const quoted = /^(["'])(.*)\1$/s.exec(t);
  return (quoted ? quoted[2]! : t).trim();
}

export function rawKeyProblems(env: NodeJS.ProcessEnv): string[] {
  const bad: string[] = [];
  for (const [k, v] of Object.entries(env)) {
    if (RAW_KEY_NAME.test(k)) bad.push(`${k} (name)`);
    else if (typeof v === "string" && RAW_KEY_VALUE.test(envValueCore(v))) bad.push(`${k} (value is 32-byte hex)`);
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
