/**
 * The wallet card: one drawing for every state the resolver (lib/view.ts) can give. Props only. It decides nothing: the label, figure,
 * headline, sentence, button and note are the view's, and the three things the container overlays are the waiting look ("Confirm in
 * wallet…" with the step line), one red sentence after a failed send, and the address typed into the check field.
 *
 * There is no amount field and no choice between kinds of claim: the view carries one fixed amount and at most one button.
 */
import { useEffect, useState, type FormEvent } from "react";
import { BUTTON, FIELD, LINK, NAMES, NEW_CONTRACT } from "../lib/copy";
import type { TokenLogo as Logo } from "../lib/logo";
import type { WalletView } from "../lib/view";
import { ArrowUpRightIcon, CheckCircleIcon, SpinnerIcon } from "../ui/icons";
import { Announce, CopyButton, ExplorerButton, InfoTip, TokenLogo, useKeepFocus } from "../ui/parts";

export interface CardToken {
  symbol: string;
  logo: Logo;
}

export interface NewContract extends CardToken {
  address: string;
  explorerHref: string | null;
  /** R9-14: v1's warning for a flagged symbol, or null. */
  flagged: string | null;
}

export interface WalletCardProps {
  view: WalletView;
  old: CardToken | null;
  /** The new token's own logo, ticker and address, read from the new token. null until there is one. */
  fresh: NewContract | null;
  /** "Trade on Argus": the new token's page on the Argus site. */
  tradeHref: string | null;
  /** "View transaction": the explorer's page for the hash this page sent, when the view has one. */
  txHref: string | null;
  /** A send is in flight: the button waits. */
  busy?: boolean;
  /** "Step 1 of 2: approve 421,112.09 KAIRO." while a two-request action waits. */
  stepLine?: string | null;
  /** One red sentence in the note's place: why the last send or request did not go through. */
  error?: string | null;
  /** Why the page cannot read at all (a skeleton card says it in red). */
  problem?: string | null;
  /** The main button: send, connect or switch, by the view's button kind. "Trade on Argus" is a link and never calls this. */
  onAction?: () => void;
  check?: { value: string; error: string | null; onCheck: (text: string) => void };
  tipOpen?: boolean;
}

export function NewContractBox({ token }: { token: NewContract }) {
  return (
    <div className="new-contract" data-testid="new-contract">
      <div className="new-contract-head">
        <TokenLogo logo={token.logo} size={24} />
        <span className="new-contract-ticker">${token.symbol}</span>
        <span className="new-contract-label">{NEW_CONTRACT}</span>
      </div>
      <div className="new-contract-row">
        <span className="mono new-contract-address" data-testid="new-token">
          {token.address}
        </span>
        <span className="icon-buttons">
          <CopyButton value={token.address} what={NEW_CONTRACT.toLowerCase()} />
          <ExplorerButton href={token.explorerHref} what={NEW_CONTRACT.toLowerCase()} />
        </span>
      </div>
      {token.flagged && (
        <p className="red-line left" data-testid="new-token-flagged">
          {token.flagged}
        </p>
      )}
    </div>
  );
}

