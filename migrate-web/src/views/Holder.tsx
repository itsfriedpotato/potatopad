import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Address, Chain, PublicClient } from "viem";
import { useAccount, useConnect, useDisconnect, useWalletClient } from "wagmi";
import { DEFAULT_SLIPPAGE_BPS, LateQuoteRefused, quoteLateClaim, type LateClaimQuote } from "@tools/late-quote-lib.js";
import { MAX_SLIPPAGE_BPS, byHandShare, floorPercent, floorSentence, parseSlippage, staleDataSentence } from "../lib/late";
import { TICK_MS, isRateLimited, nextTickMs, verifyRound } from "../lib/poll";
import { multicallProblem, takeRateLimited } from "../lib/arc";
import { checkpointUrl, KEEP_KAIRO_WARNING, lateLimit, limitSentence, NO_CHECKPOINT_YET, type LateLimit } from "../lib/eligibility";
import { LP_CREDIT_WARNING, byHandWarning, feeWarning, usdcFlowWarning, deadlineDay, withdrawDeadlineText, withdrawDeadlineWarning } from "../lib/wording";
import { newSymbolCheck, newTokenLabel, revealSymbol } from "../lib/token-label";
import { contractHolderWarning, isContractHolder } from "../lib/contract-holder";
import { ContractHolder } from "./ContractHolder";
import type { PageConfig } from "../config";
import { ERC20_ABI, MIGRATION_ABI, PHASE, PHASES } from "../lib/abi";
import { amount as fmt, bps, countdown, parseAmount, utc } from "../lib/format";
import { checkEligibility, chainProblem, verifyMigration, type Eligibility, type Verdict } from "../lib/safety";
import { readMigration, readWallet, type MigrationState, type WalletState } from "../lib/reads";
import { sendChecked } from "../lib/send";
import { holderPanel } from "./panel";
import { burnAllEarlySentence, burnAllGate } from "../lib/gating";
import { explainError } from "../lib/errors";

