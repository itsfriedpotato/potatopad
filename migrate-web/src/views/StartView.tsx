/**
 * The start screen, props only (design U4): the title, the Live / Claim / Ended tabs with their counts, one full-width row per
 * migration, and the empty state. A row is one link to that migration's page; its "button" is part of that link and never sends.
 */
import { useId, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { NAMES, START, type BadgeDot } from "../lib/copy";
import type { TokenLogo as Logo } from "../lib/logo";
import type { Tab } from "../lib/stage";
import { Badge, Countdown, TokenLogo, useArrivalFocus, type CountdownProps } from "../ui/parts";

export const TABS: readonly Tab[] = ["live", "claim", "ended"];

export interface RowProps {
  /** null: a migration this page can't verify. It is not a link and shows nothing but its badge. */
  link: { href: string; onClick: (e: MouseEvent<HTMLAnchorElement>) => void } | null;
  /** The old token's own logo and ticker; null when nothing of the migration may be shown. */
  token: { ticker: string; logo: Logo } | null;
  /**
   * The migration's own address, in full, on a row the page can't verify: it is what tells one such row from another, and it is the
   * build's setting, never anything read from the contract. null on every other row. It wraps; it is never shortened.
   */
  address: string | null;
  badge: { text: string; dot: BadgeDot } | null;
  /** "You can deposit 421,112.09 KAIRO": only with a wallet connected that has something to do. */
  line: { prefix: string; amount: string; ticker: string } | null;
  share: { text: string; fraction: number } | null;
  countdown: CountdownProps | null;
  /** "Closed Mar 17" on an ended row. */
  closed: string | null;
  button: { text: string; primary: boolean } | null;
}

export function Row(p: RowProps) {
  const body = (
    <>
      <div className="row-token">
        {p.token && <TokenLogo logo={p.token.logo} size={48} />}
        <div className="row-name">
          <div className="row-name-line">
            {p.token && <span className="row-ticker">{`$${p.token.ticker}`}</span>}
            {p.badge && <Badge {...p.badge} />}
          </div>
          {p.address && (
            <p className="row-address mono" data-testid="row-address">
              {p.address}
            </p>
          )}
          {p.line && (
            <p className="row-line" data-testid="row-line">
              {p.line.prefix}{" "}
              <strong>
                {p.line.amount} {p.line.ticker}
              </strong>
            </p>
          )}
        </div>
      </div>
      {p.share && (
        <div className="row-share">
          <div className="row-share-head">
            <span>{START.deposited}</span>
            <span className="row-share-value" data-testid="row-share">
              {p.share.text}%
            </span>
          </div>
          <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.share.fraction * 100)} aria-label={START.deposited}>
            <span className="meter-fill" style={{ width: `${p.share.fraction * 100}%` }} />
          </div>
        </div>
      )}
      {(p.countdown || p.closed || p.button) && (
        <div className="row-end">
          {p.countdown ? <Countdown {...p.countdown} /> : p.closed ? <span className="row-closed">{p.closed}</span> : <span />}
          {p.button && (
            <span className={`btn btn-row ${p.button.primary ? "btn-primary" : "btn-outline"}`} data-testid="row-button">
              {p.button.text}
            </span>
          )}
        </div>
      )}
    </>
  );
  return p.link ? (
    <a className="card row" href={p.link.href} onClick={p.link.onClick} data-testid="row">
      {body}
    </a>
  ) : (
    <div className="card row" data-testid="row" data-unverified="true">
      {body}
    </div>
  );
}

export interface StartViewProps {
  active: Tab;
  /** A count is printed once it is known, never an unearned 0. */
  counts: Record<Tab, number | null>;
  onTab: (tab: Tab) => void;
  /** The rows of the active tab, already rendered (each one is its own migration's engine in the container). */
  children: ReactNode;
  /** The active tab is known to hold nothing. */
  empty: boolean;
}

export function StartView(p: StartViewProps) {
  const heading = useArrivalFocus<HTMLHeadingElement>();
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  // The tab pattern's keys: Left and Right move to the next tab and select it, Home and End go to the ends. Tab leaves the list.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = TABS.indexOf(p.active);
    const to = e.key === "ArrowRight" ? (at + 1) % TABS.length : e.key === "ArrowLeft" ? (at - 1 + TABS.length) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    p.onTab(TABS[to]);
    list.current?.querySelector<HTMLButtonElement>(`[data-testid="tab-${TABS[to]}"]`)?.focus();
  };
  return (
    <main className="page wide" data-testid="start">
      <h1 className="start-title" ref={heading} tabIndex={-1}>
        {START.title}
      </h1>
      <p className="start-subtitle">{START.subtitle}</p>
      <div className="tabs" role="tablist" aria-label={NAMES.tabs} ref={list} onKeyDown={onKeyDown}>
        {TABS.map((tab) => (
          <button key={tab} type="button" role="tab" className="tab" id={`${id}-${tab}`} aria-selected={p.active === tab} aria-controls={`${id}-panel`} tabIndex={p.active === tab ? 0 : -1} data-testid={`tab-${tab}`} onClick={() => p.onTab(tab)}>
            {START.tabs[tab]}
            {p.counts[tab] !== null && <span className="tab-count">{p.counts[tab]}</span>}
          </button>
        ))}
      </div>
      <div className="rows" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${p.active}`}>
        {p.children}
        {p.empty && (
          <div className="card row-empty" data-testid="empty">
            {START.empty[p.active]}
          </div>
        )}
      </div>
    </main>
  );
}
