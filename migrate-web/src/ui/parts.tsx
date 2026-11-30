/**
 * Small props-only parts shared by the screens: the phase badge, the token logo, the countdown, the step segments, the closed section,
 * the tooltip and the copy and explorer buttons. They draw what they are given; none reads the chain or a wallet.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { countdownParts, runningNow, type ClockAnchor } from "../lib/clock";
import { NAMES, type BadgeDot, type Step } from "../lib/copy";
import type { TokenLogo as Logo } from "../lib/logo";
import { takeArrival } from "../lib/route";
import { CheckIcon, ChevronDownIcon, CopyIcon, ExternalLinkIcon, InfoIcon } from "./icons";

/**
 * Keeps the keyboard's place when the thing that held focus is replaced: a send button that becomes a result, a wallet button that
 * becomes "Connect wallet". A removed element drops focus to the page body, and the next Tab would start from the top of the page.
 * When `key` changes and focus was last inside the element this ref is on, and is on nothing now, it goes to `pick`'s element, or to
 * the element itself (give it tabIndex -1). Focus that moved somewhere else on purpose is left alone.
 */
export function useKeepFocus<T extends HTMLElement>(key: string, pick?: (root: T) => HTMLElement | null) {
  const ref = useRef<T>(null);
  const started = useRef(false);
  // Read while rendering, so before the page is changed: was focus inside, in what is about to be replaced? It asks the page itself
  // and waits for no focus event, which a browser does not send to a window that is not the front one.
  const inside = useRef(false);
  inside.current = typeof document !== "undefined" && ref.current !== null && ref.current.contains(document.activeElement);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      return;
    }
    const root = ref.current;
    const active = document.activeElement;
    if (!root || !inside.current || (active !== null && active !== document.body)) return;
    (pick?.(root) ?? root).focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return ref;
}

/** A screen's heading takes focus when the screen was arrived at from inside the page (lib/route.ts). Give the heading tabIndex -1. */
export function useArrivalFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (takeArrival()) ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}

/** Said to a screen reader when it changes, and drawn nowhere: a send waiting, a send landed, an address copied. */
export function Announce({ text, testid }: { text: string; testid?: string }) {
  return (
    <span className="sr-only" role="status" data-testid={testid}>
      {text}
    </span>
  );
}

/** A neutral pill with a status dot (design U6). */
export function Badge({ text, dot }: { text: string; dot: BadgeDot }) {
  return (
    <span className="pill" data-testid="stage-badge" data-dot={dot}>
      <span className="pill-dot" aria-hidden="true" />
      {text}
    </span>
  );
}

/**
 * One token's logo: the site's monogram first, and the token's own image over it once it has pixels, so a refused image costs nothing.
 * The image is only ever an <img>: the page never fetches it by script, and sends no referrer.
 */
export function TokenLogo({ logo, size }: { logo: Logo; size: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [logo.src]);
  return (
    <span className="logo" style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.38)) }} data-token={logo.token} data-source={logo.source} data-colour={logo.monogram.index + 1} aria-hidden="true">
      {logo.monogram.letters}
      {logo.src && <img src={logo.src} alt="" referrerPolicy="no-referrer" decoding="async" style={shown ? undefined : { opacity: 0 }} onLoad={(e) => setShown(e.currentTarget.naturalWidth > 0)} onError={() => setShown(false)} />}
    </span>
  );
}

export interface CountdownProps {
  /** The chain clock's anchor (lib/clock.ts). The device's wall clock is never the base. */
  anchor: ClockAnchor;
  target: bigint;
  label: string;
  /** Chain time from which the numbers are red (the last 14 days of claims), or null. */
  redFrom: bigint | null;
  /** Called once when the target is reached: the page then asks the chain; the stage never flips from this clock. */
  onZero?: () => void;
  /** A fixed chain time instead of the running clock, for still pictures. */
  frozen?: bigint;
}

