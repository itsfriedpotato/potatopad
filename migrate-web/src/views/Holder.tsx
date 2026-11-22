/**
 * One migration's page: the container. It owns no rule of its own. The engine (hooks/useMigration.ts) is v1's contract check, reads and
 * file checks; the resolver (lib/view.ts) says what this wallet sees; every send is one of v1's handlers in hooks/useActions.ts, with the
 * amount the resolver fixed. This file wires them to the props-only screens and keeps what a session knows: the address typed into the
 * check field, and the hashes of the transactions this page sent (for "View transaction").
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { zeroAddress, type Address, type Chain, type Hex, type PublicClient } from "viem";
import { buildEnv, type PageConfig } from "../config";
import { runBurn, runDeposit, runLateClaim, runSimple, useSend, type SendContext } from "../hooks/useActions";
import { useMigration, useMigrationExtras, type Engine, type Extras } from "../hooks/useMigration";
import { useTicker } from "../hooks/useTicker";
import { useWallet, type WalletApi } from "../hooks/useWallet";
import { PHASE } from "../lib/abi";
import { parseHolderAddress } from "../lib/address";
import { ARC_CHAIN_ID } from "../lib/arc";
import { CANT_VERIFY_BADGE, CONTRACT_HOLDER, newTokenFlagged, showsProgress, STEP_LINE } from "../lib/copy";
import { isContractHolder } from "../lib/contract-holder";
import { figure, shortAddress } from "../lib/format";
import { proofFreeAction } from "../lib/gating";
import { verdictKind } from "../lib/late-state";
import { imageGateway, logoFor } from "../lib/logo";
import type { MigrationEntry } from "../lib/migrations";
import { pageData, type PageData } from "../lib/page-data";
import type { MigrationState } from "../lib/reads";
import { migrationPath, navigate, START_PATH } from "../lib/route";
import { chainProblem } from "../lib/safety";
import { browserStore, loadSent, saveSent } from "../lib/sent";
import { BURN_WARNING_SECONDS } from "../lib/stage";
import { newSymbolCheck, newTokenLabel, revealSymbol } from "../lib/token-label";
import { burnView, cantVerify, isFresh, resolveWalletView, staleAfterMs, type SendAction, type Session, type Subject, type ViewInput, type WalletView } from "../lib/view";
import { Fold, type CountdownProps } from "../ui/parts";
import { addressUrl, argusSiteUrl, explorerUrl, tradeUrl, txUrl } from "../ui/site";
import { ContractHolder } from "./ContractHolder";
import { MigrationPage } from "./MigrationPage";
import { BurnSection, CancelSection } from "./Sections";
import { WalletCard, type CardToken, type NewContract, type WalletCardProps } from "./WalletCard";

/** The day-90 warning starts this long before the burn. Defined in lib/stage.ts; re-exported for callers of this module. */
export { BURN_WARNING_SECONDS };

interface Props {
  config: PageConfig;
  read: PublicClient;
  chain: Chain;
  entry: MigrationEntry;
}

/** R9-14: the new token's name in a refusal: the symbol (invisible characters shown, never stripped), its full address, any flag. */
export function freshLabel(m: MigrationState): string {
  if (!m.fresh) return "new token";
  const raw = m.fresh.rawSymbol ?? m.fresh.symbol;
  return newTokenLabel(raw, m.newToken, newSymbolCheck(raw, m.old.rawSymbol ?? m.old.symbol));
}

/** The links this build was configured with. Read once: they are build-time values. */
export function useLinks() {
  return useMemo(() => {
    const env = buildEnv();
    const explorer = explorerUrl(env);
    return { site: argusSiteUrl(env), explorer, gateway: imageGateway(env), addressHref: (a: string) => addressUrl(explorer, a), txHref: (h: Hex | null | undefined) => (h ? txUrl(explorer, h) : null) };
  }, []);
}