/** The day-90 warning starts this long before the burn. */
export const BURN_WARNING_SECONDS = 14n * 86_400n;
const LATE_DEADLINE_SECONDS = 300n;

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
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [m, setM] = useState<MigrationState | null>(null);
  const [w, setW] = useState<WalletState | null>(null);
  const [snapshotText, setSnapshotText] = useState<string | null>(null);
  // HH3: one checkpoint file per on-chain eligibility root, published beside the snapshot. Keyed by the roots, so a new upload reloads.
  const [checkpoints, setCheckpoints] = useState<{ key: string; texts: string[] } | null>(null);
  const [checkpointError, setCheckpointError] = useState<string | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  // R9-18: a read that failed on a 429 backs the next tick off too, as a 429 the transport saw does.
  const rateLimitedRead = useRef(false);
  // R9-18: Multicall3 must have code before the page reads through it. undefined: not known yet (retried each tick).
  const [mcProblem, setMcProblem] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (mcProblem !== undefined) return;
    let live = true;
    multicallProblem(read).then((problem) => live && setMcProblem(problem), () => undefined);
    return () => {
      live = false;
    };
  }, [read, mcProblem, tick]);

  // R9-18: the full check once at load and then every VERIFY_EVERY_TICKS ticks; every send runs it again first (useSend).
  const round = verifyRound(tick);
  useEffect(() => {
    if (mcProblem !== null) return;
    let live = true;
    verifyMigration(read, config.migration, config.deployTx).then((v) => {
      if (!live) return;
      // Page audit round 2, L-1: a transient read failure doesn't unmount the actions (and their in-flight lock); a real refusal does.
      setVerdict((prev) => (prev?.ok && !v.ok && v.transient ? prev : v));
    });
    return () => {
      live = false;
    };
  }, [read, config.migration, config.deployTx, round, mcProblem]);

  // R9-18: one tick every TICK_MS; after an HTTP 429 the next one waits twice as long, up to MAX_TICK_MS.
  useEffect(() => {
    let delay = TICK_MS;
    let id: ReturnType<typeof setTimeout>;
    const schedule = () => {
      id = setTimeout(() => {
        const limited = takeRateLimited() || rateLimitedRead.current;
        rateLimitedRead.current = false;
        delay = nextTickMs(delay, limited);
        refresh();
        schedule();
      }, delay);
    };
    schedule();
    return () => clearTimeout(id);
  }, [refresh]);

  // R9-18: the reads run once per tick. They depend on whether the verdict allows reading, not on the verdict object, which a re-check
  // replaces: depending on the object ran every read twice per tick.
  const readable = !!verdict && (verdict.ok || !!verdict.ownerOnly);
  useEffect(() => {
    // Page audit round 4, M-1: owner-only mode must still read the state, or the claim it promises never renders.
    if (!readable) return;
    let live = true;
    readMigration(read, config.migration)
      .then(async (state) => {
        if (!live) return;
        setM(state);
        setLoadError(null);
        if (address) {
          const wallet = await readWallet(read, config.migration, state, address);
          // Page audit round 2, L-4: an account switch while this read was in flight must not show the old account's position.
          if (live) setW(wallet);
        } else setW(null);
      })
      .catch((e) => {
        if (isRateLimited(e)) rateLimitedRead.current = true;
        if (live) setLoadError(explainError(e));
      });
    return () => {
      live = false;
    };
  }, [readable, read, config.migration, address, tick]);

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

  useEffect(() => {
    if (!m || m.phase === PHASE.Created || snapshotText !== null) return;
    // The snapshot URL is one of the page's two network destinations (PRD v1.9 §9.1). Its contents are checked, never trusted.
    fetch(config.snapshotUrl, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" })
      .then(async (r) => {
        if (!r.ok) throw new Error(`the snapshot file answered ${r.status}`);
        setSnapshotText(await r.text());
        setSnapshotError(null);
      })
      .catch((e) => setSnapshotError(`The snapshot file couldn't be loaded: ${e instanceof Error ? e.message : String(e)}`));
  }, [m, config.snapshotUrl, snapshotText]);

  // HH3: the checkpoint files, once claims are open and the Safe has uploaded at least one root. Checked, never trusted (lib/eligibility).
  const rootsKey = m ? m.eligibilityRoots.map((r) => `${r.root}:${r.checkpointBlock}`).join(",") : "";
  useEffect(() => {
    if (!m || m.phase !== PHASE.Claiming || m.eligibilityRoots.length === 0 || checkpoints?.key === rootsKey) return;
    let live = true;
    Promise.all(
      m.eligibilityRoots.map((_, i) =>
        fetch(checkpointUrl(config.snapshotUrl, i), { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" }).then(async (r) => {
          if (!r.ok) throw new Error(`checkpoint-${i}.json answered ${r.status}`);
          return r.text();
        }),
      ),
    )
      .then((texts) => {
        if (!live) return;
        setCheckpoints({ key: rootsKey, texts });
        setCheckpointError(null);
      })
      .catch((e) => live && setCheckpointError(`The balance check couldn't be loaded: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      live = false;
    };
  }, [m, rootsKey, config.snapshotUrl, checkpoints?.key, tick]);

  // Page audit round 3, L-1: a refused or failed snapshot is fetched again on the next tick, so a bad response doesn't stick.
  const [snapshotRetry, setSnapshotRetry] = useState(0);
  useEffect(() => {
    setSnapshotRetry((n) => n + 1);
  }, [tick]);
  const eligibility: Eligibility | null = useMemo(() => {

    if (!m || !address || snapshotText === null) return null;
    return checkEligibility(snapshotText, { chainId: m.chainId, merkleRoot: m.merkleRoot, snapshotBlock: m.snapshotBlock, oldToken: m.oldToken }, address);
  }, [m, address, snapshotText]);

  useEffect(() => {
    if (eligibility?.kind === "refused" || snapshotError) setSnapshotText(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshotRetry]);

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
              <WalletPanel key={`w-${address}`} m={m} w={w && w.address === address ? w : null} eligibility={eligibility} snapshotError={snapshotError} checkpoints={checkpoints?.key === rootsKey ? checkpoints.texts : null} checkpointError={checkpointError} ownerProblem={verdict && !verdict.ok ? verdict.reason : null} config={config} read={read} chain={chain} wallet={wallet ?? null} account={address} onDone={refresh} />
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
        <li>If you don't deposit, you keep far less: a late claim pays your {m.old.symbol}'s market value, swapped into the new token, minus {penalty}.</li>
        <li data-testid="fee">{feeWarning(config.feeBps)}</li>
        <li data-testid="usdc-flow">{usdcFlowWarning(config.feeBps)}</li>
        <li data-testid="lp-credit">{LP_CREDIT_WARNING}</li>
        <li data-testid="contract-holders">{contractHolderWarning(m.snapshotBlock, m.old.symbol)}</li>
        <li>Unclaimed new tokens burn {(Number(m.claimDuration) / 86_400).toString()} days after claims open ({m.burnAt === 0n ? "the date is set when the new token is deposited" : utc(m.burnAt)}).</li>
        <li>From the Safe's withdrawal until it deposits the new token, the Portal 9 admin Safe holds the depositors' value. Nothing on chain forces that deposit (AR-1).</li>
        <li data-testid="withdraw-deadline-warning">{withdrawDeadlineWarning(day, staleOpens === null ? null : utc(staleOpens))}</li>
        <li data-testid="aa4">
          Late claims pay {config.lateRangeText}. The {penalty} penalty stays in the contract and burns with everything else; nobody can withdraw it.
        </li>
        <li data-testid="by-hand">{byHandWarning(byHandShare(m.latePenaltyBps), m.latePenaltyBps)}</li>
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

/**
 * Page audit round 2, L-1: accounts with a transaction that may still land. Module-level, so a re-render or remount of an action
 * can't forget it; only a page reload clears it, and the message tells the holder to check the hash first.
 */
const pendingByAccount = new Set<Address>();

/** The only sends an owner-only warning still allows: none takes a proof, and none gives the owner anything. */
const OWNER_ONLY_ALLOWED = new Set(["claim", "refund", "cancelStale", "burnAll"]);

function useSend(p: WalletProps) {
  const [busyState, setBusyState] = useState(false);
  const [, setLockTick] = useState(0);
  const locked = pendingByAccount.has(p.account);
  const setLocked = (on: boolean) => {
    if (on) pendingByAccount.add(p.account);
    setLockTick((t) => t + 1);
  };
  const busy = busyState || locked;
  const setBusy = (v: boolean) => setBusyState(v);
  const [message, setMessage] = useState<string | null>(null);
  // R9-18: the last send found the wallet on another account. Nothing is then said about this account's approval.
  const switchedRef = useRef(false);
  const send = async (address: Address, abi: import("viem").Abi, functionName: string, args: readonly unknown[], o: { proofFree?: boolean } = {}) => {
    if (!p.wallet) {
      setMessage("Your wallet isn't ready. Reconnect it.");
      return false;
    }
    // Re-check the contract before every send: the verdict on screen may be minutes old.
    const v = await verifyMigration(p.read, p.config.migration, p.config.deployTx);
    // Round 3, M-1: an owner-only refusal still allows claim, refund and cancelStale; never deposit or a late claim. Page audit M1.9
    // round 1, L-2: the caller's flag alone isn't enough; the function must be one of the fixed set that gives the owner nothing.
    if (!v.ok && !(v.ownerOnly && o.proofFree && OWNER_ONLY_ALLOWED.has(functionName))) {
      setMessage(v.reason);
      return false;
    }
    const r = await sendChecked({ read: p.read, wallet: p.wallet, chain: p.chain, account: p.account, address, abi, functionName, args });
    switchedRef.current = !r.ok && r.switched === true;
    if (!r.ok) {
      setMessage(r.message);
      // L-3: a transaction that may still land locks every action until the page is reloaded.
      if (r.pending) setLocked(true);
    }
    return r.ok;
  };
  /** Page audit round 2, L-5: any throw in a click handler becomes a sentence, and the button is released. */
  const guarded = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (error) {
      setMessage(explainError(error));
    } finally {
      setBusy(false);
    }
  };
  return { busy, setBusy, message, setMessage, send, guarded, switched: () => switchedRef.current };
}

function Simple(p: WalletProps & { label: string; fn: string; testid: string; note: string }) {
  const s = useSend(p);
  return (
    <div className="action">
      <p>{p.note}</p>
      <button
        data-testid={p.testid}
        disabled={s.busy}
        onClick={s.guarded(async () => {
          const ok = await s.send(p.config.migration, MIGRATION_ABI, p.fn, [], { proofFree: ["claim", "refund", "cancelStale"].includes(p.fn) });
          if (ok) {
            s.setMessage("Done.");
            p.onDone();
          }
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
  const s = useSend(p);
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
          // Refused before burnAt with a sentence, read from the chain's clock at the head, not the visitor's.
          const head = await p.read.getBlock();
          const now = burnAllGate({ phase: p.m.phase, now: head.timestamp, burnAt: p.m.burnAt });
          if (now?.kind === "early") {
            s.setMessage(burnAllEarlySentence(utc(now.burnAt), true));
            return;
          }
          setConfirmed(false);
          const ok = await s.send(p.config.migration, MIGRATION_ABI, "burnAll", [], { proofFree: true });
          if (ok) {
            s.setMessage("Burned.");
            p.onDone();
          }
        })}
      >
        {s.busy ? "Waiting for your wallet…" : "Burn what's left"}
      </button>
      {s.message && <p data-testid="burn-all-message" className="note">{s.message}</p>}
    </section>
  );
}

/** Exact-amount approval, never unlimited (PRD v1.9 §9.3). */
async function approveExact(s: ReturnType<typeof useSend>, p: WalletProps, token: Address, amount: bigint): Promise<boolean> {
  const allowance = (await p.read.readContract({ address: token, abi: ERC20_ABI, functionName: "allowance", args: [p.account, p.config.migration] })) as bigint;
  if (allowance === amount) return true;
  return s.send(token, ERC20_ABI, "approve", [p.config.migration, amount]);
}

function Deposit(p: WalletProps & { snapshotBalance: bigint; proof: `0x${string}`[] }) {
  const { m, w } = p;
  const room = w ? p.snapshotBalance - w.deposited : 0n;
  const max = w ? (room < w.oldBalance ? room : w.oldBalance) : 0n;
  const [text, setText] = useState("");
  const s = useSend(p);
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
          const approved = await approveExact(s, p, m.oldToken, parsed);
          const ok = approved && (await s.send(p.config.migration, MIGRATION_ABI, "deposit", [parsed, p.snapshotBalance, p.proof]));
          // Page audit round 4, L-3: after a mined approval, "nothing was sent" is not the whole story.
          // R9-18: never after a wallet switch, and always naming the account the approval is from.
          if (approved && !ok && !s.switched()) s.setMessage((prev) => `${prev ?? "The deposit didn't go through."} The exact approval of this amount from ${p.account} to the migration still stands; only this migration can use it, and only when that account sends.`);
          if (ok) {
            s.setMessage("Deposited.");
            setText("");
            p.onDone();
          }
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
  const [slippageText, setSlippageText] = useState(String(DEFAULT_SLIPPAGE_BPS));
  // R9-13: capped at MAX_SLIPPAGE_BPS per swap, because the margin compounds over the two swaps.
  const [quote, setQuote] = useState<LateClaimQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const s = useSend(p);
  const parsed = parseAmount(text, m.old.decimals);
  const slip = parseSlippage(slippageText);
  const slippage = slip.ok ? slip.bps : NaN;
  const slippageOk = slip.ok;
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

  const getQuote = async (): Promise<LateClaimQuote | null> => {
    if (parsed === null || parsed === 0n || parsed > max || !slippageOk) return null;
    try {
      // R9-11: the head first; on a head older than the tools' limit there is no quote, only how old the data is.
      const head = await p.read.getBlock();
      const stale = staleDataSentence(m.chainId, head.timestamp);
      if (stale) {
        setQuote(null);
        setQuoteError(stale);
        return null;
      }
      return await quoteLateClaim(p.read, { chainId: m.chainId, migration: p.config.migration, amount: parsed, blockNumber: head.number, slippageBps: slippage });
    } catch (e) {
      setQuoteError(e instanceof LateQuoteRefused ? `No quote: ${e.message}` : explainError(e));
      return null;
    }
  };
  const fresh = { decimals: m.fresh?.decimals ?? 18, symbol: freshLabel(m) };
  const lateRateOfOnTime = (q: LateClaimQuote) => (m.rateWad === 0n ? null : (q.payout * 10n ** 18n * 10_000n) / (q.amount * m.rateWad));

  return (
    <div className="action" data-testid="late-claim">
      <h3>Late deposit and claim</h3>
      {limitLine}
      <p className="warn">
        You missed the deposit window. A late claim sells your {m.old.symbol} on the old pool for USDC and buys the new token with all of it, in one transaction. You receive{" "}
        {bps(10_000 - m.latePenaltyBps)} of what that buys: <strong data-testid="late-penalty">the {bps(m.latePenaltyBps)} penalty</strong> stays in the contract and burns. Because the migration drains the old pool, late claims pay {p.config.lateRangeText}.
      </p>
      <label>
        Amount ({m.old.symbol})
        <input data-testid="late-amount" value={text} onChange={(e) => { setText(e.target.value); setQuote(null); }} placeholder={rawMax(max, m.old.decimals)} />
      </label>
      <label>
        Slippage margin per swap (bps)
        <input data-testid="late-slippage" value={slippageText} onChange={(e) => { setSlippageText(e.target.value); setQuote(null); }} />
      </label>
      {!slip.ok && <p className="warn" data-testid="late-slippage-problem">{slip.problem}</p>}
      <p className="muted">
        The default margin is {DEFAULT_SLIPPAGE_BPS} bps on each swap, and at most {MAX_SLIPPAGE_BPS}. It applies to both swaps, so the two compound: {slip.ok ? `at ${slip.bps} bps per swap you may receive up to ${floorPercent(slip.bps)} less than the quote` : `at ${MAX_SLIPPAGE_BPS} bps per swap you may receive up to ${floorPercent(MAX_SLIPPAGE_BPS)} less than the quote`}. Someone can trade ahead of you inside your minimums (AR-11): a wider margin costs more when that happens.
      </p>
      <p className="muted" data-testid="late-by-hand">{byHandWarning(byHandShare(m.latePenaltyBps), m.latePenaltyBps)}</p>
      <button
        data-testid="late-quote"
        disabled={parsed === null || parsed === 0n || parsed > max || !slippageOk}
        onClick={async () => {
          setQuoteError(null);
          setQuote(await getQuote());
        }}
      >
        Get a quote
      </button>
      {quoteError && <p className="refused" data-testid="late-quote-error">{quoteError}</p>}
      {quote && (
        <dl className="grid" data-testid="late-quote-result">
          <dt>Quoted at block</dt>
          <dd data-testid="late-quote-block">{quote.blockNumber.toString()}</dd>
          <dt>Your {m.old.symbol} sells for</dt>
          <dd>{fmt(quote.usdcOut, 6, "USDC")}</dd>
          <dt>Buy tax</dt>
          <dd>{fmt(quote.tax + quote.surcharge, 6, "USDC")}</dd>
          <dt>The two swaps buy (what doing them by hand would get)</dt>
          <dd>{fmt(quote.newGross, fresh.decimals, fresh.symbol)}</dd>
          <dt>You receive</dt>
          <dd data-testid="late-payout" data-raw={quote.payout.toString()}>{fmt(quote.payout, fresh.decimals, fresh.symbol)}</dd>
          <dt>Penalty ({bps(m.latePenaltyBps)}), burned</dt>
          <dd>{fmt(quote.penalty, fresh.decimals, fresh.symbol)}</dd>
          <dt>Minimum USDC from the sale</dt>
          <dd data-testid="late-min-usdc" data-raw={quote.minUsdcOut.toString()}>{fmt(quote.minUsdcOut, 6, "USDC")}</dd>
          <dt>Minimum new tokens to you</dt>
          <dd data-testid="late-min-new" data-raw={quote.minNewOut.toString()}>{fmt(quote.minNewOut, fresh.decimals, fresh.symbol)}</dd>
          <dt>At worst, with both minimums</dt>
          <dd data-testid="late-floor">You may receive {floorSentence(quote, (raw) => fmt(raw, fresh.decimals, fresh.symbol))}.</dd>
          {lateRateOfOnTime(quote) !== null && (
            <>
              <dt>Per {m.old.symbol}, against depositors' rate</dt>
              <dd data-testid="late-vs-ontime">{bps(lateRateOfOnTime(quote)!)} of the on-time rate</dd>
            </>
          )}
        </dl>
      )}
      {quote && (
        <button
          data-testid="late-send"
          disabled={s.busy}
          onClick={s.guarded(async () => {
            // R10-05: the head first, before anything is asked of the wallet: a stale endpoint stops here, with no approval sent.
            const first = await p.read.getBlock();
            const staleFirst = staleDataSentence(m.chainId, first.timestamp);
            if (staleFirst) {
              setQuote(null);
              setQuoteError(staleFirst);
              return;
            }
            const before = (await p.read.readContract({ address: m.oldToken, abi: ERC20_ABI, functionName: "allowance", args: [p.account, p.config.migration] })) as bigint;
            const approved = await approveExact(s, p, m.oldToken, quote.amount);
            // R10-05: from here on an exact approval may have been mined; every refusal below says it stands.
            const stands = approved && before !== quote.amount ? `The exact approval of this amount from ${p.account} to the migration, mined just now, still stands; only this migration can use it, and only when that account sends.` : "";
            // Re-quote right before sending: the minimums are only right at the block they were read.
            const now = approved ? await getQuote() : null;
            if (!now) {
              if (stands) s.setMessage((prev) => `${prev ? `${prev} ` : ""}${stands}`);
              return;
            }
            if (now.payout < quote.payout || now.minNewOut < quote.minNewOut) {
              setQuote(now);
              s.setMessage(`The price moved since your quote. Read the new quote above, then send again. The exact approval for this amount from ${p.account} stands; only this migration can use it, and only when that account sends.`);
              return;
            }
            const head = await p.read.getBlock();
            // R9-11: and again on the head the deadline is taken from, immediately before sending.
            const stale = staleDataSentence(m.chainId, head.timestamp);
            if (stale) {
              setQuote(null);
              setQuoteError(stale);
              if (stands) s.setMessage(stands);
              return;
            }
            // R10-32: the deadline never runs past burnAt, when the contract refuses every late claim anyway.
            const deadline = head.timestamp + LATE_DEADLINE_SECONDS < m.burnAt ? head.timestamp + LATE_DEADLINE_SECONDS : m.burnAt - 1n;
            const ok = await s.send(p.config.migration, MIGRATION_ABI, "lateDepositAndClaim", [now.amount, p.snapshotBalance, p.proof, okLimit.eligibility.map((e) => ({ amount: e.amount, proof: e.proof })), now.minUsdcOut, now.minNewOut, deadline]);
            if (!ok && !s.switched()) s.setMessage((prev) => `${prev ?? "The late claim didn't go through."} The exact approval of this amount from ${p.account} to the migration still stands; only this migration can use it, and only when that account sends.`);
            if (ok) {
              s.setMessage("Late claim done.");
              setQuote(null);
              setText("");
              p.onDone();
            }
          })}
        >
          {s.busy ? "Waiting for your wallet…" : "Approve exactly, re-quote, and send"}
        </button>
      )}
      {s.message && <p data-testid="late-message" className="note">{s.message}</p>}
    </div>
  );
}

export const _testing = { rawMax };
