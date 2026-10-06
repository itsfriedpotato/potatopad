/**
 * SOAK HARNESS ONLY. Compiles soak/contracts/SoakMocks.sol with a standalone solc binary (NOT forge)
 * into soak/artifacts/SoakMocks.json, which is committed: the soak itself never compiles anything.
 *
 *   node soak/build-mocks.ts            write the artifact
 *   node soak/build-mocks.ts --check    exit 1 if the committed artifact differs from a fresh compile
 *
 * SOLC defaults to the svm-managed 0.8.28 binary (~/Library/Application Support/svm or ~/.svm).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const VERSION = "0.8.28";
const source = readFileSync(join(here, "contracts/SoakMocks.sol"), "utf8");
const out = join(here, "artifacts/SoakMocks.json");

function solc(): string {
  if (process.env.SOLC) return process.env.SOLC;
  for (const root of [join(homedir(), "Library/Application Support/svm"), join(homedir(), ".svm")]) {
    const p = join(root, VERSION, `solc-${VERSION}`);
    if (existsSync(p)) return p;
  }
  throw new Error(`solc ${VERSION} not found; set SOLC`);
}

const input = {
  language: "Solidity",
  sources: { "SoakMocks.sol": { content: source } },
  settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: "cancun", outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
};
const result = JSON.parse(execFileSync(solc(), ["--standard-json"], { input: JSON.stringify(input), maxBuffer: 64 << 20 }).toString()) as {
  errors?: { severity: string; formattedMessage: string }[];
  contracts: Record<string, Record<string, { abi: unknown[]; evm: { bytecode: { object: string } } }>>;
};
const errors = (result.errors ?? []).filter(e => e.severity === "error");
if (errors.length) throw new Error(errors.map(e => e.formattedMessage).join("\n"));
const contracts = Object.fromEntries(Object.entries(result.contracts["SoakMocks.sol"]!).map(([name, c]) => [name, { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}` }]));
const artifact = JSON.stringify({ note: "SOAK HARNESS ONLY: local anvil mocks, see soak/contracts/SoakMocks.sol", solc: VERSION, sourceSha256: createHash("sha256").update(source).digest("hex"), settings: input.settings, contracts }, null, 1) + "\n";
if (process.argv.includes("--check")) {
  if (!existsSync(out) || readFileSync(out, "utf8") !== artifact) { console.error("soak/artifacts/SoakMocks.json is stale: run node soak/build-mocks.ts"); process.exit(1); }
  console.log("soak/artifacts/SoakMocks.json matches a fresh compile");
} else {
  writeFileSync(out, artifact);
  console.log(`wrote ${out} (${Buffer.byteLength(artifact)} bytes, ${Object.keys(contracts).length} contracts)`);
}
