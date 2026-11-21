/**
 * /team, read-only (PRD v1.9 §9.4): every immutable, the phase and totals, the owner Safe and its modules, the source pool, and the
 * runbook as a checklist read on chain with the next CLI command. It builds no transaction and signs nothing: there is no wallet here.
 */
import { useEffect, useState } from "react";
import { getAddress, type Address, type PublicClient } from "viem";
import { feePercent } from "@tools/fee.js";
import { ARC_OWNER_SAFE, ARC_PORTAL } from "@tools/migration-checks.js";
import { readPoolState, type PoolState } from "@tools/pool-state.js";
import { modulesProblem, readModules } from "@tools/safe-modules.js";
import type { PageConfig } from "../config";
import { PHASE, PHASES, SAFE_READS } from "../lib/abi";
import { explainError } from "../lib/errors";
import { amount as fmt, countdown, days, utc } from "../lib/format";
import { readMigration, type MigrationState } from "../lib/reads";
import { verifyMigration, type Verdict } from "../lib/safety";
import { plainText } from "../lib/text";

interface SafeInfo {
  threshold: bigint;
  owners: Address[];
  nonce: bigint;
  version: string;
  modules: Address[];
}

export type StepStatus = "done" | "next" | "pending" | "skipped" | "manual";
export interface RunbookStep {
  id: string;
  title: string;
  status: StepStatus;
  evidence: string;
}

/** Page audit round 2, M-1, kept by HH2: what /team prints for --fee-bps. Never a number: each signer types it from the announcement. */
export const ANNOUNCED_PLACEHOLDER = "<the bps in the step 4 announcement>";

/** HH2: the migration fee as /team shows it, from VITE_FEE_BPS (the plan's feeBps, default 0). The contract has no fee; the wallet is in the plan, not the page. */
export function teamFeeText(feeBps: bigint): string {
  return feeBps === 0n ? "0 bps (0%): no migration fee, so there is no step 7 and no fee wallet, and all of the sale's USDC goes into the launch" : `${feePercent(feeBps)} (${feeBps} bps) of the sale's proceeds, to the plan's fee wallet at step 7`;
}

