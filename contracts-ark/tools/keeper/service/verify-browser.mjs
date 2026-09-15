/** Verify the transaction produced by manually clicking the local browser fixture. */
import assert from "node:assert/strict";
import { writeFile, readFile } from "node:fs/promises";
import { decodeFunctionData, parseAbi } from "viem";
const e = await (await fetch("http://127.0.0.1:3109/evidence")).json();
const f = JSON.parse(await readFile("/private/tmp/argus-fee-browser.json"));
const outage = process.argv.includes("--simulation-outage");
let decoded;
if (outage) {
  assert.equal(e.submitted.length, 0);
  assert.equal(e.remainingCredit, "90000000");
} else {
  assert.equal(e.submitted.length, 1);
  assert.equal(e.remainingCredit, "0");
  assert.equal(e.submitted[0].to.toLowerCase(), f.splitter.toLowerCase());
  const d = decodeFunctionData({
    abi: parseAbi(["function claim(address account)"]),
    data: e.submitted[0].data,
  });
  assert.equal(d.args[0].toLowerCase(), f.creator.toLowerCase());
  decoded = { functionName: d.functionName, beneficiary: d.args[0] };
}
await writeFile(
  outage
    ? "/private/tmp/argus-a-browser-refusal.json"
    : "/private/tmp/argus-a-browser-evidence.json",
  JSON.stringify(
    {
      scope:
        "Actual FeeClaimCard clicked in browser; injected registry and connected local wallet; real Anvil splitter claim; history absent, processing API503. Not an extension-wallet or hosted deployment test.",
      ...e,
      decoded,
      simulationOutage: outage,
    },
    null,
    2,
  ),
);
console.log(
  outage
    ? "PASS: simulation outage sent no transaction and preserved credit."
    : "PASS: one correct local claim; credit zero.",
);
