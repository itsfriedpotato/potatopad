import { useEffect, useMemo, useState } from "react";
import type { Address, Chain, PublicClient } from "viem";
import { useAccount, useConnect, useDisconnect, useWalletClient } from "wagmi";
import { latePayout, lateShare, payoutProblem } from "../lib/late";
import { KEEP_KAIRO_WARNING, KEEP_LP_WARNING, lateLimit, limitSentence, NO_CHECKPOINT_YET, type LateLimit } from "../lib/eligibility";
import { LP_CREDIT_WARNING, lateRateSentence, sharedRateWarning, feeWarning, usdcFlowWarning, deadlineDay, withdrawDeadlineText, withdrawDeadlineWarning } from "../lib/wording";
import { newSymbolCheck, newTokenLabel, revealSymbol } from "../lib/token-label";
import { contractHolderWarning, isContractHolder } from "../lib/contract-holder";
import { ContractHolder } from "./ContractHolder";
import type { PageConfig } from "../config";
import { PHASE, PHASES } from "../lib/abi";
import { amount as fmt, bps, countdown, parseAmount, utc } from "../lib/format";
import { chainProblem, type Eligibility } from "../lib/safety";
import type { MigrationState, WalletState } from "../lib/reads";
import { holderPanel } from "./panel";
import { burnAllEarlySentence, burnAllGate } from "../lib/gating";
import { explainError } from "../lib/errors";
import { BURN_WARNING_SECONDS } from "../lib/stage";
import { useTicker } from "../hooks/useTicker";
import { useMigration } from "../hooks/useMigration";
import { runBurn, runDeposit, runLateClaim, runSimple, useSend, type SendContext } from "../hooks/useActions";

/** The day-90 warning starts this long before the burn. Now defined in lib/stage.ts; re-exported for callers of this module. */
export { BURN_WARNING_SECONDS };

interface Props {
  config: PageConfig;
  read: PublicClient;
  chain: Chain;
}