/** The runbook (PRD v1.9 §5) with each step's status from the chain, and the command for the next one. */
export function runbook(m: MigrationState, config: PageConfig): { steps: RunbookStep[]; next: string } {
  const opened = m.phase !== PHASE.Created;
  // HH2 (PRD v2.1): the fee is the plan's feeBps, built in as VITE_FEE_BPS (default 0). At 0 there is no step 7, and no row for it.
  const waived = config.feeBps === 0n;
  const withdrawn = m.phase === PHASE.Withdrawn || m.phase === PHASE.Claiming || m.phase === PHASE.Burned;
  const claiming = m.phase === PHASE.Claiming || m.phase === PHASE.Burned;
  const cancelled = m.phase === PHASE.Cancelled;
  // R9-20: day 44 (depositEnd + cancelGrace) is the deadline for withdrawDeposits. It is a race, not a stop: after it,
  // withdrawDeposits still works until someone calls cancelStale(), which anyone may then do.
  const day44 = m.depositEnd + m.cancelGrace;
  const day44Passed = m.depositEnd !== 0n && m.now >= day44;
  const deadline = day44Passed
    ? `day 44 (${utc(day44)}) has passed: withdrawDeposits still works until someone calls cancelStale(), and anyone can call cancelStale() now`
    : `day 44, ${utc(day44)}, is the deadline: after it, withdrawDeposits still works only until someone calls cancelStale()`;
  const s = (cond: boolean, nextIf: boolean): StepStatus => (cancelled && !cond ? "skipped" : cond ? "done" : nextIf ? "next" : "pending");
  const steps: RunbookStep[] = [
    { id: "1", title: "Re-measure the pool at the snapshot block and re-run §4", status: opened ? "done" : "manual", evidence: opened ? "deposits are open, so the snapshot was taken" : "off chain: tools/migrate-checks g2-recovery" },
    { id: "2", title: "Snapshot with tools/migrate-snapshot (--other-lp include, O13)", status: opened ? "done" : "manual", evidence: opened ? `root ${m.merkleRoot} at block ${m.snapshotBlock}` : "off chain: run tools/migrate-snapshot twice at the same block, --out snapshot-a and --out snapshot-b (one folder each: a second run into the same folder overwrites the first), and compare the two roots" },
    { id: "3", title: "Deploy through the script; preflight; open-check; the Safe calls openDeposits", status: s(opened, !opened), evidence: opened ? `phase ${PHASES[m.phase]}, depositEnd ${utc(m.depositEnd)}, URI ${m.snapshotUri}` : "the migration is deployed and pinned; deposits not open" },
    { id: "4", title: "Announce", status: opened ? "done" : "pending", evidence: "off chain" },
    { id: "5-6", title: "Day 14 or later: the bundled withdrawDeposits + sale (bundle-sell), or cancel()", status: cancelled ? "done" : s(withdrawn, m.phase === PHASE.Open), evidence: cancelled ? "cancelled" : withdrawn ? `withdrawn ${fmt(m.withdrawnAmount, m.old.decimals, m.old.symbol)}` : m.phase === PHASE.Open ? `deposit window ${countdown(m.depositEnd, m.now)}; ${deadline}` : "" },
    // HH3/HH6 (C1): the checkpoint at the Safe's sale (lowest balance from the window start up to the sale), uploaded by the Safe with
    // its lateTotal (HH5) before depositNewToken, which refuses without one.
    { id: "6a", title: "Eligibility checkpoint at the Safe's sale: migrate-snapshot checkpoint, then the Safe calls addEligibilityRoot(root, saleBlock, lateTotal) (eligibility-root)", status: claiming ? "done" : cancelled ? "skipped" : withdrawn ? "next" : "pending", evidence: m.eligibilityRoots.length > 0 ? `${m.eligibilityRoots.length} root(s); the latest states lateTotal ${m.eligibilityRoots[m.eligibilityRoots.length - 1].lateTotal}` : "no root yet: depositNewToken refuses until there is one (NoEligibilityRoot)" },
    ...(waived
      ? []
      : [{ id: "7", title: `The ${feePercent(config.feeBps)} fee (${config.feeBps} bps) to the fee wallet (check-launch --step7; the plan needs feeBps and feeWallet, O3, here)`, status: claiming ? "done" : cancelled ? "skipped" : withdrawn ? "next" : "pending", evidence: claiming ? "claims are open, so step 9 ran after it" : "not readable from the migration alone: check-launch reads it from plan.json's feeTx" } as RunbookStep]),
    { id: "8", title: "Portal 9 launch from the Safe: build-launch, then the USDC approval (check-launch --approve) and the launch (check-launch --tx)", status: claiming ? "done" : cancelled ? "skipped" : "pending", evidence: claiming ? `new token ${m.newToken}` : "not readable from the migration alone until step 9" },
    { id: "9", title: "Approve and depositNewToken (plan-step10)", status: s(claiming, withdrawn), evidence: claiming ? `rateWad ${m.rateWad} = floor(C * 1e18 / (D + L)), outstanding ${m.outstanding}, late reserve ${m.lateReserveInitial} (lateTotal ${m.lateTotal})` : "" },
    { id: "10", title: "Claims and late claims for 90 days, then anyone calls burnAll()", status: m.phase === PHASE.Burned ? "done" : claiming ? "next" : cancelled ? "skipped" : "pending", evidence: claiming ? `burnAt ${countdown(m.burnAt, m.now)}` : "" },
  ];
  const base = `--migration ${config.migration} --safe ${ARC_OWNER_SAFE} --portal ${ARC_PORTAL} --migration-deploy-tx ${config.deployTx ?? "<step 3 hash>"}`;
  let next: string;
  if (m.phase === PHASE.Created) next = `npx tsx src/plan-step10.ts --preflight ${base}\n# HH2: open-check prints the plan's migration fee (absent feeBps is 0); it is what step 4 announces. After every page build, from tools/migrate-checks: (cd ../../migrate-web && npm run check:fee -- --plan ../tools/migrate-checks/plan.json --fee-bps <the bps in the step 4 announcement>)\nnpx tsx src/open-check.ts ${base} --snapshot proofs.json --uri <exact URI> --plan plan.json --tx proposed.json\n# before deposits open (R9-03, R9-05): dry-run steps 5 to 9 end to end on a fork, build-launch included, with a placeholder name, ticker and payout wallet in the rehearsal's plan: npm run rehearse:live (build-launch's own build mode needs a Withdrawn migration)`;
  else if (m.phase === PHASE.Open && m.now < m.depositEnd) next = `# deposits close ${utc(m.depositEnd)}; ${deadline}. Then:\nnpx tsx src/plan-step10.ts --preflight ${base}\nnpx tsx src/bundle-sell.ts ${base} --plan plan.json --builder-json batch.json --json batch-full.json`;
  else if (m.phase === PHASE.Open) next = `# ${deadline}\nnpx tsx src/plan-step10.ts --preflight ${base}\nnpx tsx src/bundle-sell.ts ${base} --plan plan.json --builder-json batch.json --flat-json batch.flat.json --json batch-full.json\n# each other signer, on the flat file (a builder export needs --safe-tx-gas <the printed safeTxGas>):\nnpx tsx src/bundle-sell.ts ${base} --plan plan.json --verify-tx batch.flat.json`;
  else if (m.phase === PHASE.Withdrawn) next = [
    "# step 6a (HH3, HH6, HH5), before step 9: the checkpoint at the Safe's sale (each address's lowest KAIRO from the window start up to the sale transaction), from tools/migrate-snapshot, then the Safe's addEligibilityRoot(root, saleBlock, lateTotal)",
    "(cd ../migrate-snapshot && npm run checkpoint -- --snapshot <snapshot folder> --migration " + config.migration + " --sale-tx <hash> --out checkpoint-0)",
    `npx tsx src/eligibility-root.ts ${base} --checkpoint ../migrate-snapshot/checkpoint-0 --snapshot proofs.json --plan plan.json --sale-tx <hash> --json root-tx.json`,
    "# each signer, on the transaction they were handed; a second person first re-runs the checkpoint command and compares the root:",
    `npx tsx src/eligibility-root.ts ${base} --checkpoint ../migrate-snapshot/checkpoint-0 --snapshot proofs.json --plan plan.json --sale-tx <hash> --verify-tx root-tx.json`,
    "# --ack-usdc-left: the exact raw USDC the Safe holds beyond the sale. Re-read the Safe's balance before each run; 0 once its own 30 USDC was moved out before step 5.",
    ...(waived
      ? ["# no step 7: the migration fee is 0 (plan.json's feeBps is 0 or absent, with no feeWallet and no feeTx). Step 8 follows the sale.", "# step 8: the full plan (name, symbol, payoutWallet, feeBps 0). Under R9-05's fallback (KAIRO's own name and ticker, byte for byte) add --ack-old-symbol to build-launch and to both check-launch runs"]
      : [
          `# step 7: plan.json needs the feeBps open-check printed at step 3 and feeWallet (O3); name, symbol and payoutWallet may still be missing. This page was built with ${config.feeBps} bps: if open-check's fee line differs, stop`,
          "npx tsx src/check-launch.ts --fee-expected --plan plan.json --json fee.json --ack-usdc-left <raw>",
          "npx tsx src/check-launch.ts --step7 fee.json --plan plan.json --ack-usdc-left <raw>",
          "# step 8: the full plan (name, symbol, payoutWallet, and feeTx from step 7). Under R9-05's fallback (KAIRO's own name and ticker, byte for byte) add --ack-old-symbol to build-launch and to both check-launch runs",
        ]),
    "npx tsx src/build-launch.ts --mine-salts --plan plan.json --out salts.json",
    "npx tsx src/build-launch.ts --plan plan.json --salts salts.json --out launch.json --approve-json approve.json --builder-json launch.builder.json --ack-usdc-left <raw>",
    "npx tsx src/check-launch.ts --approve approve.json --plan plan.json --ack-usdc-left <raw>",
    "npx tsx src/check-launch.ts --tx launch.json --plan plan.json --ack-usdc-left <raw>",
    "# step 9",
    `npx tsx src/plan-step10.ts ${base} --new-token <addr> --new-tokens-held <raw> --sale-tx <hash> --launch-tx <hash> --plan plan.json --json plan9.json`,
    "# each other signer (R9-26), on the deposit they were handed:",
    `npx tsx src/plan-step10.ts ${base} --new-token <addr> --new-tokens-held <raw> --sale-tx <hash> --launch-tx <hash> --plan plan.json --verify-tx proposed-deposit.json`,
  ].join("\n");
  else if (m.phase === PHASE.Claiming && m.now < m.burnAt) next = `# claims are open until ${utc(m.burnAt)}. A late claim pays a fixed amount (75% of the on-time rate), limit-capped:\nnpx tsx src/late-quote.ts --migration ${config.migration} --amount <raw>`;
  else if (m.phase === PHASE.Claiming) next = `# anyone: burnAll() on ${config.migration}`;
  else next = "# nothing: the migration is over";
  // HH2's anti-stale guard: every tool that spends or checks the Safe's USDC takes --fee-bps. Page audit round 2, M-1: it is a
  // placeholder, never this page's VITE_FEE_BPS, because check:fee ties the page to the plan, and the guard must not rest on the plan.
  const announcedLines = next.split("\n").map((line) => (/^npx tsx src\/(bundle-sell|sell-floor|check-launch|build-launch|plan-step10)\.ts /.test(line) && !/--preflight|--mine-salts/.test(line) ? `${line} --fee-bps ${ANNOUNCED_PLACEHOLDER}` : line));
  if (announcedLines.some((l) => l.includes(ANNOUNCED_PLACEHOLDER))) announcedLines.unshift(`# ${ANNOUNCED_PLACEHOLDER}: the fee in bps from the step 4 announcement, typed by each signer from the announcement itself. Do not copy it from this page or from plan.json.`);
  next = announcedLines.join("\n");
  return { steps, next };
}

