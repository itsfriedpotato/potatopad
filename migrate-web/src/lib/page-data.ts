/**
 * Everything on a migration page that is not the wallet card, and the start screen's row, worked out from one read of the migration:
 * the badge, the countdown's target, the three steps, the deposit progress card, Details and Questions, with the migration's own dates,
 * share and rate filled in. Pure: it formats what the engine read, and leaves out whatever is not known yet instead of guessing.
 *
 * Two values the design shows are not stored by the contract. The eligible total and the holder count come from the verified snapshot
 * file (the sum and the number of the leaves that rebuilt the on-chain root). The USDC migrated is read from the source pool's own log
 * of the Argus Safe's sale (lib/sale.ts); the operator's setting is its fallback, and with neither it is left out.
 */
import type { Address } from "viem";
import { PHASE } from "./abi";
import { countdownTarget, type CountdownTarget } from "./clock";
import { badgeFor, CANT_VERIFY_BADGE, detailsFor, PROGRESS, questionsFor, showsProgress, START, stepsFor, type BadgeDot, type DetailsData, type Question, type Step } from "./copy";
import { compact1, dateShort, dateTime, displayCount, figure, fullCount, rate4, shareFraction, shareOf, wholeDays } from "./format";
import { lateShare } from "./late";
import { USDC_DECIMALS } from "./migrations";
import type { MigrationState } from "./reads";
import type { SnapshotFile } from "./safety";
import { stageOf, tabOf, urgent, type Stage, type Tab } from "./stage";

export interface PageFacts {
  m: MigrationState;
  migration: Address;
  /** The file-level verdict on the snapshot (lib/safety.ts checkSnapshotFile); null while loading. */
  file: SnapshotFile | null;
  /** The snapshot block's time, or null until read. */
  snapshotAt: bigint | null;
  /** When the migration was cancelled, or null. */
  cancelledAt: bigint | null;
  /** The USDC migrated in raw units (6 decimals): the chain's figure, else the operator's setting, else null (lib/sale.ts usdcMigratedShown). */
  usdcMigrated: bigint | null;
}

export interface Progress {
  label: string;
  /** "23.1" (the caller adds the % sign). */
  share: string;
  /** The bar's fill, 0 to 1. */
  fraction: number;
  /** "181.3M of 785.0M KAIRO". */
  amounts: string;
  /** "1.34K", the site's token card format. */
  holders: string;
}

export interface PageData {
  stage: Stage;
  tab: Tab | null;
  badge: { text: string; dot: BadgeDot } | null;
  countdown: (CountdownTarget & { urgent: boolean }) | null;
  /** The start row's ended text: "Closed Mar 17". */
  closed: string | null;
  steps: [Step, Step, Step] | null;
  /** null where the card isn't shown, or while the snapshot file isn't verified yet (a skeleton). */
  progress: Progress | null;
  /** The share for the start row's bar: known as soon as the file is verified, in every stage. */
  share: { text: string; fraction: number } | null;
  details: DetailsData;
  questions: Question[];
}

/** The verified file's eligible total and holder count, or null until it has passed the whole-file check. */
export function eligibleOf(file: SnapshotFile | null): { total: bigint; count: number } | null {
  return file?.kind === "ok" ? { total: file.total, count: file.count } : null;
}

export function pageData(f: PageFacts): PageData {
  const { m } = f;
  const stage = stageOf(m);
  const old = m.old.symbol;
  const eligible = eligibleOf(f.file);
  // totalDeposited is never reduced by the withdrawal (the contract keeps withdrawnAmount apart), so this is the final share later on.
  const share = eligible ? { text: shareOf(m.totalDeposited, eligible.total), fraction: shareFraction(m.totalDeposited, eligible.total) } : null;
  const deposited = compact1(m.totalDeposited, m.old.decimals);
  const rate = m.rateWad > 0n && m.fresh ? rate4(m.rateWad, m.old.decimals, m.fresh.decimals) : null;
  const target = countdownTarget(stage, m);

  return {
    stage,
    tab: tabOf(stage),
    badge: badgeFor(stage),
    countdown: target ? { ...target, urgent: urgent(m) } : null,
    closed: stage === "ended" && m.burnAt > 0n ? START.closed(dateShort(m.burnAt)) : null,
    steps: stepsFor(stage, {
      depositEnd: m.depositEnd > 0n ? dateShort(m.depositEnd) : "",
      claimDays: wholeDays(m.claimDuration),
      share: share?.text ?? null,
      usdc: f.usdcMigrated === null ? null : compact1(f.usdcMigrated, USDC_DECIMALS),
      burnAt: m.burnAt > 0n ? dateShort(m.burnAt) : "",
      cancelledOn: f.cancelledAt === null ? null : dateShort(f.cancelledAt),
    }),
    progress: showsProgress(stage) && eligible && share ? { label: PROGRESS.label(stage), share: share.text, fraction: share.fraction, amounts: PROGRESS.amounts(deposited, compact1(eligible.total, m.old.decimals), old), holders: displayCount(eligible.count) } : null,
    share,
    details: detailsFor(stage, {
      old,
      snapshot: f.snapshotAt === null ? null : dateTime(f.snapshotAt),
      deposited,
      eligible: eligible ? compact1(eligible.total, m.old.decimals) : null,
      holders: eligible ? fullCount(eligible.count) : null,
      usdc: f.usdcMigrated === null ? null : figure(f.usdcMigrated, USDC_DECIMALS),
      rate,
      oldToken: m.oldToken,
      newToken: m.fresh ? m.newToken : null,
      migration: f.migration,
    }),
    questions: questionsFor(stage, {
      old,
      share: lateShare(m.latePenaltyBps),
      cancelFrom: m.depositEnd > 0n ? dateTime(m.depositEnd + m.cancelGrace) : "",
      burnAt: m.burnAt > 0n ? dateTime(m.burnAt) : "",
      rate: rate ?? "",
      phaseOpen: m.phase === PHASE.Open,
    }),
  };
}

/**
 * A page that can't be verified shows nothing read from the contract: the red badge, and no countdown, steps, progress, Details or
 * Questions. Used for a hard verdict, where `pageData` is never called at all.
 */
export const CANT_VERIFY_PAGE = { badge: CANT_VERIFY_BADGE, countdown: null, steps: null, progress: null, details: null, questions: [] as Question[] } as const;