export function Holder({ config, read, chain }: Props) {
  const { address, chainId: walletChainId, isConnected } = useAccount();
  const { connectors, connect, error: connectError } = useConnect();
  // A wallet on a chain this page doesn't configure can fail to connect at all. Its chain is asked of the wallet only to say so.
  const [refusedWalletChain, setRefusedWalletChain] = useState<number | null>(null);
  const { disconnect } = useDisconnect();
  const { data: wallet } = useWalletClient();
  // The tick, the contract check, the reads and the snapshot and checkpoint files live in hooks/useTicker.ts and hooks/useMigration.ts,
  // moved there as they were. This view is migration 1 with the connected wallet as its subject.
  const entry = useMemo(() => ({ address: config.migration, deployTx: config.deployTx, snapshotUrl: config.snapshotUrl, usdcMigrated: null }), [config.migration, config.deployTx, config.snapshotUrl]);
  const ticker = useTicker(read);
  const { refresh, mcProblem } = ticker;
  const engine = useMigration({ read, entry, subject: address ?? null, ticker });
  const { verdict, m, w, loadError, snapshotText, snapshotError, eligibility, checkpointError } = engine;

  // R9-16: is the connected wallet itself a contract (a Safe or a smart account, not an EIP-7702 delegated EOA)?
  const [connectedContract, setConnectedContract] = useState<Address | null>(null);
  useEffect(() => {
    setConnectedContract(null);
    if (!address) return;
    let live = true;
    read.getCode({ address }).then((code) => live && setConnectedContract(isContractHolder(code) ? address : null), () => undefined);
    return () => {
      live = false;
    };
  }, [read, address]);

  const wrongChain = m ? chainProblem(isConnected ? walletChainId : (refusedWalletChain ?? undefined), m.chainId) : null;

  return (
    <main>
      <header className="bar">
        <h1>Argus Migrate</h1>
        <nav>
          <a href="/">Holder</a> · <a href="/team">Team (read-only)</a>
        </nav>
        <div className="wallet">
          {isConnected && address ? (
            <>
              <span data-testid="wallet-address" className="mono">{address}</span>
              <button onClick={() => disconnect()}>Disconnect</button>
            </>
          ) : (
            connectors.slice(0, 1).map((c) => (
              <button
                key={c.uid}
                data-testid="connect"
                onClick={() =>
                  connect(
                    { connector: c },
                    {
                      onError: async () => {
                        try {
                          const provider = (await c.getProvider()) as { request: (a: { method: string }) => Promise<string> };
                          setRefusedWalletChain(Number.parseInt(await provider.request({ method: "eth_chainId" }), 16));
                        } catch {
                          setRefusedWalletChain(null);
                        }
                      },
                      onSuccess: () => setRefusedWalletChain(null),
                    },
                  )
                }
              >
                Connect wallet
              </button>
            ))
          )}
        </div>
      </header>

      {mcProblem && (
        <section className="refused" data-testid="multicall-refused">
          <h2>This page can't read this chain</h2>
          <p>{mcProblem}</p>
        </section>
      )}
      {verdict === null && !mcProblem && <p>Checking the migration contract…</p>}
      {verdict && !verdict.ok && verdict.ownerOnly && (
        <section className="refused" data-testid="owner-warning">
          <h2>Warning: this migration's ownership is moving away from the pinned Safe</h2>
          <p>{verdict.reason}</p>
          <p>The contract is still the audited ArgusMigration. Deposits and late claims are not offered. You can still claim, take a refund, cancel a stale migration, or burn what's left after the claim window: none of those gives the owner anything.</p>
        </section>
      )}
      {verdict && !verdict.ok && !verdict.ownerOnly && (
        <section className="refused" data-testid="migration-refused">
          <h2>This page refuses this migration</h2>
          <p>{verdict.reason}</p>
          <p>Nothing is offered. The address this page was built with isn't the audited ArgusMigration on Arc's pinned Portal 9 line and owner Safe.</p>
        </section>
      )}
      {loadError && <p className="refused">{loadError}</p>}

      {(verdict?.ok || (verdict && !verdict.ok && verdict.ownerOnly)) && m && (
        <>
          <Status m={m} config={config} />
          {wrongChain ? (
            <section className="refused" data-testid="wrong-chain">
              <h2>Wrong network</h2>
              <p>{wrongChain}</p>
            </section>
          ) : !isConnected || !address ? (
            <section>
              {connectError && <p className="refused" data-testid="connect-error">{explainError(connectError)}</p>}
              <p>Connect a wallet to see your snapshot balance and what you can do.</p>
            </section>
          ) : (
            <>
              {connectedContract === address && (
                <p className="warn" data-testid="connected-is-contract">
                  This wallet ({address}) is a contract, such as a Safe or a smart account. The buttons below send through your wallet's provider, which may not work for a contract; the read-only panel below shows the exact calls to submit through the contract's own wallet instead.
                </p>
              )}
              {/* R9-18: keyed by account, so nothing one account was told (an approval that "still stands") survives a wallet switch. */}
              <WalletPanel key={`w-${address}`} m={m} w={w && w.address === address ? w : null} eligibility={eligibility} snapshotError={snapshotError} checkpoints={engine.checkpoints} checkpointError={checkpointError} ownerProblem={verdict && !verdict.ok ? verdict.reason : null} config={config} read={read} chain={chain} wallet={wallet ?? null} account={address} onDone={refresh} />
              {/* M1.9: burnAll() needs no snapshot entry, so any connected wallet sees it, whatever the snapshot file says. */}
              <BurnAll key={`b-${address}`} m={m} w={w && w.address === address ? w : null} eligibility={eligibility} snapshotError={snapshotError} ownerProblem={verdict && !verdict.ok ? verdict.reason : null} config={config} read={read} chain={chain} wallet={wallet ?? null} account={address} onDone={refresh} />
            </>
          )}
          {m.phase !== PHASE.Created && <ContractHolder m={m} config={config} read={read} snapshotText={snapshotText} snapshotError={snapshotError} connected={connectedContract} ownerProblem={verdict && !verdict.ok ? verdict.reason : null} />}
          <Warnings m={m} config={config} />
        </>
      )}
    </main>
  );
}

