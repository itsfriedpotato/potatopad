import { expect, test } from "vitest";
import { getAddress } from "viem";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ANNOUNCED_PLACEHOLDER, runbook, SafeOwners, strippedSymbolNote, teamFeeText } from "./Team";
import type { MigrationState } from "../lib/reads";

const m = (o: Partial<MigrationState>): MigrationState => ({ block: 1n, now: 1_000n, chainId: 5042, phase: 0, owner: getAddress("0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB"), portal: getAddress("0x4B3E00D773BF865804acDb956aFB5993285d50EB"), oldToken: getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA"), quoteToken: getAddress("0x3600000000000000000000000000000000000000"), sourcePool: getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db"), poolManager: getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951"), newToken: "0x0000000000000000000000000000000000000000", depositDuration: 1n, claimDuration: 1n, cancelGrace: 1n, latePenaltyBps: 2500, merkleRoot: `0x${"0".repeat(64)}`, snapshotBlock: 0n, snapshotUri: "", depositEnd: 0n, claimStart: 0n, burnAt: 0n, rateWad: 0n, totalDeposited: 0n, withdrawnAmount: 0n, newTokenDeposited: 0n, outstanding: 0n, totalClaimed: 0n, totalRefunded: 0n, totalLateDeposited: 0n, totalLatePaid: 0n, totalPenaltyHeld: 0n, eligibilityRoots: [], old: { symbol: "KAIRO", decimals: 18 }, fresh: null, ...o });
const config = { rpcUrl: "x", migration: getAddress("0x00000000000000000000000000000000000000aa"), snapshotUrl: "/p", deployTx: `0x${"ab".repeat(32)}` as `0x${string}`, allowedModules: null, lateRangeText: "", carryOverText: "", lateRangeMeasuredAt: 0, carryOverMeasuredAt: 0 , feeBps: 250n };

test("the next command for each phase names the migration, the pins and --plan where a Safe transaction is built", () => {
  const created = runbook(m({ phase: 0 }), config);
  expect(created.next).toMatch(/open-check\.ts .*--migration 0x0{38}aa .*--plan plan\.json/i);
  expect(created.steps.find((s) => s.id === "3")!.status).toBe("next");
  const open = runbook(m({ phase: 1, depositEnd: 500n }), config);
  expect(open.next).toMatch(/bundle-sell\.ts .*--plan plan\.json/);
  expect(open.steps.find((s) => s.id === "5-6")!.status).toBe("next");
  const withdrawn = runbook(m({ phase: 2 }), config);
  expect(withdrawn.next).toMatch(/check-launch\.ts --fee-expected --plan plan\.json/);
  expect(withdrawn.next).toMatch(/plan-step10\.ts .*--plan plan\.json/);
  const claiming = runbook(m({ phase: 3, burnAt: 2_000n }), config);
  expect(claiming.steps.find((s) => s.id === "9")!.status).toBe("done");
  expect(claiming.steps.find((s) => s.id === "10")!.status).toBe("next");
  const cancelled = runbook(m({ phase: 5 }), config);
  expect(cancelled.steps.find((s) => s.id === "9")!.status).toBe("skipped");
  expect(runbook(m({ phase: 4 }), config).steps.find((s) => s.id === "10")!.status).toBe("done");
});

const owners = ["0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4", "0x80e550d91e6b018C8618ac8bF16480859fC25C02", "0x9d8E7171CEA1B2619859c526B01085FA45B444a7"].map((a) => getAddress(a));

test("M1.10 R9-27: the team view lists every owner of the Safe, not just N of M", () => {
  const html = renderToStaticMarkup(createElement(SafeOwners, { owners, threshold: 2n }));
  expect(html).toContain("2 of 3");
  for (const o of owners) expect(html).toContain(o);
  expect(html.match(/<li/g)).toHaveLength(3);
});

const DAY = 86_400n;
const openPast = (now: bigint) => m({ phase: 1, depositEnd: 14n * DAY, cancelGrace: 30n * DAY, now });

test("M1.10 R9-18 and R9-20: day 44 is the deadline for withdrawDeposits; after it, withdrawal works only until someone calls cancelStale", () => {
  const during = runbook(openPast(10n * DAY), config).next;
  expect(during).toMatch(/deposits close .*is the deadline: after it, withdrawDeposits still works only until someone calls cancelStale\(\)/);
  const before = runbook(openPast(20n * DAY), config).next;
  expect(before).toMatch(/deadline/i);
  expect(before).toContain("1970-02-14");
  expect(before).not.toMatch(/has passed/);
  const after = runbook(openPast(45n * DAY), config).next;
  expect(after).not.toMatch(/must execute before cancelStale opens/);
  expect(after).toMatch(/day 44 .*has passed/i);
  expect(after).toMatch(/withdrawDeposits still works until someone calls cancelStale/);
  expect(after).toMatch(/anyone can call cancelStale\(\) now/);
  const step = runbook(openPast(45n * DAY), config).steps.find((s) => s.id === "5-6")!;
  expect(step.evidence).toMatch(/until someone calls cancelStale/);
});

test("M1.10: Withdrawn's commands are the new tools' (R9-05 partial plan for step 7, R9-03 build-launch, R9-10 --approve) and state --ack-usdc-left (R9-18)", () => {
  const next = runbook(m({ phase: 2 }), config).next;
  expect(next).toMatch(/check-launch\.ts --fee-expected --plan plan\.json .*--ack-usdc-left /);
  expect(next).toMatch(/check-launch\.ts --step7 fee\.json --plan plan\.json --ack-usdc-left /);
  expect(next).toMatch(/build-launch\.ts .*--plan plan\.json/);
  expect(next).toMatch(/check-launch\.ts --approve approve\.json --plan plan\.json --ack-usdc-left /);
  expect(next).toMatch(/check-launch\.ts --tx launch\.json --plan plan\.json --ack-usdc-left /);
  expect(next).toMatch(/name, symbol and payoutWallet/);
  expect(next).not.toMatch(/--ack-below-reference-bps|--recent-reference-blocks/);
  for (const phase of [0, 1, 2, 3, 4, 5]) expect(runbook(m({ phase, depositEnd: 500n, burnAt: 2_000n }), config).next).not.toMatch(/--ack-below-reference-bps|--recent-reference-blocks/);
});

test("M1.10 R9-28: step 2 runs the snapshot into two folders and compares the roots", () => {
  const step = runbook(m({ phase: 0 }), config).steps.find((s) => s.id === "2")!;
  expect(step.evidence).toMatch(/--out snapshot-a/);
  expect(step.evidence).toMatch(/--out snapshot-b/);
  expect(step.evidence).toMatch(/compare the two roots/i);
});

/**
 * R10-27: each tool's own parseArgs options, read from its source and given to node's own parseArgs with strict on, so every /team
 * command is parsed the way the tool parses it (an unknown flag, a value for a boolean or a missing value throws), not text-searched.
 */
function toolOptions(src: string): Record<string, { type: "string" | "boolean"; multiple?: boolean }> {
  const at = src.indexOf("parseArgs({");
  const open = src.indexOf("options:", at);
  const start = src.indexOf("{", open);
  let depth = 0;
  let end = start;
  for (; end < src.length; end++) {
    if (src[end] === "{") depth++;
    else if (src[end] === "}" && --depth === 0) break;
  }
  // Defaults may name constants; only the types matter here, so unknown identifiers read as undefined.
  // eslint-disable-next-line no-new-func
  const read = new Function("scope", `with (scope) { return (${src.slice(start, end + 1)}); }`) as (s: object) => Record<string, { type: "string" | "boolean"; multiple?: boolean }>;
  const raw = read(new Proxy({}, { has: () => true, get: () => undefined }));
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, { type: v.type, ...(v.multiple ? { multiple: true } : {}) }]));
}

