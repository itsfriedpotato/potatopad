import { artifacts, ethers, network } from "hardhat";

/**
 * Best-effort source verification on the chain's Blockscout explorer.
 *
 * `hardhat verify` cannot reach these explorers: hardhat-verify 2.x routes every
 * request through Etherscan's v2 unified API, which does not know Robinhood Chain
 * (4663) or Arc, and this Blockscout has dropped the legacy Etherscan-style
 * verifysourcecode POST. So we talk to Blockscout's OWN v2 verification API, which
 * ingests a Solidity standard-json-input directly. That input is exactly what
 * hardhat already compiled, so we pull it straight from the build info and hand
 * Blockscout the same bytes solc saw, which is what produces a full-match verify.
 *
 * Keyed by hardhat network name; falls back to BLOCKSCOUT_URL for anything else.
 * Both Robinhood's and Arc's explorers are Blockscout, so one code path covers all.
 */
const EXPLORER: Record<string, string> = {
  robinhoodMainnet: "https://robinhoodchain.blockscout.com",
  arcTestnet: "https://testnet.arcscan.app",
  ...(process.env.ARC_MAINNET_EXPLORER ? { arcMainnet: process.env.ARC_MAINNET_EXPLORER } : {}),
};

/**
 * Submit one contract's source for verification and report the OUTCOME. NEVER
 * throws, NEVER rejects, and NEVER hangs: a verification hiccup must not fail an
 * otherwise-successful deploy (a bad post-deploy step has bricked a deploy here
 * before), so every path is caught and every network call is time-boxed.
 *
 * The submit POST is fire-and-check: this Blockscout can return a 500 HTML page
 * for the POST while the async job still verifies fine, so the POST status is
 * meaningless. We ignore it and instead poll the read endpoint, which is the only
 * source of truth, then log `verify: ok (full|partial) <addr>` or `verify: failed`.
 *
 * @param address deployed contract address to verify.
 * @param fullyQualifiedName e.g. "contracts/PotatoCurvePad.sol:PotatoCurvePad".
 * @param constructorArgs the exact args passed at deployment (strings, bigints,
 *        arrays); ABI-encoded here from the contract's own constructor signature.
 */
export async function verifyOnBlockscout(
  address: string,
  fullyQualifiedName: string,
  constructorArgs: unknown[] = [],
): Promise<void> {
  const short = fullyQualifiedName.split(":").pop() ?? fullyQualifiedName;
  try {
    const base = EXPLORER[network.name] ?? process.env.BLOCKSCOUT_URL;
    if (!base) {
      console.log(`verify: skipped ${short} ${address} (no Blockscout for '${network.name}')`);
      return;
    }

    // The build info's `.input` IS the standard-json-input hardhat fed to solc.
    const buildInfo = await artifacts.getBuildInfo(fullyQualifiedName);
    if (!buildInfo) {
      console.log(`verify: failed ${short} ${address} (no build info)`);
      return;
    }
    const { abi } = await artifacts.readArtifact(fullyQualifiedName);
    const encodedArgs = constructorArgs.length
      ? new ethers.Interface(abi).encodeDeploy(constructorArgs as any[])
      : "0x";

    const form = new FormData();
    form.append("compiler_version", `v${buildInfo.solcLongVersion}`);
    form.append("license_type", "mit");
    form.append("constructor_args", encodedArgs);
    form.append(
      "files[0]",
      new Blob([JSON.stringify(buildInfo.input)], { type: "application/json" }),
      "standard-input.json",
    );

    const submitUrl = `${base}/api/v2/smart-contracts/${address}/verification/via/standard-input`;
    // Time-boxed so an unresponsive explorer can never block the deploy. A submit
    // error/timeout is non-fatal: the job may already be queued, so we still poll.
    try {
      await fetch(submitUrl, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
    } catch { /* fall through to the read-back, which is the real source of truth */ }

    // Poll the read endpoint (this is authoritative; the POST status is not).
    const readUrl = `${base}/api/v2/smart-contracts/${address}`;
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 5_000));
      try {
        const res = await fetch(readUrl, { signal: AbortSignal.timeout(30_000) });
        const j: any = await res.json();
        if (j.is_fully_verified) { console.log(`verify: ok (full) ${short} ${address}`); return; }
        if (j.is_partially_verified) { console.log(`verify: ok (partial) ${short} ${address}`); return; }
      } catch { /* transient read error; try again */ }
    }
    console.log(`verify: failed ${short} ${address} (not verified after 30s)`);
  } catch (e: any) {
    console.log(`verify: failed ${short} ${address} (${e?.message ?? e})`);
  }
}