/** R9-14: the new token's name wherever it appears: the symbol (invisible characters shown, never stripped), its full address, any flag. */
export function freshLabel(m: MigrationState): string {
  if (!m.fresh) return "new token";
  const raw = m.fresh.rawSymbol ?? m.fresh.symbol;
  return newTokenLabel(raw, m.newToken, newSymbolCheck(raw, m.old.rawSymbol ?? m.old.symbol));
}

function Status({ m, config }: { m: MigrationState; config: PageConfig }) {
  const staleOpens = m.depositEnd === 0n ? 0n : m.depositEnd + m.cancelGrace;
  const day = deadlineDay(m.depositDuration, m.cancelGrace);
  const freshRaw = m.fresh ? (m.fresh.rawSymbol ?? m.fresh.symbol) : null;
  const flags = freshRaw === null ? null : newSymbolCheck(freshRaw, m.old.rawSymbol ?? m.old.symbol);
  const burnSoon = m.phase === PHASE.Claiming && m.burnAt > m.now && m.burnAt - m.now <= BURN_WARNING_SECONDS;
  const burnPassed = m.phase === PHASE.Claiming && m.burnAt <= m.now;
  return (
    <section>
      <h2>
        Phase: <span data-testid="phase">{PHASES[m.phase] ?? `unknown (${m.phase})`}</span>
      </h2>
      <p className="muted">
        Migration <span className="mono">{config.migration}</span> · read at block {m.block.toString()} · chain time {utc(m.now)}
      </p>
      <dl className="grid">
        <dt>Deposit window ends</dt>
        <dd data-testid="deposit-end">{countdown(m.depositEnd, m.now)}</dd>
        <dt>Deadline for the Safe to withdraw (day {day})</dt>
        <dd data-testid="withdraw-deadline">{staleOpens === 0n ? `not set: day ${day} after deposits open` : withdrawDeadlineText(day, countdown(staleOpens, m.now))}</dd>
        <dt>Claim window / burn</dt>
        <dd data-testid="burn-at">{m.burnAt === 0n ? `${(Number(m.claimDuration) / 86_400).toFixed(0)} days from when the new token is deposited` : countdown(m.burnAt, m.now)}</dd>
        {m.fresh && (
          <>
            <dt>New token</dt>
            <dd className="mono" data-testid="new-token">{freshLabel(m)}</dd>
          </>
        )}
      </dl>
      {flags && freshRaw !== null && flags.flags.length > 0 && (
        <p className="refused" data-testid="new-token-flagged">
          Warning: the new token's symbol is flagged: {flags.reasons.join("; ")}. As the token returns it, with invisible characters shown, it reads {revealSymbol(freshRaw)}. Check the new token's address, {m.newToken}, against the one the team published before you claim, trade or approve anything.
        </p>
      )}
      {burnSoon && (
        <p className="warn" data-testid="burn-warning">
          The claim window closes {countdown(m.burnAt, m.now)}. After that, anyone can call burnAll() and every unclaimed new token, and every old token still in the contract, goes to the burn address. Claim before then.
        </p>
      )}
      {burnPassed && (
        <p className="warn" data-testid="burn-passed">
          The claim window has closed. Nothing can be claimed; anyone can now burn what is left.
        </p>
      )}
    </section>
  );
}

