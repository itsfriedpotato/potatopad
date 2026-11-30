/**
 * What sits under the wallet card on a migration page, props only: the deposit progress card, the closed Details section, "Burn what's
 * left" (a second closed section, only after claims close, U20), the Questions list (one open at a time), and the closed section that
 * keeps v1's way to cancel a migration that was never migrated.
 */
import { useId, useState } from "react";
import { BURN, BUTTON, CANCEL, DETAILS, LINK, NAMES, QUESTIONS_TITLE, type DetailsData, type Question } from "../lib/copy";
import { shortAddress } from "../lib/format";
import type { Progress } from "../lib/page-data";
import type { BurnView } from "../lib/view";
import { ArrowUpRightIcon, CheckCircleIcon, ChevronDownIcon, SpinnerIcon, UsersIcon } from "../ui/icons";
import { Announce, CopyButton, ExplorerButton, Fold, useKeepFocus } from "../ui/parts";

/** "Deposited so far 23.1%", the bar, then "181.3M of 785.0M KAIRO · 1.34K". null draws the skeleton (the snapshot file is not verified yet). */
export function ProgressCard({ progress }: { progress: Progress | null }) {
  if (!progress) {
    return (
      <section className="card progress-card" data-testid="progress" aria-busy="true">
        <div className="skeleton skeleton-label" />
        <div className="skeleton skeleton-bar" />
      </section>
    );
  }
  return (
    <section className="card progress-card" data-testid="progress">
      <div className="progress-head">
        <span className="progress-label">{progress.label}</span>
        <span className="progress-share" data-testid="progress-share">
          {progress.share}%
        </span>
      </div>
      <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.fraction * 100)} aria-label={progress.label}>
        <span className="meter-fill" style={{ width: `${progress.fraction * 100}%` }} />
      </div>
      <p className="progress-amounts">
        <span>{progress.amounts}</span>
        <span aria-hidden="true">·</span>
        <span className="holders">
          <UsersIcon size={12} />
          <span aria-hidden="true">{progress.holders}</span>
          <span className="sr-only">{NAMES.holders(progress.holders)}</span>
        </span>
      </p>
    </section>
  );
}