/** "Or check any address": a read-only lookup. The field keeps the full address after a check. */
export function AddressCheck({ value, error, onCheck }: { value: string; error: string | null; onCheck: (text: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onCheck(text);
  };
  return (
    <form className="address-check" onSubmit={submit} data-testid="address-check-form">
      <div className="address-check-row">
        <input className="mono" data-testid="address-input" aria-label={NAMES.addressField} value={text} onChange={(e) => setText(e.target.value)} placeholder={FIELD.placeholder} spellCheck={false} autoComplete="off" autoCapitalize="off" />
        <button type="submit" className="btn btn-outline btn-check" data-testid="address-check">
          {BUTTON.check}
        </button>
      </div>
      {error && (
        <p className="red-line" data-testid="address-error">
          {error}
        </p>
      )}
    </form>
  );
}

export function WalletCard(p: WalletCardProps) {
  const { view, busy = false } = p;
  const token = view.figure ? (view.figure.token === "old" ? p.old : p.fresh) : null;
  const b = view.button;
  // A send for an amount of zero is drawn but can't be pressed (lib/view.ts neverSendZero); the view's note says why.
  const dead = b?.kind === "send" && (b.disabled === true || b.amount <= 0n);
  const red = p.error ?? (busy ? null : view.redLine);
  // Why a drawn button can't be pressed is always said, also when a red line holds the note's usual place.
  const deadReason = dead && red && view.note ? view.note.text : null;
  const step = busy && !p.error ? (p.stepLine ?? null) : null;
  // The card keeps the keyboard's place when its button is replaced by the result (parts.tsx useKeepFocus).
  const card = useKeepFocus<HTMLElement>(view.id);
  // For a screen reader: the step while a send waits, then the result. A red line is an alert of its own.
  const said = busy && !p.error ? (step ?? NAMES.waitingForWallet) : view.label?.tone === "done" ? [view.label.text, view.figure?.text, token?.symbol].filter(Boolean).join(" ") : "";

  if (view.id === "WAIT") {
    return (
      <section className="card wallet-card" data-testid="card" data-state={view.id} aria-busy="true" ref={card} tabIndex={-1}>
        <div className="skeleton skeleton-label" />
        <div className="skeleton skeleton-figure" />
        <div className="skeleton skeleton-button" />
        {(p.problem ?? view.redLine) && (
          <p className="red-line" data-testid="card-problem">
            {p.problem ?? view.redLine}
          </p>
        )}
        {view.show.addressCheck && p.check && <AddressCheck {...p.check} />}
      </section>
    );
  }

  return (
    <>
    <section className="card wallet-card" data-testid="card" data-state={view.id} ref={card} tabIndex={-1}>
      {view.label && (
        <p className="card-label" data-tone={view.label.tone} data-testid="card-label">
          {view.label.tone === "done" && <CheckCircleIcon size={20} />}
          {view.label.text}
        </p>
      )}
      {view.figure && (
        <p className="figure" data-testid="figure" data-raw={view.figure.raw.toString()} data-token={view.figure.token}>
          <span className="figure-number">{view.figure.text}</span>
          {token && (
            <span className="figure-unit">
              <TokenLogo logo={token.logo} size={28} />
              <span className="figure-ticker">{token.symbol}</span>
            </span>
          )}
        </p>
      )}
      {view.headline && (
        <h2 className="headline" data-testid="headline">
          {view.headline}
        </h2>
      )}
      {view.sentence && (
        <p className="sentence" data-testid="sentence">
          {view.sentence}
        </p>
      )}
      {view.show.newContract && p.fresh && <NewContractBox token={p.fresh} />}
      {b && b.kind !== "trade" && (
        <button type="button" className="btn btn-main btn-primary" data-testid="action" data-kind={b.kind} data-action={b.kind === "send" ? b.action : undefined} data-busy={busy ? "true" : "false"} disabled={dead} aria-disabled={busy || dead} aria-busy={busy} onClick={dead || busy ? undefined : p.onAction}>
          {busy ? (
            <>
              <SpinnerIcon size={16} />
              {BUTTON.confirmInWallet}
            </>
          ) : (
            b.text
          )}
        </button>
      )}
      {b?.kind === "trade" && p.tradeHref && (
        <a className="btn btn-main btn-outline" data-testid="trade" href={p.tradeHref} target="_blank" rel="noopener noreferrer">
          {b.text}
          <ArrowUpRightIcon size={14} />
        </a>
      )}
      {deadReason && (
        <p className="note" data-testid="dead-reason">
          <span className="note-in">{deadReason}</span>
        </p>
      )}
      {red ? (
        // D15's line sits under its headline, so it starts where the headline does; under a button it is centred like the note.
        <p className={view.id === "D15" ? "red-line left" : "red-line"} data-testid="red-line" role="alert">
          {red}
        </p>
      ) : step ? (
        <p className="note" data-testid="step-line">
          {step}
        </p>
      ) : view.note ? (
        <p className="note" data-testid="note">
          <span className="note-in">
            {view.note.text}
            {view.note.tooltip && <InfoTip text={view.note.tooltip} initialOpen={p.tipOpen} />}
          </span>
        </p>
      ) : null}
      {view.show.addressCheck && p.check && <AddressCheck {...p.check} />}
      {view.show.txLink && p.txHref && (
        <a className="tx-link" data-testid="tx-link" href={p.txHref} target="_blank" rel="noopener noreferrer">
          <span>{LINK.viewTransaction}</span>
          <ArrowUpRightIcon size={12} />
        </a>
      )}
    </section>
    <Announce text={said} testid="card-status" />
    </>
  );
}
