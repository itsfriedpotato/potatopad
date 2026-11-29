/**
 * The walk-through (preview only, never a production build): the app itself, start to finish, on sample data. The start screen, the
 * migration's page, and every step a holder takes: connect, deposit, wait while the pool migrates, claim, and burn what is left.
 *
 * It is the gallery's composition (fixtures through the real resolver and the real views) with one difference: the buttons work. A
 * press changes the SAMPLE state the next screen is resolved from, exactly as a mined transaction would change the chain's. Nothing
 * is read from a chain and no wallet is asked: "Connect wallet" connects the design's sample holder, and a send waits a moment and lands.
 *
 * Time does not pass here, so the strip carries the stages: Deposits open, Migrating, Claims open, Ended. In the real app the chain's
 * clock and the Argus Safe move a migration through them.
 */
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { PHASE } from "../../lib/abi";
import { CANT_VERIFY_BADGE, showsProgress, STEP_LINE } from "../../lib/copy";
import { shortAddress, signedFigure } from "../../lib/format";
import { pageData } from "../../lib/page-data";
import type { Eligibility } from "../../lib/safety";
import { burnView, resolveWalletView, rowButton, rowLine, type LateState, type Session, type ViewInput } from "../../lib/view";
import { Shell } from "../../ui/Shell";
import { addressUrl, DEFAULT_ARGUS_SITE, DEFAULT_EXPLORER, tradeUrl, txUrl } from "../../ui/site";
import { WalletButton } from "../../ui/WalletButton";
import { MigrationPage } from "../../views/MigrationPage";
import { BurnSection } from "../../views/Sections";
import { Row, StartView } from "../../views/StartView";
import { countdown, tokens } from "../gallery/Gallery";
import { claims, deposits, ended, ENTITLEMENT, FILE, HOLDER, input, k, migrating, MIGRATION, S, SNAPSHOT_AT, TX, USDC_MIGRATED, wallet } from "../gallery/fixtures";
import type { Tab } from "../../lib/stage";

const YEAR = 2026;
/** How long a sample send "waits for the wallet" before it lands. Long enough to read the step line, short enough not to bore. */
const SEND_MS = 1_400;

export const FLOW_STAGES = ["deposits", "migrating", "claims", "ended"] as const;
export type FlowStage = (typeof FLOW_STAGES)[number];
export const FLOW_STAGE_NAME: Record<FlowStage, string> = { deposits: "Deposits open", migrating: "Migrating", claims: "Claims open", ended: "Ended" };

/** Everything the walk-through remembers. The screens are resolved from this and from nothing else. */
export interface FlowState {
  stage: FlowStage;
  connected: boolean;
  /** The sample holder deposited its whole snapshot balance while deposits were open. */
  deposited: boolean;
  /** It claimed: on time when it deposited, with the balance check when it did not. */
  claimed: boolean;
  burned: boolean;
}
export const FLOW_START: FlowState = { stage: "deposits", connected: false, deposited: false, claimed: false, burned: false };

const eligible: Eligibility = { kind: "eligible", snapshotBalance: S, proof: [] };

/** The resolver's input for a walk-through state: what the chain, the files and the wallet would say at that point. */
export function flowInput(s: FlowState): ViewInput {
  const m =
    s.stage === "deposits"
      ? deposits(s.deposited ? { totalDeposited: k(181_300_000n) + S } : {})
      : s.stage === "migrating"
        ? migrating()
        : s.stage === "claims"
          ? claims()
          : ended(s.burned ? { phase: PHASE.Burned } : {});
  if (!s.connected) return input({ m, subject: { kind: "none" }, w: null, eligibility: null });
  const late = s.stage === "claims" || s.stage === "ended";
  const onTime = s.deposited;
  const w = wallet({
    oldBalance: s.deposited || (s.claimed && !onTime) ? 0n : S,
    deposited: onTime ? S : 0n,
    lateDeposited: !onTime && s.claimed ? S : 0n,
    entitlement: late && onTime && !s.claimed ? ENTITLEMENT : 0n,
    claimed: onTime && s.claimed,
    newBalance: s.claimed ? ENTITLEMENT : 0n,
  });
  const limit: LateState = late && !onTime ? { kind: "ok", limit: S, available: s.claimed ? 0n : S, capped: false, eligibility: [] } : { kind: "loading" };
  const session: Session = {
    ...(s.stage === "deposits" && s.deposited ? { depositTx: TX } : {}),
    ...(s.claimed && s.stage === "claims" ? (onTime ? { claimTx: TX } : { lateTx: TX }) : {}),
    ...(s.burned ? { burnTx: TX } : {}),
  };
  return input({ m, subject: { kind: "connected", address: HOLDER }, w, eligibility: eligible, late: limit, session });
}