/** The old token's logo and ticker, and the new token's own: each looked up by that token's own address and its own logo(). */
export function tokensOf(m: MigrationState, extras: Extras, links: ReturnType<typeof useLinks>): { old: CardToken; fresh: NewContract | null } {
  const old: CardToken = { symbol: m.old.symbol, logo: logoFor(m.oldToken, { symbol: m.old.symbol, onChain: extras.oldLogo, gateway: links.gateway }) };
  if (!m.fresh) return { old, fresh: null };
  const raw = m.fresh.rawSymbol ?? m.fresh.symbol;
  const check = newSymbolCheck(raw, m.old.rawSymbol ?? m.old.symbol);
  const fresh: NewContract = {
    symbol: m.fresh.symbol,
    logo: logoFor(m.newToken, { symbol: m.fresh.symbol, onChain: extras.newLogo, gateway: links.gateway }),
    address: m.newToken,
    explorerHref: links.addressHref(m.newToken),
    flagged: check.flags.length > 0 ? newTokenFlagged(check.reasons.join("; "), revealSymbol(raw), m.newToken) : null,
  };
  return { old, fresh };
}

/**
 * What the resolver is given, from the engine and the wallet. One rule is added on top of v1's, and it only refuses more: an RPC that
 * does not answer as Arc is treated as a contract that can't be verified (v1 said "nothing is offered" there).
 */
export function viewInputOf(engine: Engine, wallet: WalletApi, checked: Address | null, session: Session): { input: ViewInput; wrongChain: boolean } {
  const m = engine.m;
  const wrongChain = m ? chainProblem(wallet.isConnected ? wallet.walletChainId : (wallet.refusedChain ?? undefined), m.chainId) !== null : false;
  const rpcNotArc = m !== null && m.chainId !== ARC_CHAIN_ID;
  const subject: Subject = wallet.address
    ? { kind: "connected", address: wallet.address }
    : // A wallet that could not connect because it is on another chain is still told so, as in v1.
      wrongChain
      ? { kind: "connected", address: zeroAddress }
      : checked
        ? { kind: "checked", address: checked }
        : { kind: "none" };
  const input: ViewInput = {
    verdict: rpcNotArc ? "hard" : verdictKind(engine.verdict),
    m,
    subject,
    wrongNetwork: wrongChain,
    w: engine.w,
    snapshot: engine.snapshot,
    eligibility: engine.eligibility,
    late: engine.late,
    fresh: m ? isFresh(m) : false,
    session,
  };
  return { input, wrongChain };
}

/**
 * The 60 second rule on screen: one timer for the moment the last read stops being fresh, so the page draws again then (and the
 * resolver answers D15) instead of at the next tick, which after a 429 can be two minutes away. It reads nothing and decides nothing.
 */
export function useStaleRedraw(now: bigint | null): void {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (now === null) return;
    const ms = staleAfterMs(now);
    if (ms <= 0) return;
    const id = setTimeout(() => redraw((n) => n + 1), ms + 20);
    return () => clearTimeout(id);
  }, [now]);
}

export function countdownOf(pd: PageData, engine: Engine, m: MigrationState, onZero: () => void): CountdownProps | null {
  if (!pd.countdown || !engine.anchor) return null;
  return { anchor: engine.anchor, target: pd.countdown.target, label: pd.countdown.label, redFrom: pd.stage === "claims" ? m.burnAt - BURN_WARNING_SECONDS : null, onZero };
}