/** Closed by default. Rows the page does not have yet are simply absent (lib/copy.ts detailsFor). */
export function Details({ details, addressHref, initialOpen }: { details: DetailsData; addressHref: (address: string) => string | null; initialOpen?: boolean }) {
  return (
    <Fold title={DETAILS.title} testid="details" initialOpen={initialOpen}>
      {details.rows.length > 0 && (
        <dl className="detail-rows">
          {details.rows.map((r) => (
            <div key={r.label} className="detail-row">
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <ul className="chips">
        {details.contracts.map((c) => (
          <li key={c.label} className="chip" data-testid="contract-chip">
            <span className="chip-label">{c.label}</span>
            <span className="mono chip-address" title={c.address}>
              {shortAddress(c.address)}
            </span>
            <span className="icon-buttons">
              <CopyButton value={c.address} what={c.label.toLowerCase()} />
              <ExplorerButton href={addressHref(c.address)} what={c.label.toLowerCase()} />
            </span>
          </li>
        ))}
      </ul>
    </Fold>
  );
}

/** One open at a time: opening a question closes any other. */
export function Questions({ questions, initialOpen = null }: { questions: readonly Question[]; initialOpen?: number | null }) {
  const [open, setOpen] = useState<number | null>(initialOpen);
  const id = useId();
  if (questions.length === 0) return null;
  return (
    <section className="questions" data-testid="questions">
      <h2 className="questions-title">{QUESTIONS_TITLE}</h2>
      <div className="card questions-list">
        {questions.map((item, i) => {
          const isOpen = open === i;
          return (
            <div key={item.q} className="question" data-open={isOpen ? "true" : "false"}>
              <button type="button" className="question-head" aria-expanded={isOpen} aria-controls={`${id}-${i}`} onClick={() => setOpen(isOpen ? null : i)}>
                <span>{item.q}</span>
                <span className="chevron" aria-hidden="true">
                  <ChevronDownIcon size={14} />
                </span>
              </button>
              {/* Always on the page, so the question's aria-controls names an element that exists; closed, it is hidden and empty. */}
              <p className="answer" id={`${id}-${i}`} hidden={!isOpen}>
                {isOpen && item.a}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export interface BurnSectionProps {
  view: NonNullable<BurnView>;
  /** The tick box. A tick is for one wallet and one attempt (v1), so the container owns it. */
  confirmed: boolean;
  onConfirm: (ticked: boolean) => void;
  busy: boolean;
  error: string | null;
  onBurn: () => void;
  /** No wallet connected: the section asks to connect instead of offering the button. */
  connected: boolean;
  onConnect: () => void;
  txHref: string | null;
  initialOpen?: boolean;
}

export function BurnSection(p: BurnSectionProps) {
  const v = p.view;
  // The Burn button is replaced by the result: the keyboard's place goes to the result, and a screen reader is told both.
  const body = useKeepFocus<HTMLDivElement>(v.id);
  return (
    <Fold title={v.title} testid="burn-section" initialOpen={p.initialOpen}>
      <Announce text={p.busy ? NAMES.waitingForWallet : v.id === "F3" ? v.done : ""} testid="burn-status" />
      {v.id === "F3" ? (
        <div className="burn-done" data-testid="burned" ref={body} tabIndex={-1}>
          <p className="burn-done-line">
            <CheckCircleIcon size={20} className="ok" />
            {v.done}
          </p>
          {p.txHref && (
            <a className="tx-link" data-testid="burn-tx-link" href={p.txHref} target="_blank" rel="noopener noreferrer">
              <span>{LINK.viewTransaction}</span>
              <ArrowUpRightIcon size={12} />
            </a>
          )}
        </div>
      ) : (
        <div className="burn" ref={body} tabIndex={-1}>
          <label className="tick">
            <input type="checkbox" data-testid="burn-all-confirm" checked={p.confirmed} onChange={(e) => p.onConfirm(e.target.checked)} />
            <span>{v.confirm}</span>
          </label>
          {p.connected ? (
            <button type="button" className="btn btn-main btn-sell" data-testid="burn-all-send" disabled={!p.confirmed && !p.busy} aria-disabled={p.busy || !p.confirmed} aria-busy={p.busy} onClick={p.busy || !p.confirmed ? undefined : p.onBurn}>
              {p.busy ? (
                <>
                  <SpinnerIcon size={16} />
                  {BUTTON.confirmInWallet}
                </>
              ) : (
                v.button
              )}
            </button>
          ) : (
            <button type="button" className="btn btn-main btn-primary" data-testid="burn-connect" onClick={p.onConnect}>
              {BUTTON.connect}
            </button>
          )}
          {p.error && (
            <p className="red-line" data-testid="burn-all-message" role="alert">
              {p.error}
            </p>
          )}
        </div>
      )}
    </Fold>
  );
}

/** Only once the contract allows it (v1's gate): any connected wallet may cancel a migration whose pool was never migrated. */
export function CancelSection({ busy, error, onCancel }: { busy: boolean; error: string | null; onCancel: () => void }) {
  return (
    <Fold title={CANCEL.title} testid="cancel-section">
      <p className="sentence small">{CANCEL.body}</p>
      <button type="button" className="btn btn-main btn-outline" data-testid="cancel-stale" disabled={busy} aria-busy={busy} onClick={onCancel}>
        {busy ? (
          <>
            <SpinnerIcon size={16} />
            {BUTTON.confirmInWallet}
          </>
        ) : (
          CANCEL.button
        )}
      </button>
      {error && (
        <p className="red-line" data-testid="cancel-stale-message" role="alert">
          {error}
        </p>
      )}
    </Fold>
  );
}