/**
 * R10-27: the symbol shown is filtered to plain text (lib/text.ts). When that changed the on-chain string (invisible, control or
 * look-alike characters stripped), /team says so instead of showing a clean symbol that isn't the token's.
 */
export function strippedSymbolNote(t: { symbol: string; rawSymbol?: string }): string | null {
  if (t.rawSymbol === undefined || t.rawSymbol === t.symbol) return null;
  const escaped = [...t.rawSymbol].map((c) => (/^[\x20-\x7e]$/.test(c) ? c : `\\u{${c.codePointAt(0)!.toString(16)}}`)).join("");
  return `STRIPPED: the on-chain symbol is "${escaped}" (${[...t.rawSymbol].length} characters), shown filtered as ${JSON.stringify(t.symbol)}. A launched symbol with hidden characters is not what the plan named: check the launch.`;
}

/** M1.10, R9-27: the threshold and every owner's address, not only "N of M". */
export function SafeOwners({ owners, threshold }: { owners: readonly Address[]; threshold: bigint }) {
  return (
    <>
      <dt>Threshold</dt>
      <dd data-testid="team-threshold">
        {threshold.toString()} of {owners.length}
      </dd>
      <dt>Owners</dt>
      <dd>
        <ul data-testid="team-owners">
          {owners.map((o) => (
            <li key={o} className="mono">
              {o}
            </li>
          ))}
        </ul>
      </dd>
    </>
  );
}