export function Holder({ config, read, chain, entry }: Props) {
  const wallet = useWallet();
  const { address } = wallet;
  const links = useLinks();
  const ticker = useTicker(read);
  const { refresh, mcProblem } = ticker;

  // The address typed into "Or check any address": page state, kept only while no wallet is connected. Reads only.
  const [checked, setChecked] = useState<Address | null>(null);
  const [checkText, setCheckText] = useState("");
  const [checkError, setCheckError] = useState<string | null>(null);
  useEffect(() => {
    if (!address) return;
    setChecked(null);
    setCheckText("");
    setCheckError(null);
  }, [address]);
  const onCheck = useCallback((text: string) => {
    setCheckText(text);
    const parsed = parseHolderAddress(text);
    if (!parsed.ok) {
      setChecked(null);
      setCheckError(parsed.problem);
      return;
    }
    setCheckError(null);
    setCheckText(parsed.holder);
    setChecked(parsed.holder);
  }, []);

  const engine = useMigration({ read, entry, subject: address ?? checked, ticker });
  const { m } = engine;
  const extras = useMigrationExtras(read, entry, m);
  useStaleRedraw(m?.now ?? null);

  // The hashes this page sent, per account: nothing one account did is shown to another. They are also kept in this browser
  // (lib/sent.ts), so the link is still there after a reload; a kept hash is a link only, the finished state itself is the chain's.
  const [sent, setSent] = useState<{ account: Address; session: Session } | null>(null);
  const kept = useMemo(() => (address ? loadSent(browserStore(), entry.address, address) : {}), [address, entry.address]);
  const session: Session = useMemo(() => (address ? { ...kept, ...(sent?.account === address ? sent.session : {}) } : {}), [address, kept, sent]);
  const onSent = useCallback(
    (account: Address, key: keyof Session, hash: Hex) => {
      setSent((prev) => ({ account, session: { ...(prev?.account === account ? prev.session : {}), [key]: hash } }));
      saveSent(browserStore(), entry.address, account, { ...loadSent(browserStore(), entry.address, account), [key]: hash });
      refresh();
    },
    [refresh, entry.address],
  );

  // A claim stopped at the click by the 60 second rule: the read it was stopped on counts as old, so the card is D15 until a newer one.
  const [staleRead, setStaleRead] = useState<bigint | null>(null);
  const readNow = useRef<bigint | null>(null);
  readNow.current = m?.now ?? null;
  const onStale = useCallback(() => {
    setStaleRead(readNow.current);
    refresh();
  }, [refresh]);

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

  const [switchError, setSwitchError] = useState<string | null>(null);
  useEffect(() => setSwitchError(null), [address, wallet.walletChainId]);

  const { input } = viewInputOf(engine, wallet, checked, session);
  if (m && staleRead === m.now) input.fresh = false;
  const view = resolveWalletView(input);
  const hard = view.id === "B13";
  const pd = m && !hard ? pageData({ m, migration: entry.address, file: engine.file, snapshotAt: extras.snapshotAt, cancelledAt: extras.cancelledAt, usdcMigrated: entry.usdcMigrated }) : null;
  const tokens = m && !hard ? tokensOf(m, extras, links) : null;
  // "Can't verify": the contract is refused, or the snapshot file is and this wallet's card is the Stop card. A wallet that still has
  // a claim or a refund, or whose answer is the chain's alone, keeps the stage's own badge.
  const badge = hard || (view.id === "STOP" && cantVerify(input)) ? CANT_VERIFY_BADGE : (pd?.badge ?? null);

  const back = { href: START_PATH, onClick: (e: MouseEvent<HTMLAnchorElement>) => plainClick(e, START_PATH) };
  const ownerProblem = engine.verdict && !engine.verdict.ok ? engine.verdict.reason : null;
  const ctx: SendContext | null = address ? { read, chain, wallet: wallet.wallet, account: address, migration: entry.address, deployTx: entry.deployTx } : null;

  const card: WalletCardProps = {
    view,
    old: tokens?.old ?? null,
    fresh: tokens?.fresh ?? null,
    tradeHref: m && tokens?.fresh ? tradeUrl(links.site, m.newToken) : null,
    txHref: links.txHref(view.show.txLink),
    problem: mcProblem ?? (m ? null : engine.loadError),
    error: view.button?.kind === "switch" ? switchError : view.button?.kind === "connect" ? wallet.connectError : null,
    onAction: view.button?.kind === "switch" ? () => void wallet.switchToArc().then(setSwitchError) : view.button?.kind === "connect" ? wallet.connect : undefined,
    check: { value: checkText, error: checkError, onCheck },
  };

  const burn = m && !hard ? burnView(m, session) : null;
  const canCancel = m && !hard && proofFreeAction(m, engine.w) === "cancelStale";
  const panelConfig = useMemo(() => ({ ...config, migration: entry.address, deployTx: entry.deployTx, snapshotUrl: entry.snapshotUrl }), [config, entry]);

  return (
    <MigrationPage
      back={back}
      title={m && tokens ? { ticker: m.old.symbol, logo: tokens.old.logo } : null}
      titleFallback={shortAddress(entry.address)}
      badge={badge}
      countdown={pd && m ? countdownOf(pd, engine, m, refresh) : null}
      steps={pd?.steps ?? null}
      card={card}
      cardSlot={ctx ? <SendingCard key={address} card={card} view={view} m={m} engine={engine} ctx={ctx} onSent={onSent} onStale={onStale} /> : undefined}
      progress={pd && showsProgress(pd.stage) ? pd.progress : undefined}
      details={pd ? { data: pd.details, addressHref: links.addressHref } : null}
      questions={pd?.questions ?? []}
      sections={
        m &&
        !hard && (
          <>
            {burn && <BurnContainer key={`b-${address ?? "none"}`} view={burn} m={m} ctx={ctx} onConnect={wallet.connect} txHref={links.txHref(session.burnTx)} onSent={onSent} />}
            {canCancel && ctx && <CancelContainer key={`c-${address}`} ctx={ctx} onDone={refresh} />}
          </>
        )
      }
      after={
        m &&
        !hard && (
          <>
            {m.phase !== PHASE.Created && (
              <Fold title={CONTRACT_HOLDER.title} testid="contract-holder-section" key={`h-${connectedContract ?? "none"}`} initialOpen={connectedContract !== null}>
                <div className="v1 flat">
                  {connectedContract && connectedContract === address && (
                    <p className="warn" data-testid="connected-is-contract">
                      This wallet ({address}) is a contract, such as a Safe or a smart account. The buttons on this page send through your wallet's provider, which may not work for a contract; the read-only panel below shows the exact calls to submit through the contract's own wallet instead.
                    </p>
                  )}
                  <ContractHolder m={m} config={panelConfig} read={read} snapshotText={engine.snapshotText} snapshotError={engine.snapshotError} connected={connectedContract} ownerProblem={ownerProblem} />
                </div>
              </Fold>
            )}
          </>
        )
      }
    />
  );
}

