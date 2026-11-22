/**
 * The start screen: the container. One engine per listed migration (hooks/useMigration.ts), each verifying its own contract before
 * anything of it is read or shown; the tick, the 429 back-off and the Multicall3 check are shared. A migration this page can't verify
 * is a row with the "Can't verify" badge and nothing else: no share, no countdown, no line, no button, not a link.
 *
 * A row never sends anything. With a wallet connected, its personal line is the same resolver's answer as the migration page's card.
 */
import { useCallback, useEffect, useState, type MouseEvent } from "react";
import type { PublicClient } from "viem";
import { useMigration, useMigrationExtras } from "../hooks/useMigration";
import { useTicker, type Ticker } from "../hooks/useTicker";
import { useWallet } from "../hooks/useWallet";
import { CANT_VERIFY_BADGE } from "../lib/copy";
import { shortAddress } from "../lib/format";
import type { MigrationEntry } from "../lib/migrations";
import { pageData } from "../lib/page-data";
import { pinnedToken } from "../lib/pinned";
import { migrationPath } from "../lib/route";
import type { Tab } from "../lib/stage";
import { cantVerify, resolveWalletView, rowButton, rowLine } from "../lib/view";
import { countdownOf, plainClick, tokensOf, useLinks, useStaleRedraw, viewInputOf } from "./Holder";
import { Row, StartView, TABS } from "./StartView";

interface Props {
  read: PublicClient;
  migrations: readonly MigrationEntry[];
}

/** Where a row sits once its migration is known: a tab, or "none" (before deposits open: not listed). */
type Place = Tab | "none";

export function Start({ read, migrations }: Props) {
  const ticker = useTicker(read);
  const [places, setPlaces] = useState<Record<string, Place>>({});
  const onPlace = useCallback((address: string, place: Place) => setPlaces((prev) => (prev[address] === place ? prev : { ...prev, [address]: place })), []);
  const known = migrations.every((e) => places[e.address] !== undefined);
  const count = (tab: Tab) => migrations.filter((e) => places[e.address] === tab).length;
  const counts: Record<Tab, number | null> = { live: known ? count("live") : null, claim: known ? count("claim") : null, ended: known ? count("ended") : null };
  // Until the visitor picks a tab, the first one that holds a migration is shown, so a single migration in Claim is not hidden behind an empty Live.
  const [picked, setPicked] = useState<Tab | null>(null);
  const active: Tab = picked ?? TABS.find((t) => count(t) > 0) ?? "live";
  return (
    <StartView active={active} counts={counts} onTab={setPicked} empty={known && count(active) === 0}>
      {migrations.map((entry) => (
        <RowEngine key={entry.address} read={read} entry={entry} ticker={ticker} active={active} onPlace={onPlace} />
      ))}
    </StartView>
  );
}

function RowEngine({ read, entry, ticker, active, onPlace }: { read: PublicClient; entry: MigrationEntry; ticker: Ticker; active: Tab; onPlace: (address: string, place: Place) => void }) {
  const wallet = useWallet();
  const links = useLinks();
  const engine = useMigration({ read, entry, subject: wallet.address, ticker });
  const { m } = engine;
  const extras = useMigrationExtras(read, entry, m);
  useStaleRedraw(m?.now ?? null);
  const { input } = viewInputOf(engine, wallet, null, {});
  const view = resolveWalletView(input);
  const hard = view.id === "B13";
  const pd = m && !hard ? pageData({ m, migration: entry.address, file: engine.file, snapshotAt: extras.snapshotAt, cancelledAt: extras.cancelledAt, usdcMigrated: entry.usdcMigrated }) : null;
  // A migration that can't be verified is listed under Live, where it is seen.
  const place: Place | null = hard ? "live" : pd ? (pd.tab ?? "none") : null;
  useEffect(() => {
    if (place !== null) onPlace(entry.address, place);
  }, [place, entry.address, onPlace]);
  if (place !== active) return null;
  if (hard || !pd || !m) return <Row link={null} token={pinnedToken(entry)} fallback={shortAddress(entry.address)} badge={CANT_VERIFY_BADGE} line={null} share={null} countdown={null} closed={null} button={null} />;
  const tokens = tokensOf(m, extras, links);
  const path = migrationPath(entry);
  // A snapshot file that fails its check: the row says "Can't verify" and invites nothing, as the migration's page does. A wallet
  // with a claim or a refund, which need no file, keeps the stage's badge and its line.
  const cant = view.id === "STOP" && cantVerify(input);
  return (
    <Row
      link={{ href: path, onClick: (e: MouseEvent<HTMLAnchorElement>) => plainClick(e, path) }}
      token={{ ticker: m.old.symbol, logo: tokens.old.logo }}
      fallback={shortAddress(entry.address)}
      badge={cant ? CANT_VERIFY_BADGE : pd.badge}
      line={wallet.address ? rowLine(view, { old: m.old.symbol, fresh: m.fresh?.symbol ?? null }) : null}
      share={pd.share}
      countdown={countdownOf(pd, engine, m, ticker.refresh)}
      closed={pd.closed}
      button={rowButton(pd.stage, cant)}
    />
  );
}