function Warnings({ m, config }: { m: MigrationState; config: PageConfig }) {
  const staleOpens = m.depositEnd === 0n ? null : m.depositEnd + m.cancelGrace;
  const penalty = bps(m.latePenaltyBps);
  const day = deadlineDay(m.depositDuration, m.cancelGrace);
  return (
    <section data-testid="warnings">
      <h2>What to know</h2>
      <ul>
        <li>Deposits are final. The Portal 9 admin Safe can cancel and refund everyone, but only before it withdraws the deposits.</li>
        <li>There is no minimum deposit.</li>
        <li>{config.carryOverText}.</li>
        <li data-testid="w9">You can deposit up to your snapshot balance.</li>
        <li data-testid="keep-kairo-warning">{KEEP_KAIRO_WARNING}</li>
        <li data-testid="keep-lp-warning">{KEEP_LP_WARNING}</li>
        <li data-testid="shared-rate">{sharedRateWarning(lateShare(m.latePenaltyBps), Number(m.claimDuration / 86_400n))}</li>
        <li>If you don't deposit, you get less: a late claim pays {lateShare(m.latePenaltyBps)} of the on-time rate, and only until the claim window closes.</li>
        <li data-testid="fee">{feeWarning(config.feeBps)}</li>
        <li data-testid="usdc-flow">{usdcFlowWarning(config.feeBps)}</li>
        <li data-testid="lp-credit">{LP_CREDIT_WARNING}</li>
        <li data-testid="contract-holders">{contractHolderWarning(m.snapshotBlock, m.old.symbol)}</li>
        <li>Unclaimed new tokens burn {(Number(m.claimDuration) / 86_400).toString()} days after claims open ({m.burnAt === 0n ? "the date is set when the new token is deposited" : utc(m.burnAt)}).</li>
        <li>From the Safe's withdrawal until it deposits the new token, the Portal 9 admin Safe holds the depositors' value. Nothing on chain forces that deposit (AR-1).</li>
        <li data-testid="withdraw-deadline-warning">{withdrawDeadlineWarning(day, staleOpens === null ? null : utc(staleOpens))}</li>
        <li data-testid="aa4">
          {/* Tools audit round 1, L-4: once the rate is fixed on chain, the sentence is the chain's, not the build-time estimate. */}
          {m.rateWad > 0n && m.fresh
            ? `Late claims pay ${lateShare(m.latePenaltyBps)} of the on-time rate: ${fmt((m.rateWad * BigInt(10_000 - m.latePenaltyBps)) / 10_000n, m.fresh.decimals, freshLabel(m))} per whole ${m.old.symbol} (on time: ${fmt(m.rateWad, m.fresh.decimals, freshLabel(m))}), fixed when claims opened.`
            : `Late claims pay ${config.lateRateText}.`}{" "}
          The {penalty} penalty stays in the contract and burns with everything else; nobody can withdraw it.
        </li>
      </ul>
    </section>
  );
}

interface WalletProps {
  m: MigrationState;
  w: WalletState | null;
  eligibility: Eligibility | null;
  snapshotError: string | null;
  config: PageConfig;
  read: PublicClient;
  chain: Chain;
  wallet: import("viem").WalletClient | null;
  account: Address;
  onDone: () => void;
  /** Page audit round 3, M-1: the owner check failed (and only it). Only claim, refund and cancelStale are offered. */
  ownerProblem?: string | null;
  /** HH3: the loaded checkpoint files, one per on-chain root in index order; null until loaded. */
  checkpoints?: string[] | null;
  checkpointError?: string | null;
}