/** A plain left click goes to a path of this page without a reload; anything else (a new tab, a modified click) is the browser's. */
export function plainClick(e: MouseEvent<HTMLAnchorElement>, path: string): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigate(path);
}

export const pathOf = migrationPath;

/** How long a sent action's button keeps waiting for the read that shows its result, at most. */
const SETTLE_MS = 30_000;

const SESSION_KEY: Record<SendAction, keyof Session> = { deposit: "depositTx", claim: "claimTx", lateClaim: "lateTx", refund: "refundTx" };

/**
 * The card for a connected account, whatever it shows. Keyed by account (R9-18), so nothing one account was told, such as an approval
 * that "still stands", survives a wallet switch. The handlers are v1's (hooks/useActions.ts): this only picks one by the view's action
 * and passes the view's fixed amount.
 *
 * It stays mounted when the view stops being one that sends, because a send can be in the wallet at that moment (the countdown reaches
 * the end of deposits, or the data turns 60 seconds old). Until that send returns, the card it was started from stays up, waiting; the
 * button can't come back live under it, and what the send says at its end (an approval that still stands) is not lost.
 */
function SendingCard({ card, view, m, engine, ctx, onSent, onStale }: { card: WalletCardProps; view: WalletView; m: MigrationState | null; engine: Engine; ctx: SendContext; onSent: (account: Address, key: keyof Session, hash: Hex) => void; onStale: () => void }) {
  const s = useSend(ctx);
  // A refusal that stopped a claim before anything was sent (v1's `problem`).
  const [problem, setProblem] = useState<string | null>(null);
  // The view and the read a send was started from, while it is in flight.
  const [flight, setFlight] = useState<{ view: WalletView; m: MigrationState } | null>(null);
  const inFlight = useRef(false);
  const b = view.button;
  const noop = () => undefined;
  const stateKey = `${view.id}:${view.figure?.raw ?? ""}`;
  const [settling, setSettling] = useState<string | null>(null);
  useEffect(() => {
    if (settling === null) return;
    const id = setTimeout(() => setSettling(null), SETTLE_MS);
    return () => clearTimeout(id);
  }, [settling]);
  // What a send said is about the card it was sent from: it goes when the card becomes another one, unless that happened under a send.
  const { setMessage } = s;
  useEffect(() => {
    if (inFlight.current) return;
    setProblem(null);
    setMessage(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.id]);
  const onAction = s.guarded(async () => {
    setProblem(null);
    if (b?.kind !== "send" || !m) return;
    inFlight.current = true;
    setFlight({ view, m });
    try {
      let hash: Hex | false = false;
      if (b.action === "claim" || b.action === "refund") hash = await runSimple(s, ctx, b.action, noop);
      else {
        const e = engine.eligibility;
        if (e?.kind !== "eligible") return;
        if (b.action === "deposit") hash = await runDeposit(s, ctx, m, { amount: b.amount, snapshotBalance: e.snapshotBalance, proof: e.proof }, noop);
        else {
          const late = engine.late;
          if (late.kind !== "ok" || !view.figure) return;
          // The payout on screen is the view's figure; v1 refuses to send unless the tools' quote at the head is exactly it. A claim
          // the 60 second rule stops shows D15 (onStale), not a sentence.
          hash = await runLateClaim(s, ctx, m, { amount: b.amount, snapshotBalance: e.snapshotBalance, proof: e.proof, eligibility: late.eligibility, shownPayout: view.figure.raw, fresh: { decimals: m.fresh?.decimals ?? 18, symbol: freshLabel(m) } }, setProblem, noop, onStale);
        }
      }
      if (hash) {
        // The card's next state says it went through; v1's "Deposited." line is not shown. Until the next read shows that state the
        // button keeps waiting, so the same amount can't be asked for twice.
        s.setMessage(null);
        setSettling(stateKey);
        onSent(ctx.account, SESSION_KEY[b.action], hash);
      }
    } finally {
      inFlight.current = false;
      setFlight(null);
    }
  });
  const shown = flight?.view ?? view;
  const error = [problem, s.message].filter(Boolean).join(" ") || null;
  // Nothing to send and nothing in flight: the plain card, with what the last send said (if anything) until the card changes.
  if (shown.button?.kind !== "send") return <WalletCard {...card} error={card.error ?? (shown.label?.tone === "done" ? null : error)} />;
  const at = flight?.m ?? m;
  const stepLine = s.step && at ? (s.step.kind === "approve" ? STEP_LINE.approve(figure(s.step.amount, at.old.decimals), at.old.symbol) : s.step.kind === "deposit" ? STEP_LINE.deposit(figure(s.step.amount, at.old.decimals), at.old.symbol) : STEP_LINE.claim) : null;
  return <WalletCard {...card} view={shown} busy={s.busy || flight !== null || settling === stateKey} stepLine={stepLine} error={error} onAction={() => void onAction()} />;
}

/** "Burn what's left": v1's burn, its tick box (one wallet, one attempt) and its click-time check on a fresh head (runBurn). */
function BurnContainer({ view, m, ctx, onConnect, txHref, onSent }: { view: NonNullable<ReturnType<typeof burnView>>; m: MigrationState; ctx: SendContext | null; onConnect: () => void; txHref: string | null; onSent: (account: Address, key: keyof Session, hash: Hex) => void }) {
  if (!ctx) return <BurnSection view={view} confirmed={false} onConfirm={() => undefined} busy={false} error={null} onBurn={() => undefined} connected={false} onConnect={onConnect} txHref={txHref} />;
  return <BurnWithWallet view={view} m={m} ctx={ctx} txHref={txHref} onSent={onSent} />;
}

function BurnWithWallet({ view, m, ctx, txHref, onSent }: { view: NonNullable<ReturnType<typeof burnView>>; m: MigrationState; ctx: SendContext; txHref: string | null; onSent: (account: Address, key: keyof Session, hash: Hex) => void }) {
  const s = useSend(ctx);
  const [confirmed, setConfirmed] = useState(false);
  // Page audit M1.9 round 2, L-4: a tick is for one wallet and one attempt.
  useEffect(() => setConfirmed(false), [ctx.account]);
  const onBurn = s.guarded(async () => {
    const hash = await runBurn(s, ctx, m, () => setConfirmed(false), () => undefined);
    if (hash) {
      s.setMessage(null);
      onSent(ctx.account, "burnTx", hash);
    }
  });
  return <BurnSection view={view} confirmed={confirmed} onConfirm={setConfirmed} busy={s.busy} error={s.message} onBurn={() => void onBurn()} connected onConnect={() => undefined} txHref={txHref} />;
}

function CancelContainer({ ctx, onDone }: { ctx: SendContext; onDone: () => void }) {
  const s = useSend(ctx);
  const onCancel = s.guarded(async () => {
    const hash = await runSimple(s, ctx, "cancelStale", onDone);
    if (hash) s.setMessage(null);
  });
  return <CancelSection busy={s.busy} error={s.message} onCancel={() => void onCancel()} />;
}