test("M1.10, R10-27: every /team command parses under its tool's own parseArgs options (the commands track the real CLIs)", async () => {
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { join, dirname } = await import("node:path");
  const { parseArgs } = await import("node:util");
  const tools = join(dirname(fileURLToPath(import.meta.url)), "../../../tools/migrate-checks");
  const states = [m({ phase: 0 }), m({ phase: 1, depositEnd: 5_000n }), m({ phase: 1, depositEnd: 500n }), m({ phase: 2 }), m({ phase: 3, burnAt: 5_000n }), m({ phase: 3, burnAt: 500n })];
  let parsed = 0;
  let flags = 0;
  for (const cfg of [config, { ...config, feeBps: 0n }]) {
    for (const st of states) {
      // Commands inside comment lines ("# each other signer: npx tsx …") are checked too (audit round 3, L-4).
      for (const line of runbook(st, cfg).next.split("\n").filter((l) => l.includes("npx tsx ")).map((l) => l.slice(l.indexOf("npx tsx ")))) {
        const words = line.replace(/<[^>]*>/g, "X").replace(/\)$/, "").split(/\s+/).filter(Boolean);
        const file = words[2];
        const options = toolOptions(readFileSync(join(tools, file), "utf8"));
        expect(() => parseArgs({ args: words.slice(3), options, strict: true, allowPositionals: false }), `${file}: ${line}`).not.toThrow();
        flags += words.filter((w) => w.startsWith("--")).length;
        parsed++;
      }
    }
  }
  expect(parsed).toBeGreaterThan(20);
  expect(flags).toBeGreaterThan(60);
  // The parser is not blind: an unknown flag and a value given to a boolean are refused.
  expect(() => parseArgs({ args: ["--nope"], options: toolOptions(readFileSync(join(tools, "src/plan-step10.ts"), "utf8")), strict: true })).toThrow();
  expect(() => parseArgs({ args: ["--preflight=yes"], options: toolOptions(readFileSync(join(tools, "src/plan-step10.ts"), "utf8")), strict: true })).toThrow();
});

