/**
 * One migration's engine: v1's effects from views/Holder.tsx, moved as they were and given the migration entry and a subject address
 * instead of the single configured migration and the connected wallet. One instance per migration; each verifies its own contract, and
 * nothing of a migration is read before its own verdict is good or owner-only.
 *
 * The subject is any address: the connected wallet, or an address typed into the check field. Reading a position needs no wallet
 * (readWallet takes any address), so a checked address goes through exactly the same reads and checks; nothing is asked of any wallet.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Address, PublicClient } from "viem";
import { PHASE } from "../lib/abi";
import { reanchor, type ClockAnchor } from "../lib/clock";
import { checkpointUrl } from "../lib/eligibility";
import { explainError } from "../lib/errors";
import { checkpointCount, eligibilityOf, isReadable, lateStateOf, nextVerdict, snapshotFileOf, snapshotStateOf } from "../lib/late-state";
import type { MigrationEntry } from "../lib/migrations";
import { isRateLimited, verifyRound } from "../lib/poll";
import { cancelTime, readMigration, readWallet, snapshotTime, tokenLogo, type MigrationState, type WalletState } from "../lib/reads";
import { verifyMigration, type Eligibility, type SnapshotFile, type Verdict } from "../lib/safety";
import { saleFactsOf, usdcMigratedOnChain } from "../lib/sale";
import type { LateState, SnapshotState } from "../lib/view";
import type { Ticker } from "./useTicker";

export interface Engine {
  /** null until the first check answers. */
  verdict: Verdict | null;
  /** The verdict allows reading: ok or owner-only. */
  readable: boolean;
  m: MigrationState | null;
  /** The subject's position at m's block; null while loading, with no subject, or when a read for another address is still in flight. */
  w: WalletState | null;
  loadError: string | null;
  snapshotText: string | null;
  /** v1's sentence when the snapshot file couldn't be fetched. */
  snapshotError: string | null;
  /** The file-level verdict, with no wallet: the eligible total and the holder count come from here. */
  file: SnapshotFile | null;
  snapshot: SnapshotState;
  eligibility: Eligibility | null;
  /** The loaded checkpoint files for the current on-chain roots, in root order; null until loaded. */
  checkpoints: string[] | null;
  checkpointError: string | null;
  late: LateState;
  /** The chain clock's anchor for the countdown (lib/clock.ts); null before the first read. */
  anchor: ClockAnchor | null;
}

