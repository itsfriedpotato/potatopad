/**
 * One migration's page, props only: one centred column in the design's order. Back link, the old token's title with the phase badge and
 * the countdown (under the title on a phone), the three steps, the wallet card, the deposit progress card, Details, the closed sections
 * (Burn what's left, and cancelling a migration that never migrated), then Questions. A page that can't be verified is given no steps, progress, details or questions at
 * all, so it draws none: nothing read from the contract is shown.
 */
import type { MouseEvent, ReactNode } from "react";
import { BACK, NAMES, type BadgeDot, type DetailsData, type Question, type Step } from "../lib/copy";
import type { TokenLogo as Logo } from "../lib/logo";
import type { Progress } from "../lib/page-data";
import { ArrowLeftIcon } from "../ui/icons";
import { Badge, CopyButton, Countdown, Steps, TokenLogo, useArrivalFocus, type CountdownProps } from "../ui/parts";
import { Details, ProgressCard, Questions } from "./Sections";
import { WalletCard, type WalletCardProps } from "./WalletCard";

export interface MigrationPageProps {
  back: { href: string; onClick: (e: MouseEvent<HTMLAnchorElement>) => void };
  /**
   * The old token's ticker and logo in every phase. Before the contract has been read, and when it can't be verified, they are the
   * build's own pinned ticker (lib/pinned.ts), never anything the contract returned; null when the build pins none.
   */
  title: { ticker: string; logo: Logo } | null;
  /** Shown in the title's place when there is no ticker to show (none pinned): the migration's own address, in full, with a copy button. */
  titleFallback: string;
  badge: { text: string; dot: BadgeDot } | null;
  countdown: CountdownProps | null;
  steps: readonly Step[] | null;
  card: WalletCardProps;
  /** The card already rendered by the container (the one that can send). Given, it is drawn in the card's place. */
  cardSlot?: ReactNode;
  /** undefined: no progress card in this stage. null: its skeleton. */
  progress?: Progress | null;
  details: { data: DetailsData; addressHref: (address: string) => string | null; initialOpen?: boolean } | null;
  /** Burn what's left, and the section that cancels a migration that never migrated, already rendered by the container. */
  sections?: ReactNode;
  questions: readonly Question[];
  openQuestion?: number | null;
}

export function MigrationPage(p: MigrationPageProps) {
  const heading = useArrivalFocus<HTMLHeadingElement>();
  return (
    <main className="page column" data-testid="migration-page">
      <a className="back" href={p.back.href} onClick={p.back.onClick} data-testid="back">
        <ArrowLeftIcon size={14} />
        {BACK}
      </a>
      <div className="title-row">
        <div className={p.title ? "title" : "title title-address"}>
          {p.title && <TokenLogo logo={p.title.logo} size={40} />}
          <h1 className={p.title ? undefined : "mono"} data-testid="title" ref={heading} tabIndex={-1}>
            {p.title ? `$${p.title.ticker}` : p.titleFallback}
          </h1>
          {/* With no ticker to show, the title is the migration's own address in full, and it can be copied: it is the only thing on
              the page that says which contract this is. */}
          {!p.title && <CopyButton value={p.titleFallback} what={NAMES.migrationAddress} />}
          {p.badge && <Badge {...p.badge} />}
        </div>
        {p.countdown && <Countdown {...p.countdown} />}
      </div>
      {p.steps && <Steps steps={p.steps} />}
      {p.cardSlot ?? <WalletCard {...p.card} />}
      {p.progress !== undefined && <ProgressCard progress={p.progress} />}
      {p.details && <Details details={p.details.data} addressHref={p.details.addressHref} initialOpen={p.details.initialOpen} />}
      {p.sections}
      <Questions questions={p.questions} initialOpen={p.openQuestion} />
    </main>
  );
}