test("R10-27: /team flags a symbol the plain-text filter changed", () => {
  expect(strippedSymbolNote({ symbol: "KAIRO", rawSymbol: "KAIRO" })).toBeNull();
  expect(strippedSymbolNote({ symbol: "KAIRO", rawSymbol: "KAIRO\u200b" })).toMatch(/^STRIPPED: the on-chain symbol is "KAIRO\\u\{200b\}" \(6 characters\)/);
});

test("M1.10 audit: the sale co-signer verifies a file bundle-sell accepts without extra flags, and step 9 shows the R9-26 co-signer check", () => {
  const open = runbook(m({ phase: 1, depositEnd: 500n }), config).next;
  expect(open).toMatch(/--flat-json batch\.flat\.json/);
  expect(open).toMatch(/--verify-tx batch\.flat\.json/);
  const withdrawn = runbook(m({ phase: 2 }), config).next;
  expect(withdrawn).toMatch(/plan-step10\.ts .*--verify-tx proposed-deposit\.json/);
  expect(withdrawn).toMatch(/--ack-old-symbol/);
});

test("HH2: /team shows the fee; at 0 there is no step-7 row and no step-7 command; HH3: step 6a uploads the checkpoint", () => {
  const paid = runbook(m({ phase: 2 }), config);
  expect(paid.steps.find((x) => x.id === "7")!.title).toMatch(/^The 2\.5% fee \(250 bps\) to the fee wallet/);
  expect(paid.steps.find((x) => x.id === "7")!.status).toBe("next");
  expect(paid.next).toMatch(/check-launch\.ts --fee-expected/);
  expect(paid.next).toMatch(/check-launch\.ts --step7/);
  expect(paid.next).toMatch(/plan\.json needs the feeBps open-check printed at step 3 and feeWallet .* built with 250 bps: if open-check's fee line differs, stop/);
  const zero = runbook(m({ phase: 2 }), { ...config, feeBps: 0n });
  expect(zero.steps.find((x) => x.id === "7")).toBeUndefined();
  expect(zero.next).not.toMatch(/--fee-expected|--step7|feeTx from step 7/);
  expect(zero.next).toMatch(/no step 7: the migration fee is 0/);
  expect(zero.next).toMatch(/build-launch\.ts --plan plan\.json/);
  expect(zero.next).toMatch(/check-launch\.ts --tx launch\.json/);
  // The other steps don't move with the fee: only 7 comes and goes.
  expect(zero.steps.map((x) => x.id)).toEqual(paid.steps.map((x) => x.id).filter((id) => id !== "7"));
  expect(runbook(m({ phase: 2 }), { ...config, feeBps: 500n }).steps.find((x) => x.id === "7")!.title).toMatch(/^The 5% fee \(500 bps\)/);
  expect(teamFeeText(250n)).toMatch(/^2\.5% \(250 bps\) of the sale's proceeds/);
  expect(teamFeeText(0n)).toMatch(/^0 bps \(0%\): no migration fee, so there is no step 7/);
  // HH3: the checkpoint step sits after the sale and before step 9, at every fee, with its two commands.
  for (const r of [paid, zero]) {
    const ids = r.steps.map((x) => x.id);
    expect(ids.indexOf("6a")).toBeGreaterThan(ids.indexOf("5-6"));
    expect(ids.indexOf("6a")).toBeLessThan(ids.indexOf("9"));
    expect(r.steps.find((x) => x.id === "6a")!.status).toBe("next");
    expect(r.next).toMatch(/npm run checkpoint -- --snapshot <snapshot folder> --migration .* --block <the sale's block>/);
    expect(r.next).toMatch(/eligibility-root\.ts .* --checkpoint .* --json root-tx\.json/);
    expect(r.next).toMatch(/eligibility-root\.ts .* --verify-tx root-tx\.json/);
  }
});

test("tools audit round 1, M-2, and page audit round 2, M-1: /team's signing commands after step 3 carry --fee-bps as a placeholder from the announcement, never this page's figure", () => {
  const paid = runbook(m({ phase: 2 }), config).next.split("\n");
  const signing = paid.filter((x) => /^npx tsx src\/(check-launch|plan-step10)\.ts/.test(x));
  expect(signing.length).toBeGreaterThan(3);
  for (const l of signing) expect(l.endsWith(` --fee-bps ${ANNOUNCED_PLACEHOLDER}`)).toBe(true);
  expect(paid.join("\n")).not.toMatch(/--fee-bps \d/);
  expect(paid.find((x) => x.includes("build-launch.ts --plan plan.json --salts"))!.endsWith(ANNOUNCED_PLACEHOLDER)).toBe(true);
  expect(paid.find((x) => x.includes("--mine-salts"))).not.toMatch(/--fee-bps/);
  expect(paid.find((x) => x.startsWith(`# ${ANNOUNCED_PLACEHOLDER}`))).toMatch(/Do not copy it from this page or from plan\.json/);
  expect(runbook(m({ phase: 2 }), { ...config, feeBps: 0n }).next).not.toMatch(/--fee-bps 0/);
  const open = runbook(m({ phase: 1, depositEnd: 1_000_000n, now: 2_000_000n }), config).next.split("\n");
  // Page audit round 2, L-3: the co-signer's verify command is its own line, so it carries the flag too.
  expect(open.filter((x) => x.startsWith("npx tsx src/bundle-sell.ts")).length).toBe(2);
  for (const l of open.filter((x) => x.startsWith("npx tsx src/bundle-sell.ts"))) expect(l.endsWith(ANNOUNCED_PLACEHOLDER)).toBe(true);
  expect(open.find((x) => x.includes("--preflight"))).not.toMatch(/--fee-bps/);
  // Page audit round 2, L-1: check:fee is printed with the paths that work from tools/migrate-checks.
  expect(runbook(m({ phase: 0 }), config).next).toContain("(cd ../../migrate-web && npm run check:fee -- --plan ../tools/migrate-checks/plan.json --fee-bps <the bps in the step 4 announcement>)");
});