/** What a landed send changes. A press the state does not offer changes nothing. */
export function afterSend(s: FlowState, action: "deposit" | "claim" | "lateClaim" | "refund"): FlowState {
  if (action === "deposit" && s.stage === "deposits") return { ...s, deposited: true };
  if ((action === "claim" || action === "lateClaim") && s.stage === "claims") return { ...s, claimed: true };
  return s;
}

function FlowBar({ s, onStage, onReset }: { s: FlowState; onStage: (stage: FlowStage) => void; onReset: () => void }) {
  return (
    <div className="preview-bar" role="note" data-testid="preview-bar" data-bare="false">
      <p className="preview-notice" data-testid="preview-notice">
        Preview: sample data. Nothing here is live.
      </p>
      <nav className="preview-nav" aria-label="Stage of the sample migration">
        {FLOW_STAGES.map((stage) => (
          <a key={stage} href="#" aria-current={s.stage === stage ? "step" : undefined} data-testid={`flow-stage-${stage}`} onClick={(e) => { e.preventDefault(); onStage(stage); }}>
            {FLOW_STAGE_NAME[stage]}
          </a>
        ))}
        <a href="#" data-testid="flow-reset" onClick={(e) => { e.preventDefault(); onReset(); }}>
          Start over
        </a>
        <a href="/gallery" data-testid="preview-all">
          All screens
        </a>
      </nav>
    </div>
  );
}

