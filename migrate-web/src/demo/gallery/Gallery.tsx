/**
 * The state gallery (dev only): every screen of the approved design, drawn from fixtures through the real resolver (lib/view.ts), the
 * real page data (lib/page-data.ts) and the real props-only views. It reads no chain and has no wallet: buttons do nothing.
 *
 *   /gallery          the list of states
 *   /gallery/<id>     one state as the full page, for still pictures (the clock is frozen at the fixture's chain time)
 *
 * Reached only through the demo entry (src/demo/main.tsx, served by `vite --mode demo`). A production build refuses every module under
 * src/demo/, and this one carries the demo marker besides.
 */
import { createRoot } from "react-dom/client";
import "../../styles/app.css";
import "../../styles.css";
import { CANT_VERIFY_BADGE, showsProgress, STEP_LINE } from "../../lib/copy";
import { shortAddress, signedFigure } from "../../lib/format";
import { logoFor } from "../../lib/logo";
import { pageData } from "../../lib/page-data";
import { pinnedToken } from "../../lib/pinned";
import { BURN_WARNING_SECONDS } from "../../lib/stage";
import { burnView, cantVerify, resolveWalletView, rowButton, rowLine, type ViewInput } from "../../lib/view";
import type { CountdownProps } from "../../ui/parts";
import { Shell } from "../../ui/Shell";
import { addressUrl, DEFAULT_ARGUS_SITE, DEFAULT_EXPLORER, tradeUrl, txUrl } from "../../ui/site";
import { WalletButton } from "../../ui/WalletButton";
import { MigrationPage } from "../../views/MigrationPage";
import { BurnSection } from "../../views/Sections";
import { Row, StartView } from "../../views/StartView";
import type { CardToken, NewContract } from "../../views/WalletCard";
import { DESIGN_IDS, FILE, fixtureOf, FIXTURES, GALLERY_IDS, GALLERY_MARKER, MIGRATION, PINNED_TICKER, SNAPSHOT_AT, USDC_MIGRATED, type Fixture, type PageFixture, type StartFixture } from "./fixtures";

const noop = () => undefined;
const stay = { href: "#", onClick: noop };
const YEAR = 2026;

function header(i: ViewInput | null, menu = false) {
  const state = i && i.subject.kind === "connected" ? { kind: "connected" as const, address: i.subject.address, wrongNetwork: i.wrongNetwork } : { kind: "disconnected" as const, connecting: false, wrongNetwork: false };
  return <WalletButton state={state} onConnect={noop} onDisconnect={noop} explorerHref={i && i.subject.kind === "connected" ? addressUrl(DEFAULT_EXPLORER, i.subject.address) : null} initialOpen={menu} />;
}

/** The tokens' own logos: the monogram for each token's own address (the gallery fetches nothing). */
export function tokens(i: ViewInput): { old: CardToken; fresh: NewContract | null } | null {
  const m = i.m;
  if (!m) return null;
  const old = { symbol: m.old.symbol, logo: logoFor(m.oldToken, { symbol: m.old.symbol, onChain: null, gateway: null }) };
  const fresh = m.fresh ? { symbol: m.fresh.symbol, logo: logoFor(m.newToken, { symbol: m.fresh.symbol, onChain: null, gateway: null }), address: m.newToken, explorerHref: addressUrl(DEFAULT_EXPLORER, m.newToken), flagged: null } : null;
  return { old, fresh };
}

export const countdown = (pd: ReturnType<typeof pageData>, i: ViewInput): CountdownProps | null => {
  const m = i.m;
  if (!pd.countdown || !m) return null;
  return { anchor: { chainNow: m.now, at: 0 }, target: pd.countdown.target, label: pd.countdown.label, redFrom: pd.stage === "claims" ? m.burnAt - BURN_WARNING_SECONDS : null, frozen: m.now };
};

/** What views/Holder.tsx and views/Start.tsx name a migration they have not verified by: the build's pinned ticker, or nothing. */
const pinned = (f: Fixture) => pinnedToken({ ticker: f.ticker === undefined ? PINNED_TICKER : f.ticker });