/** "10d 10h 23m 07s", one tick a second. Only this component re-renders each second; it makes no chain read. */
export function Countdown({ anchor, target, label, redFrom, onZero, frozen }: CountdownProps) {
  const read = () => frozen ?? runningNow(anchor, performance.now());
  const [now, setNow] = useState(read);
  useEffect(() => {
    setNow(read());
    if (frozen !== undefined) return;
    const id = setInterval(() => setNow(read()), 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, frozen]);
  const parts = countdownParts(target, now);
  const fired = useRef<bigint | null>(null);
  useEffect(() => {
    if (parts.done && fired.current !== target) {
      fired.current = target;
      onZero?.();
    }
  }, [parts.done, target, onZero]);
  const red = redFrom !== null && now >= redFrom;
  const groups: Array<[string, string]> = [[parts.days, "d"], [parts.hours, "h"], [parts.minutes, "m"], [parts.seconds, "s"]];
  return (
    <div className="countdown" data-testid="countdown" data-red={red ? "true" : "false"} role="timer">
      <div className="countdown-time">
        {groups.map(([n, u]) => (
          <span key={u} className="countdown-group">
            <span className="countdown-n">{n}</span>
            <span className="countdown-u">{u}</span>
          </span>
        ))}
      </div>
      <div className="countdown-label">{label}</div>
    </div>
  );
}

/** Three thin segments: Deposit, Migrate, Claim. */
export function Steps({ steps }: { steps: readonly Step[] }) {
  return (
    <ol className="steps" data-testid="steps" aria-label={NAMES.steps}>
      {steps.map((s) => (
        <li key={s.title} className="step" data-state={s.state} aria-current={s.state === "active" ? "step" : undefined}>
          <span className="step-bar" aria-hidden="true" />
          <span className="step-title">
            {s.state === "done" && <CheckIcon size={12} className="step-tick" />}
            {s.title}
          </span>
          <span className="step-caption">{s.caption}</span>
        </li>
      ))}
    </ol>
  );
}

/** A closed section that opens under its own header row (Details, Burn what's left). Closed unless told otherwise. */
export function Fold({ title, testid, initialOpen = false, children }: { title: string; testid: string; initialOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initialOpen);
  const id = useId();
  return (
    <section className="card fold" data-testid={testid} data-open={open ? "true" : "false"}>
      <button type="button" className="fold-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        <span>{title}</span>
        <span className="chevron" aria-hidden="true">
          <ChevronDownIcon size={14} />
        </span>
      </button>
      {/* Always on the page, so the header's aria-controls names an element that exists; closed, it is hidden and empty. */}
      <div className="fold-body" id={id} hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}

/** The one tooltip (on "Deposits are final."): opens on hover, on keyboard focus and on a tap. */
export function InfoTip({ text, initialOpen = false }: { text: string; initialOpen?: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  // Escape closes it also while the pointer or the keyboard is still on it, until either leaves.
  const [dismissed, setDismissed] = useState(false);
  const id = useId();
  const close = () => {
    setOpen(false);
    setDismissed(false);
  };
  return (
    <span className="tip" data-open={open ? "true" : "false"} data-dismissed={dismissed ? "true" : "false"} onMouseLeave={() => setDismissed(false)}>
      <button
        type="button"
        className="tip-button"
        aria-label={NAMES.moreInfo}
        aria-describedby={id}
        aria-expanded={open && !dismissed}
        data-testid="tip"
        onClick={() => {
          setDismissed(false);
          setOpen((v) => (dismissed ? true : !v));
        }}
        onBlur={close}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          setOpen(false);
          setDismissed(true);
        }}
      >
        <InfoIcon size={14} />
      </button>
      <span className="tip-box" role="tooltip" id={id}>
        {text}
      </span>
    </span>
  );
}

/** Copies one address. The icon turns into a tick for a moment. */
export function CopyButton({ value, what }: { value: string; what: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <>
      <button type="button" className="icon-button" aria-label={copied ? NAMES.copied : NAMES.copyAddress(what)} data-testid="copy" onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => undefined)}>
        {copied ? <CheckIcon size={14} className="ok" /> : <CopyIcon size={14} />}
      </button>
      <Announce text={copied ? NAMES.copied : ""} />
    </>
  );
}

/** Opens one address on the explorer in a new tab. Nothing when there is no address to link. */
export function ExplorerButton({ href, what }: { href: string | null; what: string }) {
  if (!href) return null;
  return (
    <a className="icon-button" href={href} target="_blank" rel="noopener noreferrer" aria-label={NAMES.viewOnExplorer(what)} data-testid="explorer">
      <ExternalLinkIcon size={14} />
    </a>
  );
}