export function Team({ config, read }: { config: PageConfig; read: PublicClient }) {
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [m, setM] = useState<MigrationState | null>(null);
  const [safe, setSafe] = useState<SafeInfo | null>(null);
  const [pool, setPool] = useState<PoolState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const v = await verifyMigration(read, config.migration, config.deployTx);
        if (!live) return;
        setVerdict(v);
        const state = await readMigration(read, config.migration);
        if (!live) return;
        setM(state);
        const owner = state.owner;
        const r = <T,>(functionName: string) => read.readContract({ address: owner, abi: SAFE_READS, functionName: functionName as never, blockNumber: state.block }) as Promise<T>;
        const [threshold, owners, nonce, version, modules] = await Promise.all([r<bigint>("getThreshold"), r<Address[]>("getOwners"), r<bigint>("nonce"), r<string>("VERSION"), readModules(read, owner, state.block)]);
        if (!live) return;
        setSafe({ threshold, owners: owners.map((o) => getAddress(o)), nonce, version: plainText(version, 12), modules });
        const p = await readPoolState(read, state.sourcePool, state.block);
        if (live) setPool(p);
      } catch (e) {
        if (live) setError(explainError(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [read, config.migration, config.deployTx]);

  const stated = config.allowedModules;
  const moduleIssue = safe ? (stated === null ? (safe.modules.length > 0 ? "no allowedModules list was stated for this page, so every module is flagged" : null) : modulesProblem(safe.modules, stated)) : null;
  const plan = m ? runbook(m, config) : null;

  return (
    <main>
      <header className="bar">
        <h1>Argus Migrate · team</h1>
        <nav>
          <a href="/">Holder</a> · <a href="/team">Team (read-only)</a>
        </nav>
        <p className="muted">Read-only. This page builds no transaction and signs nothing.</p>
      </header>
      {verdict && !verdict.ok && (
        <section className="refused" data-testid="team-refused">
          <h2>Pin check failed</h2>
          <p>{verdict.reason}</p>
        </section>
      )}
      {error && <p className="refused">{error}</p>}
      {/* Page audit round 1, L-4: nothing about a contract that failed the pin check, so no runbook or command reads as its. */}
      {m && verdict?.ok === true && (
        <>
          <section>
            <h2>
              Phase: <span data-testid="team-phase">{PHASES[m.phase]}</span>
            </h2>
            <p className="muted">Read at block {m.block.toString()}, chain time {utc(m.now)}</p>
            {/* HH1 page audit round 1, L-1: the fee is a build setting, not on chain, so it is not listed with the immutables. */}
            <h3>Fee (build setting VITE_FEE_BPS, not on chain)</h3>
            <p data-testid="team-fee">{teamFeeText(config.feeBps)}</p>
            <p className="muted">It must equal plan.json's feeBps and open-check's Fee line. After every build, from tools/migrate-checks: {"(cd ../../migrate-web && npm run check:fee -- --plan ../tools/migrate-checks/plan.json --fee-bps <the bps in the step 4 announcement>)"} refuses a build that differs. This figure is what the page shows; the signing tools' --announced-fee-bps comes from the step 4 announcement, not from here.</p>
            <h3>Immutables</h3>
            <dl className="grid">
              <dt>Migration</dt><dd className="mono">{config.migration}</dd>
              <dt>owner</dt><dd className="mono">{m.owner} {m.owner === ARC_OWNER_SAFE ? "(the pinned Safe)" : "(NOT the pinned Safe)"}</dd>
              <dt>portal</dt><dd className="mono">{m.portal} {m.portal === ARC_PORTAL ? "(the pinned Portal)" : "(NOT the pinned Portal)"}</dd>
              <dt>oldToken</dt><dd className="mono">{m.oldToken} ({m.old.symbol})</dd>
              <dt>quoteToken</dt><dd className="mono">{m.quoteToken}</dd>
              <dt>sourcePool</dt><dd className="mono">{m.sourcePool}</dd>
              <dt>depositDuration</dt><dd>{days(m.depositDuration)}</dd>
              <dt>claimDuration</dt><dd>{days(m.claimDuration)}</dd>
              <dt>cancelGrace</dt><dd>{days(m.cancelGrace)}</dd>
              <dt>latePenaltyBps</dt><dd>{m.latePenaltyBps}</dd>
            </dl>
            <h3>State and totals</h3>
            <dl className="grid">
              <dt>merkleRoot</dt><dd className="mono">{m.merkleRoot}</dd>
              <dt>snapshotBlock</dt><dd>{m.snapshotBlock.toString()}</dd>
              <dt>snapshotUri</dt><dd className="mono">{m.snapshotUri || "(none)"}</dd>
              <dt>depositEnd</dt><dd>{utc(m.depositEnd)}</dd>
              <dt>cancelStale opens</dt><dd>{m.depositEnd === 0n ? "not set" : utc(m.depositEnd + m.cancelGrace)}</dd>
              <dt>claimStart / burnAt</dt><dd>{utc(m.claimStart)} / {utc(m.burnAt)}</dd>
              <dt>totalDeposited</dt><dd data-testid="team-total-deposited">{fmt(m.totalDeposited, m.old.decimals, m.old.symbol)}</dd>
              <dt>withdrawnAmount</dt><dd>{fmt(m.withdrawnAmount, m.old.decimals, m.old.symbol)}</dd>
              <dt>totalRefunded</dt><dd>{fmt(m.totalRefunded, m.old.decimals, m.old.symbol)}</dd>
              <dt>newToken</dt><dd className="mono" data-testid="team-new-token">{m.fresh ? `${m.newToken} (${m.fresh.symbol})` : "(none yet)"}{m.fresh && strippedSymbolNote(m.fresh) && <span className="refused" data-testid="team-symbol-stripped"> {strippedSymbolNote(m.fresh)}</span>}</dd>
              <dt>rateWad</dt><dd>{m.rateWad.toString()}</dd>
              <dt>newTokenDeposited / outstanding</dt><dd>{m.newTokenDeposited.toString()} / {m.outstanding.toString()}</dd>
              <dt>totalClaimed</dt><dd>{m.totalClaimed.toString()}</dd>
              <dt>lateTotal (L)</dt><dd data-testid="team-late-total">{m.lateTotal.toString()}</dd>
              <dt>late reserve: initial / left</dt><dd data-testid="team-late-reserve">{m.lateReserveInitial.toString()} / {m.lateReserve.toString()}</dd>
              <dt>late: deposited (sent to dEaD) / paid / penalty held</dt><dd>{m.totalLateDeposited.toString()} / {m.totalLatePaid.toString()} / {m.totalPenaltyHeld.toString()}</dd>
              <dt>eligibility roots</dt><dd data-testid="team-roots">{m.eligibilityRoots.length === 0 ? "none" : m.eligibilityRoots.map((r, i) => `#${i} block ${r.checkpointBlock} lateTotal ${r.lateTotal}`).join("; ")}</dd>
            </dl>
          </section>
          <section data-testid="team-safe">
            <h2>Owner Safe</h2>
            {safe ? (
              <dl className="grid">
                <dt>Address</dt><dd className="mono">{m.owner}</dd>
                <dt>Version</dt><dd>{safe.version}</dd>
                <SafeOwners owners={safe.owners} threshold={safe.threshold} />
                <dt>Nonce</dt><dd>{safe.nonce.toString()}</dd>
                <dt>Modules</dt>
                <dd data-testid="team-modules">
                  {safe.modules.length === 0 ? "none" : (
                    <ul>
                      {safe.modules.map((mod) => (
                        <li key={mod} className="mono">
                          {mod} {stated !== null && stated.includes(mod) ? "(stated)" : <strong className="flag">NOT STATED</strong>}
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </dl>
            ) : (
              <p>Reading the Safe…</p>
            )}
            {moduleIssue && <p className="warn" data-testid="team-modules-flag">{moduleIssue}</p>}
          </section>
          <section>
            <h2>Source pool</h2>
            {pool ? (
              <dl className="grid">
                <dt>Pool</dt><dd className="mono">{pool.pool}</dd>
                <dt>token0 / token1</dt><dd className="mono">{pool.token0} / {pool.token1}</dd>
                <dt>fee</dt><dd>{pool.feePips} pips</dd>
                <dt>tick / sqrtPriceX96</dt><dd>{pool.tick} / {pool.sqrtPriceX96.toString()}</dd>
                <dt>liquidity</dt><dd>{pool.liquidity.toString()}</dd>
                <dt>initialized ticks below</dt><dd>{pool.initialized.length}</dd>
              </dl>
            ) : (
              <p>Reading the pool…</p>
            )}
          </section>
          {plan && (
            <section data-testid="team-runbook">
              <h2>Runbook (PRD v1.9 §5)</h2>
              <ol className="runbook">
                {plan.steps.map((st) => (
                  <li key={st.id} data-status={st.status}>
                    <span className={`badge ${st.status}`}>{st.status}</span> <strong>{st.id}.</strong> {st.title}
                    {st.evidence && <div className="muted">{st.evidence}</div>}
                  </li>
                ))}
              </ol>
              <h3>Next command (machine: the operator's Mac, in tools/migrate-checks, with ARC_RPC_URL set)</h3>
              <pre data-testid="team-next">{plan.next}</pre>
              <p className="muted">Every Safe-transaction tool needs --plan plan.json, whose allowedModules must state the owner Safe's modules exactly (PRD v1.9 DD3).</p>
            </section>
          )}
        </>
      )}
    </main>
  );
}