/** One migration page, composed as views/Holder.tsx composes it, from the fixture instead of the engine. */
function PageState({ f }: { f: PageFixture }) {
  const i = f.input;
  const o = f.overlay ?? {};
  const view = resolveWalletView(i);
  const m = i.m;
  const hard = view.id === "B13";
  const file = f.file === undefined ? FILE : f.file;
  const pd = m && !hard ? pageData({ m, migration: MIGRATION, file, snapshotAt: SNAPSHOT_AT, cancelledAt: f.cancelledAt ?? null, usdcMigrated: m.fresh ? (f.usdcMigrated === undefined ? USDC_MIGRATED : f.usdcMigrated) : null }) : null;
  const t = m && !hard ? tokens(i) : null;
  const badge = hard || (view.id === "STOP" && cantVerify(i)) ? CANT_VERIFY_BADGE : (pd?.badge ?? null);
  const burn = m && !hard ? burnView(m, i.session) : null;
  const stepLine = o.step === "approve" && view.figure && m ? STEP_LINE.approve(signedFigure(view.figure.raw, m.old.decimals), m.old.symbol) : null;
  return (
    <Shell wallet={header(i, o.menu)} year={YEAR}>
      <MigrationPage
        back={stay}
        title={m && t ? { ticker: m.old.symbol, logo: t.old.logo } : pinned(f)}
        titleFallback={shortAddress(MIGRATION)}
        badge={badge}
        countdown={pd ? countdown(pd, i) : null}
        steps={pd?.steps ?? null}
        card={{
          view,
          old: t?.old ?? null,
          fresh: t?.fresh ?? null,
          tradeHref: m && t?.fresh ? tradeUrl(DEFAULT_ARGUS_SITE, m.newToken) : null,
          txHref: view.show.txLink ? txUrl(DEFAULT_EXPLORER, view.show.txLink) : null,
          busy: o.busy,
          stepLine,
          error: o.error ?? null,
          check: { value: i.subject.kind === "checked" ? i.subject.address : "", error: null, onCheck: noop },
          tipOpen: o.tip,
        }}
        progress={pd && showsProgress(pd.stage) ? pd.progress : undefined}
        details={pd ? { data: pd.details, addressHref: (a) => addressUrl(DEFAULT_EXPLORER, a), initialOpen: o.details } : null}
        questions={pd?.questions ?? []}
        openQuestion={o.question ?? null}
        sections={
          m &&
          !hard && (
            <>
              {burn && <BurnSection view={burn} confirmed={false} onConfirm={noop} busy={false} error={null} onBurn={noop} connected={i.subject.kind === "connected"} onConnect={noop} txHref={burn.id === "F3" && burn.txLink ? txUrl(DEFAULT_EXPLORER, burn.txLink) : null} initialOpen={o.burn} />}
            </>
          )
        }
      />
    </Shell>
  );
}

/** The start screen, composed as views/Start.tsx composes it. */
function StartState({ f }: { f: StartFixture }) {
  const i = f.row;
  const m = i?.m ?? null;
  const pd = m ? pageData({ m, migration: MIGRATION, file: FILE, snapshotAt: SNAPSHOT_AT, cancelledAt: null, usdcMigrated: m.fresh ? USDC_MIGRATED : null }) : null;
  const t = i ? tokens(i) : null;
  const view = i ? resolveWalletView(i) : null;
  const hard = view?.id === "B13";
  return (
    <Shell wallet={header(i ?? FIXTURES.A1.row)} year={YEAR}>
      <StartView active={f.tab} counts={f.counts} onTab={noop} empty={i === null}>
        {hard && <Row link={null} token={pinned(f)} address={MIGRATION} badge={CANT_VERIFY_BADGE} line={null} share={null} countdown={null} closed={null} button={null} />}
        {!hard && i && m && pd && t && view && (
          <Row
            link={stay}
            token={{ ticker: m.old.symbol, logo: t.old.logo }}
            address={null}
            badge={pd.badge}
            line={i.subject.kind === "connected" ? rowLine(view, { old: m.old.symbol, fresh: m.fresh?.symbol ?? null }) : null}
            share={pd.share}
            countdown={countdown(pd, i)}
            closed={pd.closed}
            button={rowButton(pd.stage)}
          />
        )}
      </StartView>
    </Shell>
  );
}

function Index() {
  const rest = GALLERY_IDS.filter((id) => !DESIGN_IDS.includes(id));
  const list = (ids: readonly string[]) => (
    <ul className="gallery-list">
      {ids.map((id) => {
        const f = fixtureOf(id) as Fixture;
        return (
          <li key={id}>
            <a href={`/gallery/${id}`} data-testid="gallery-link" data-id={id} data-phone={f.phonePage !== undefined ? "true" : "false"} data-page={f.page ?? ""}>
              <strong>{id}</strong> {f.title}
              {f.page !== null && <span> · page {f.page}</span>}
            </a>
          </li>
        );
      })}
    </ul>
  );
  return (
    <Shell year={YEAR}>
      <main className="page column" data-testid="gallery-index">
        <h1 className="start-title">State gallery</h1>
        <p className="start-subtitle">Fixtures only. Nothing here reads a chain or reaches a wallet.</p>
        {list(DESIGN_IDS)}
        <h2 className="questions-title">Not drawn in the design</h2>
        {list(rest)}
      </main>
    </Shell>
  );
}

export function Gallery({ path }: { path: string }) {
  const id = path.replace(/^\/gallery\/?/, "").replace(/\/+$/, "");
  const f = fixtureOf(id);
  return (
    <div data-gallery={GALLERY_MARKER} data-gallery-state={f ? id : "index"} data-expect={!f ? "" : f.kind === "page" ? f.expect : "start"}>
      {!f ? <Index /> : f.kind === "start" ? <StartState f={f} /> : <PageState f={f} />}
    </div>
  );
}

export function mountGallery(root: HTMLElement, path: string) {
  document.title = "GALLERY · Argus Migrate";
  createRoot(root).render(<Gallery path={path} />);
}