export function Flow() {
  const [s, setS] = useState<FlowState>(FLOW_START);
  const [screen, setScreen] = useState<"start" | "page">("start");
  const [picked, setPicked] = useState<Tab | null>(null);
  const [busy, setBusy] = useState<null | "approve" | "send">(null);
  const [burnTick, setBurnTick] = useState(false);
  const [burning, setBurning] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const later = (ms: number, run: () => void) => timers.current.push(window.setTimeout(run, ms));

  const i = flowInput(s);
  const m = i.m!;
  const view = resolveWalletView(i);
  const pd = pageData({ m, migration: MIGRATION, file: FILE, snapshotAt: SNAPSHOT_AT, cancelledAt: null, usdcMigrated: m.fresh ? USDC_MIGRATED : null });
  const t = tokens(i)!;
  const connect = () => setS((prev) => ({ ...prev, connected: true }));
  const disconnect = () => setS((prev) => ({ ...prev, connected: false }));
  const toStage = (stage: FlowStage) => {
    if (busy || burning) return;
    setPicked(null);
    setBurnTick(false);
    // A claim made in the claim window stays made; going back before it un-makes it, as it never happened yet.
    setS((prev) => ({ ...prev, stage, claimed: stage === "claims" || stage === "ended" ? prev.claimed : false, burned: stage === "ended" ? prev.burned : false }));
  };
  const reset = () => {
    if (busy || burning) return;
    setS(FLOW_START);
    setScreen("start");
    setPicked(null);
    setBurnTick(false);
  };

  const onAction = () => {
    const b = view.button;
    if (!b || busy) return;
    if (b.kind === "connect") return connect();
    if (b.kind !== "send" || b.disabled) return;
    const land = () => {
      setS((prev) => afterSend(prev, b.action));
      setBusy(null);
    };
    // A deposit is two requests in the real app: the exact approval, then the deposit. A claim is one.
    if (view.signs.some((sign) => sign.call === "approve")) {
      setBusy("approve");
      later(SEND_MS, () => {
        setBusy("send");
        later(SEND_MS, land);
      });
    } else {
      setBusy("send");
      later(SEND_MS, land);
    }
  };

  const header = (
    <WalletButton
      state={s.connected ? { kind: "connected", address: HOLDER, wrongNetwork: false } : { kind: "disconnected", connecting: false, wrongNetwork: false }}
      onConnect={connect}
      onDisconnect={disconnect}
      explorerHref={s.connected ? addressUrl(DEFAULT_EXPLORER, HOLDER) : null}
    />
  );
  const stop = (run: () => void) => (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    run();
    window.scrollTo(0, 0);
  };

  if (screen === "start") {
    const home: Tab = pd.tab ?? "live";
    const active = picked ?? home;
    const counts: Record<Tab, number> = { live: home === "live" ? 1 : 0, claim: home === "claim" ? 1 : 0, ended: home === "ended" ? 1 : 0 };
    return (
      <div data-flow="start" data-flow-stage={s.stage}>
        <FlowBar s={s} onStage={toStage} onReset={reset} />
        <Shell wallet={header} year={YEAR}>
          <StartView active={active} counts={counts} onTab={setPicked} empty={active !== home}>
            {active === home && (
              <Row
                link={{ href: `/m/${MIGRATION}`, onClick: stop(() => setScreen("page")) }}
                token={{ ticker: m.old.symbol, logo: t.old.logo }}
                address={null}
                badge={pd.badge}
                line={s.connected ? rowLine(view, { old: m.old.symbol, fresh: m.fresh?.symbol ?? null }) : null}
                share={pd.share}
                countdown={countdown(pd, i)}
                closed={pd.closed}
                button={rowButton(pd.stage)}
              />
            )}
          </StartView>
        </Shell>
      </div>
    );
  }

  const burn = burnView(m, i.session);
  const stepLine = busy === "approve" && view.figure ? STEP_LINE.approve(signedFigure(view.figure.raw, m.old.decimals), m.old.symbol) : null;
  const onBurn = () => {
    if (burning) return;
    setBurning(true);
    later(SEND_MS, () => {
      setS((prev) => ({ ...prev, burned: true }));
      setBurning(false);
    });
  };
  return (
    <div data-flow="page" data-flow-stage={s.stage} data-flow-view={view.id}>
      <FlowBar s={s} onStage={toStage} onReset={reset} />
      <Shell wallet={header} year={YEAR}>
        <MigrationPage
          back={{ href: "/", onClick: stop(() => setScreen("start")) }}
          title={{ ticker: m.old.symbol, logo: t.old.logo }}
          titleFallback={shortAddress(MIGRATION)}
          badge={pd.badge ?? CANT_VERIFY_BADGE}
          countdown={countdown(pd, i)}
          steps={pd.steps}
          card={{
            view,
            old: t.old,
            fresh: t.fresh,
            tradeHref: t.fresh ? tradeUrl(DEFAULT_ARGUS_SITE, m.newToken) : null,
            txHref: view.show.txLink ? txUrl(DEFAULT_EXPLORER, view.show.txLink) : null,
            busy: busy !== null,
            stepLine,
            error: null,
            onAction,
            // Checking an address reads the chain in the real app. Here there is one sample holder, so the field is left out.
          }}
          progress={showsProgress(pd.stage) ? pd.progress : undefined}
          details={{ data: pd.details, addressHref: (a) => addressUrl(DEFAULT_EXPLORER, a) }}
          questions={pd.questions}
          sections={
            burn && (
              <BurnSection
                view={burn}
                confirmed={burnTick}
                onConfirm={setBurnTick}
                busy={burning}
                error={null}
                onBurn={onBurn}
                connected={s.connected}
                onConnect={connect}
                txHref={burn.id === "F3" && burn.txLink ? txUrl(DEFAULT_EXPLORER, burn.txLink) : null}
              />
            )
          }
        />
      </Shell>
    </div>
  );
}