function WalletPanel(p: WalletProps) {
  const { m, w, eligibility, snapshotError } = p;
  if (m.phase === PHASE.Created) return <section><p>Deposits haven't opened yet.</p></section>;
  // Page audit round 2, M-1: claim, refund and cancelStale need no proof, so the snapshot's state never hides them.
  const plan = holderPanel({ m, w, eligibility, snapshotError, ownerProblem: p.ownerProblem ?? null });
  if (!plan.full || !eligibility || eligibility.kind !== "eligible") {
    const note = plan.snapshotNote;
    return (
      <>
        {note?.kind === "error" && <section className="refused" data-testid="snapshot-error"><p>{note.text}</p><p>Deposits and late claims need the snapshot file. Claims, refunds and cancelling a stale migration don't.</p></section>}
        {note?.kind === "refused" && (
          <section className="refused" data-testid="snapshot-refused">
            <h2>Snapshot refused</h2>
            <p>{note.text}</p>
            <p>Deposits and late claims need the published snapshot. Claims, refunds and cancelling a stale migration don't.</p>
          </section>
        )}
        {note?.kind === "not-in-snapshot" && (
          <section data-testid="not-eligible">
            <h2>Not eligible</h2>
            <p>This wallet isn't in the snapshot taken at block {m.snapshotBlock.toString()}, so it can't deposit or late-claim.</p>
          </section>
        )}
        {note?.kind === "loading" && !w && <section><p>Reading your position…</p></section>}
        {w && plan.proofFree === "claim" && <Simple {...p} label="Claim my new tokens" fn="claim" testid="claim" note={`You deposited on time. You can claim ${m.fresh ? fmt(w.entitlement, m.fresh.decimals, freshLabel(m)) : w.entitlement.toString()}.`} />}
        {w && plan.proofFree === "refund" && <Simple {...p} label="Refund my deposit" fn="refund" testid="refund" note={`The migration was cancelled. Your ${fmt(w.deposited, m.old.decimals, m.old.symbol)} comes back to this wallet.`} />}
        {plan.proofFree === "cancelStale" && <CancelStale {...p} />}
      </>
    );
  }
  if (!w) return <section><p>Reading your position…</p></section>;
  const snap = eligibility.snapshotBalance;
  return (
    <section>
      <h2>Your position</h2>
      <dl className="grid">
        <dt>Snapshot balance</dt>
        <dd data-testid="snapshot-balance">{fmt(snap, m.old.decimals, m.old.symbol)}</dd>
        <dt>Deposited</dt>
        <dd data-testid="deposited">{fmt(w.deposited, m.old.decimals, m.old.symbol)}</dd>
        {w.lateDeposited > 0n && (
          <>
            <dt>Late-deposited</dt>
            <dd>{fmt(w.lateDeposited, m.old.decimals, m.old.symbol)}</dd>
          </>
        )}
        <dt>In your wallet</dt>
        <dd>{fmt(w.oldBalance, m.old.decimals, m.old.symbol)}</dd>
        {m.fresh && (
          <>
            <dt>New token in your wallet</dt>
            <dd data-testid="new-balance">{fmt(w.newBalance, m.fresh.decimals, freshLabel(m))}</dd>
          </>
        )}
      </dl>
      <Action {...p} snapshotBalance={snap} proof={eligibility.proof} />
    </section>
  );
}

function Action(p: WalletProps & { snapshotBalance: bigint; proof: `0x${string}`[] }) {
  const { m, w } = p;
  if (!w) return null;
  if (m.phase === PHASE.Open) {
    if (m.now >= m.depositEnd + m.cancelGrace) return <CancelStale {...p} />;
    if (m.now >= m.depositEnd) return <p data-testid="waiting">The deposit window has closed. The Safe now sells the deposits and launches the new token. Its deadline to withdraw the deposits is {utc(m.depositEnd + m.cancelGrace)} (day {deadlineDay(m.depositDuration, m.cancelGrace)}).</p>;
    return <Deposit {...p} />;
  }
  if (m.phase === PHASE.Cancelled) {
    if (w.deposited === 0n) return <p data-testid="nothing-to-refund">The migration was cancelled. This wallet deposited nothing, so there is nothing to refund.</p>;
    if (w.refunded) return <p data-testid="refunded">The migration was cancelled and your deposit has been refunded.</p>;
    return <Simple {...p} label="Refund my deposit" fn="refund" testid="refund" note={`The migration was cancelled. Your ${fmt(w.deposited, m.old.decimals, m.old.symbol)} comes back to this wallet.`} />;
  }
  if (m.phase === PHASE.Claiming) {
    if (m.now >= m.burnAt) return null;
    return (
      <>
        {w.deposited > 0n && !w.claimed && (
          <Simple {...p} label="Claim my new tokens" fn="claim" testid="claim" note={`You deposited on time. You can claim ${m.fresh ? fmt(w.entitlement, m.fresh.decimals, freshLabel(m)) : w.entitlement.toString()}.`} />
        )}
        {w.claimed && <p data-testid="claimed">You have claimed.</p>}
        <LateClaim {...p} />
      </>
    );
  }
  if (m.phase === PHASE.Withdrawn) return <p data-testid="waiting">The Safe has withdrawn the deposits and is selling them and launching the new token. Claims open when it deposits the new token.</p>;
  if (m.phase === PHASE.Burned) return <p>The migration is over: what was left has been burned.</p>;
  return null;
}

/** The send context for hooks/useActions.ts, where useSend, the exact approval and every send handler now live, moved as they were. */
const ctxOf = (p: WalletProps): SendContext => ({ read: p.read, chain: p.chain, wallet: p.wallet, account: p.account, migration: p.config.migration, deployTx: p.config.deployTx });

function Simple(p: WalletProps & { label: string; fn: string; testid: string; note: string }) {
  const s = useSend(ctxOf(p));
  return (
    <div className="action">
      <p>{p.note}</p>
      <button
        data-testid={p.testid}
        disabled={s.busy}
        onClick={s.guarded(async () => {
          await runSimple(s, ctxOf(p), p.fn, p.onDone);
        })}
      >
        {s.busy ? "Waiting for your wallet…" : p.label}
      </button>
      {s.message && <p data-testid={`${p.testid}-message`} className="note">{s.message}</p>}
    </div>
  );
}

function CancelStale(p: WalletProps) {
  return <Simple {...p} label="Cancel the migration (anyone can, now)" fn="cancelStale" testid="cancel-stale" note={`The Safe's deadline to withdraw the deposits (day ${deadlineDay(p.m.depositDuration, p.m.cancelGrace)}) has passed and it hasn't withdrawn. Anyone can now cancel the migration; then every depositor can take a refund. Until someone does, the Safe can still withdraw.`} />;
}

/**
 * M1.9: "Burn what's left". burnAll() is permissionless after burnAt (PRD §1 step 8, R-8): any connected wallet may send it, and it pays
 * nobody. Before burnAt it is refused with a sentence, not offered. Like every send, it is re-checked and simulated first (useSend).
 */
function BurnAll(p: WalletProps) {
  const gate = burnAllGate(p.m);
  const s = useSend(ctxOf(p));
  const [confirmed, setConfirmed] = useState(false);
  // Page audit M1.9 round 2, L-4: a tick is for one wallet and one attempt.
  useEffect(() => setConfirmed(false), [p.account]);
  if (!gate) return null;
  if (gate.kind === "early") {
    return (
      <section data-testid="burn-all-early">
        <h2>Burn what's left</h2>
        <p>
          {burnAllEarlySentence(utc(gate.burnAt))} That is {countdown(gate.burnAt, p.m.now)}.
        </p>
      </section>
    );
  }
  return (
    <section data-testid="burn-all">
      <h2>Burn what's left</h2>
      <p>
        The claim window closed {utc(p.m.burnAt)}. Anyone can now call burnAll(): every new token and every old token still in the migration goes to the burn address. Nobody receives anything, it can't be undone, and you pay the gas.
      </p>
      {/* Page audit M1.9 round 1, L-3: an irreversible action that pays nobody is styled as one, and asks for a deliberate tick. */}
      <label className="confirm">
        <input type="checkbox" data-testid="burn-all-confirm" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        I understand: burning sends everything left to the burn address, nobody receives anything, and it can't be undone.
      </label>
      <button
        className="danger"
        data-testid="burn-all-send"
        disabled={s.busy || !confirmed}
        onClick={s.guarded(async () => {
          // The click-time check on a fresh head, the untick and the send are in hooks/useActions.ts runBurn.
          await runBurn(s, ctxOf(p), p.m, () => setConfirmed(false), p.onDone);
        })}
      >
        {s.busy ? "Waiting for your wallet…" : "Burn what's left"}
      </button>
      {s.message && <p data-testid="burn-all-message" className="note">{s.message}</p>}
    </section>
  );
}

function Deposit(p: WalletProps & { snapshotBalance: bigint; proof: `0x${string}`[] }) {
  const { m, w } = p;
  const room = w ? p.snapshotBalance - w.deposited : 0n;
  const max = w ? (room < w.oldBalance ? room : w.oldBalance) : 0n;
  const [text, setText] = useState("");
  const s = useSend(ctxOf(p));
  const parsed = parseAmount(text, m.old.decimals);
  const tooMuch = parsed !== null && parsed > max;
  if (room <= 0n) return <p data-testid="deposit-full">You have deposited your whole snapshot balance.</p>;
  return (
    <div className="action">
      <h3>Deposit</h3>
      <p>
        You can deposit up to {fmt(room, m.old.decimals, m.old.symbol)} more. Your wallet will be asked twice: first to approve exactly this amount (never more), then to deposit it.
      </p>
      <p className="warn" data-testid="keep-kairo">{KEEP_KAIRO_WARNING}</p>
      <p className="note" data-testid="deposit-shared-rate">{sharedRateWarning(lateShare(m.latePenaltyBps), Number(m.claimDuration / 86_400n))}</p>
      <label>
        Amount ({m.old.symbol})
        <input data-testid="deposit-amount" value={text} onChange={(e) => setText(e.target.value)} placeholder={rawMax(max, m.old.decimals)} />
      </label>
      <button onClick={() => setText(rawMax(max, m.old.decimals))}>Max</button>
      {tooMuch && <p className="warn">That's more than you can deposit ({fmt(max, m.old.decimals, m.old.symbol)}).</p>}
      <button
        data-testid="deposit"
        disabled={s.busy || parsed === null || parsed === 0n || tooMuch}
        onClick={s.guarded(async () => {
          if (parsed === null) return;
          // The exact approval, the deposit and the "approval still stands" sentence are in hooks/useActions.ts runDeposit.
          const hash = await runDeposit(s, ctxOf(p), m, { amount: parsed, snapshotBalance: p.snapshotBalance, proof: p.proof }, p.onDone);
          if (hash) setText("");
        })}
      >
        {s.busy ? "Waiting for your wallet…" : "Approve exactly and deposit"}
      </button>
      {s.message && <p data-testid="deposit-message" className="note">{s.message}</p>}
    </div>
  );
}

const rawMax = (max: bigint, decimals: number) => {
  const s = max.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
};

function LateClaim(p: WalletProps & { snapshotBalance: bigint; proof: `0x${string}`[] }) {
  const { m, w } = p;
  // HH3: the contract's limit, min(snapshot, every checkpoint), from the published files held to the on-chain roots.
  const limit: LateLimit | null = !w ? null : m.eligibilityRoots.length === 0 ? { kind: "no-checkpoint" } : p.checkpoints ? lateLimit(p.checkpoints, { chainId: m.chainId, migration: p.config.migration, oldToken: m.oldToken, merkleRoot: m.merkleRoot, snapshotBlock: m.snapshotBlock, roots: m.eligibilityRoots }, p.account, p.snapshotBalance, w.deposited + w.lateDeposited) : null;
  const room = limit?.kind === "ok" ? limit.available : 0n;
  const max = w ? (room < w.oldBalance ? room : w.oldBalance) : 0n;
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const s = useSend(ctxOf(p));
  const parsed = parseAmount(text, m.old.decimals);
  if (!w) return null;
  if (limit?.kind === "no-checkpoint") return <p className="note" data-testid="late-no-checkpoint">{NO_CHECKPOINT_YET}</p>;
  if (p.checkpointError) return <p className="refused" data-testid="late-checkpoint-error">{p.checkpointError}. Late claims need it; claims don't.</p>;
  if (limit === null) return <p data-testid="late-checkpoint-loading">Loading the pre-sale balance check…</p>;
  if (limit.kind === "refused") return <p className="refused" data-testid="late-checkpoint-refused">The balance check was refused: {limit.reason}. Nothing is offered.</p>;
  const okLimit = limit;
  const limitLine = (
    <p data-testid="late-limit" data-raw={limit.limit.toString()}>
      You can late-claim up to {fmt(limit.limit, m.old.decimals, m.old.symbol)}. {limitSentence(limit.capped, m.old.symbol)}
    </p>
  );
  if (room <= 0n || max === 0n)
    return (
      <div className="action" data-testid="late-claim-none">
        {limitLine}
        <p data-testid="late-none">{room <= 0n ? "Nothing is left for you to late-claim." : `This wallet holds no ${m.old.symbol} to late-claim.`}</p>
      </div>
    );

  const fresh = { decimals: m.fresh?.decimals ?? 18, symbol: freshLabel(m) };
  const share = lateShare(m.latePenaltyBps);
  const valid = parsed !== null && parsed > 0n && parsed <= max;
  const pay = valid ? latePayout(parsed!, m.rateWad, m.latePenaltyBps) : null;
  // ZeroPayout and LateReserveExhausted, said before the wallet is asked. A reserve that is fully claimed reads here too.
  const refusal = valid ? payoutProblem(parsed!, m.rateWad, m.latePenaltyBps, m.lateReserve) : null;

  return (
    <div className="action" data-testid="late-claim">
      <h3>Late deposit and claim</h3>
      {limitLine}
      <p className="warn" data-testid="late-rate">
        You missed the deposit window. {lateRateSentence(share, bps(m.latePenaltyBps))} <strong data-testid="late-penalty">The {bps(m.latePenaltyBps)} penalty</strong> is the only difference from depositors' rate.
      </p>
      <label>
        Amount ({m.old.symbol})
        <input data-testid="late-amount" value={text} onChange={(e) => { setText(e.target.value); setProblem(null); }} placeholder={rawMax(max, m.old.decimals)} />
      </label>
      <button onClick={() => { setText(rawMax(max, m.old.decimals)); setProblem(null); }}>Max</button>
      {parsed !== null && parsed > max && <p className="warn" data-testid="late-too-much">That's more than you can late-claim ({fmt(max, m.old.decimals, m.old.symbol)}).</p>}
      {pay && (
        <p data-testid="late-payout" data-raw={pay.payout.toString()}>
          You will receive {fmt(pay.payout, fresh.decimals, fresh.symbol)}, <span data-testid="late-vs-ontime">{share} of the on-time rate</span>. Your {fmt(parsed!, m.old.decimals, m.old.symbol)} goes to the burn address.
        </p>
      )}
      {refusal && <p className="refused" data-testid="late-refusal">{refusal}</p>}
      <p className="muted" data-testid="late-reserve" data-raw={m.lateReserve.toString()}>
        Late-claim reserve left: {fmt(m.lateReserve, fresh.decimals, fresh.symbol)} of {fmt(m.lateReserveInitial, fresh.decimals, fresh.symbol)}, set aside when claims opened for every KAIRO held through the sale and not deposited.
      </p>
      {problem && <p className="refused" data-testid="late-problem">{problem}</p>}
      <button
        data-testid="late-send"
        disabled={s.busy || !valid || refusal !== null}
        onClick={s.guarded(async () => {
          if (!valid || parsed === null) return;
          // Both 60 second checks, the window check, the exact approval, the tools' quote at the head and the send are in
          // hooks/useActions.ts runLateClaim, moved as they were.
          const hash = await runLateClaim(s, ctxOf(p), m, { amount: parsed, snapshotBalance: p.snapshotBalance, proof: p.proof, eligibility: okLimit.eligibility, shownPayout: pay ? pay.payout : null, fresh }, setProblem, p.onDone);
          if (hash) setText("");
        })}
      >
        {s.busy ? "Waiting for your wallet…" : "Approve exactly and send"}
      </button>
      {s.message && <p data-testid="late-message" className="note">{s.message}</p>}
    </div>
  );
}

export const _testing = { rawMax };