export function useMigration(o: { read: PublicClient; entry: MigrationEntry; subject: Address | null; ticker: Ticker }): Engine {
  const { read, entry, subject } = o;
  const { tick, mcProblem, noteRateLimited } = o.ticker;
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [m, setM] = useState<MigrationState | null>(null);
  const [w, setW] = useState<WalletState | null>(null);
  const [snapshotText, setSnapshotText] = useState<string | null>(null);
  // HH3: one checkpoint file per on-chain eligibility root, published beside the snapshot. Keyed by the roots, so a new upload reloads.
  const [checkpoints, setCheckpoints] = useState<{ key: string; texts: string[] } | null>(null);
  const [checkpointError, setCheckpointError] = useState<string | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<ClockAnchor | null>(null);

  // R9-18: the full check once at load and then every VERIFY_EVERY_TICKS ticks; every send runs it again first (useSend).
  // A first check that failed only because the RPC could not be asked leaves no verdict (the card waits), and is asked again each tick.
  const [firstFailed, setFirstFailed] = useState(false);
  const round = verdict === null && firstFailed ? -1 - tick : verifyRound(tick);
  useEffect(() => {
    if (mcProblem !== null) return;
    let live = true;
    verifyMigration(read, entry.address, entry.deployTx).then((v) => {
      if (!live) return;
      // Page audit round 2, L-1: a transient read failure doesn't unmount the actions (and their in-flight lock); a real refusal does.
      // It replaces no verdict at all: an RPC that could not be reached is not a contract that failed its check.
      setVerdict((prev) => nextVerdict(prev, v));
      const transient = !v.ok && v.transient === true;
      if (transient) setLoadError(v.reason);
      setFirstFailed(transient);
    });
    return () => {
      live = false;
    };
  }, [read, entry.address, entry.deployTx, round, mcProblem]);

  // R9-18: the reads run once per tick. They depend on whether the verdict allows reading, not on the verdict object, which a re-check
  // replaces: depending on the object ran every read twice per tick.
  const readable = isReadable(verdict);
  useEffect(() => {
    // Page audit round 4, M-1: owner-only mode must still read the state, or the claim it promises never renders.
    if (!readable) return;
    let live = true;
    readMigration(read, entry.address)
      .then(async (state) => {
        if (!live) return;
        setM(state);
        setAnchor((prev) => reanchor(prev, state.now, performance.now()));
        setLoadError(null);
        if (subject) {
          const wallet = await readWallet(read, entry.address, state, subject);
          // Page audit round 2, L-4: an account switch while this read was in flight must not show the old account's position.
          if (live) setW(wallet);
        } else setW(null);
      })
      .catch((e) => {
        if (isRateLimited(e)) noteRateLimited();
        if (live) setLoadError(explainError(e));
      });
    return () => {
      live = false;
    };
  }, [readable, read, entry.address, subject, tick, noteRateLimited]);

  useEffect(() => {
    if (!m || m.phase === PHASE.Created || snapshotText !== null) return;
    // The snapshot URL is one of the page's two network destinations (PRD v1.9 §9.1). Its contents are checked, never trusted.
    fetch(entry.snapshotUrl, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" })
      .then(async (r) => {
        if (!r.ok) throw new Error(`the snapshot file answered ${r.status}`);
        setSnapshotText(await r.text());
        setSnapshotError(null);
      })
      .catch((e) => setSnapshotError(`The snapshot file couldn't be loaded: ${e instanceof Error ? e.message : String(e)}`));
  }, [m, entry.snapshotUrl, snapshotText]);

  // HH3: the checkpoint files, from the close of deposits (lib/late-state.ts checkpointCount) once the Safe has uploaded at least one root. Checked, never trusted (lib/eligibility).
  // The download is keyed by the roots, not by the tick: a set of files that takes longer than one tick to arrive is not thrown away
  // and started again. A failed download is asked again on a later tick (`checkpointRetry`).
  const rootsKey = m ? m.eligibilityRoots.map((r) => `${r.root}:${r.checkpointBlock}`).join(",") : "";
  const rootCount = checkpointCount(m);
  const [checkpointRetry, setCheckpointRetry] = useState(0);
  useEffect(() => {
    if (checkpointError !== null) setCheckpointRetry((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  useEffect(() => {
    if (rootCount === 0 || checkpoints?.key === rootsKey) return;
    let live = true;
    Promise.all(
      Array.from({ length: rootCount }, (_, i) =>
        fetch(checkpointUrl(entry.snapshotUrl, i), { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" }).then(async (r) => {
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
  }, [rootCount, rootsKey, entry.snapshotUrl, checkpoints?.key, checkpointRetry]);

  // The file is judged once per text and set of on-chain facts (lib/safety.ts memo), with or without a subject; then the subject's entry.
  const file = useMemo(() => snapshotFileOf(m, snapshotText), [m, snapshotText]);
  const eligibility: Eligibility | null = useMemo(() => eligibilityOf(file, m, subject), [file, m, subject]);

  // Page audit round 3, L-1: a refused or failed snapshot is fetched again on the next tick, so a bad response doesn't stick.
  const [snapshotRetry, setSnapshotRetry] = useState(0);
  useEffect(() => {
    setSnapshotRetry((n) => n + 1);
  }, [tick]);
  useEffect(() => {
    if (file?.kind === "refused" || eligibility?.kind === "refused" || snapshotError) setSnapshotText(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshotRetry]);

  // A refused file is fetched again each tick; while that fetch is in flight the refusal stands, so the Stop card doesn't blink away.
  const lastRefused = useRef<SnapshotFile | null>(null);
  if (file) lastRefused.current = file.kind === "refused" ? file : null;
  const judged = file ?? lastRefused.current;

  // R9-18 (account keying): a position read for another address is never shown for this one.
  const mine = w && subject && w.address === subject ? w : null;
  const texts = checkpoints?.key === rootsKey ? checkpoints.texts : null;
  const late = useMemo(() => lateStateOf({ m, migration: entry.address, subject, w: mine, eligibility, checkpoints: texts, checkpointError }), [m, entry.address, subject, mine, eligibility, texts, checkpointError]);

  return { verdict, readable, m: readable ? m : null, w: readable ? mine : null, loadError, snapshotText, snapshotError, file, snapshot: snapshotStateOf(judged, snapshotError), eligibility, checkpoints: texts, checkpointError, late, anchor };
}

export interface Extras {
  /** The snapshot block's time; null until read. */
  snapshotAt: bigint | null;
  /** When the migration was cancelled; null when it wasn't, or the logs couldn't be read. */
  cancelledAt: bigint | null;
  /** Each token's own on-chain logo() value; null when it has none or it isn't read yet. */
  oldLogo: string | null;
  newLogo: string | null;
  /**
   * The USDC the pool paid the Argus Safe for the withdrawn old tokens, read from the chain (lib/sale.ts), in USDC's 6 decimals. null
   * until found, when the chain does not show exactly one such sale, and wherever the caller did not ask for it.
   */
  usdcMigrated: bigint | null;
}

/** A sale search that could not read is tried again this long after, this many times at most, per page load. */
export const SALE_RETRY_MS = 60_000;
export const SALE_RETRIES = 4;

/**
 * The reads the new screens add, each made once per migration and kept (lib/reads.ts): the snapshot block's time, the cancel date, and
 * each token's own logo(). They run outside the tick, so the tick's read budget is unchanged, and only once the migration has been read
 * (so only for a verified one). The new token's logo is asked of the new token's own address.
 *
 * `o.sale` (the migration's own page, not the start screen, whose rows show no USDC) adds the one search for the USDC migrated, once
 * claims have opened: lib/sale.ts, kept per page load.
 */
export function useMigrationExtras(read: PublicClient, entry: MigrationEntry, m: MigrationState | null, o: { sale?: boolean } = {}): Extras {
  const [snapshotAt, setSnapshotAt] = useState<bigint | null>(null);
  const [cancelledAt, setCancelledAt] = useState<bigint | null>(null);
  const [oldLogo, setOldLogo] = useState<string | null>(null);
  const [newLogo, setNewLogo] = useState<string | null>(null);
  const snapshotBlock = m && m.phase !== PHASE.Created ? m.snapshotBlock : null;
  const cancelled = m?.phase === PHASE.Cancelled;
  const oldToken = m?.oldToken ?? null;
  const newToken = m?.fresh ? m.newToken : null;
  useEffect(() => {
    if (snapshotBlock === null) return;
    let live = true;
    snapshotTime(read, snapshotBlock).then((t) => live && setSnapshotAt(t), () => undefined);
    return () => {
      live = false;
    };
  }, [read, snapshotBlock]);
  useEffect(() => {
    if (!cancelled) return;
    let live = true;
    cancelTime(read, entry.address, entry.deployTx).then((t) => live && setCancelledAt(t), () => undefined);
    return () => {
      live = false;
    };
  }, [read, entry.address, entry.deployTx, cancelled]);
  useEffect(() => {
    setOldLogo(null);
    if (!oldToken) return;
    let live = true;
    tokenLogo(read, oldToken).then((v) => live && setOldLogo(v), () => undefined);
    return () => {
      live = false;
    };
  }, [read, oldToken]);
  useEffect(() => {
    setNewLogo(null);
    if (!newToken) return;
    let live = true;
    tokenLogo(read, newToken).then((v) => live && setNewLogo(v), () => undefined);
    return () => {
      live = false;
    };
  }, [read, newToken]);
  // The USDC migrated. The facts are fixed once claims open (claimStart and withdrawnAmount never change again), so the search is
  // keyed by them and reads the latest state only when it starts.
  const [sale, setSale] = useState<{ key: string; usdc: bigint | null } | null>(null);
  const [saleTry, setSaleTry] = useState(0);
  const facts = o.sale && m ? saleFactsOf(entry.address, m) : null;
  const factsRef = useRef(facts);
  factsRef.current = facts;
  const saleKey = facts ? `${facts.migration}:${facts.claimStart}:${facts.withdrawnAmount}` : null;
  useEffect(() => {
    const f = factsRef.current;
    if (saleKey === null || !f) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    usdcMigratedOnChain(read, f).then(
      (s) => live && setSale({ key: saleKey, usdc: s?.usdc ?? null }),
      () => {
        if (live && saleTry < SALE_RETRIES) timer = setTimeout(() => setSaleTry((n) => n + 1), SALE_RETRY_MS);
      },
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [read, saleKey, saleTry]);
  return { snapshotAt, cancelledAt, oldLogo, newLogo, usdcMigrated: sale && sale.key === saleKey ? sale.usdc : null };
}
