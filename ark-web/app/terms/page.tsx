import type {Metadata} from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms | The Ark",
  description:
    "The terms you accept by using The Ark: permissionless software, no vetting, no warranty, and what the numbers on this site actually are.",
};

/// Static prose, so this stays a server component and `metadata` above is a
/// plain export rather than something the gate has to work around. This page is
/// one of the two the risk gate never covers (see components/RiskGate.tsx):
/// a notice that hides its own terms behind acceptance is worth nothing.

/// Deliberately a local copy of the Docs page section head rather than a shared
/// import. The two pages are owned separately and neither should be able to
/// restyle the other by accident.
function Section({id, kicker, title, children}: {
  id: string;
  kicker: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-8 mt-14 first:mt-0">
      <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
        {kicker}
      </p>
      <div className="mt-2 flex items-center gap-4">
        <h2 className="font-display text-[27px] font-medium leading-[1.15] text-bone">{title}</h2>
        <span aria-hidden className="h-px flex-1 bg-gold-lo/30" />
      </div>
      <div className="mt-4 space-y-4 text-[16px] leading-[1.7]">{children}</div>
    </section>
  );
}

const LINK =
  "text-gold hover:text-gold-hi hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

export default function TermsPage() {
  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 pt-12">
      <div className="max-w-[760px]">
        <header>
          <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
            Terms
          </p>
          <h1 className="mt-3 font-display text-[44px] font-medium leading-[1.08] text-bone">
            What you accept by using this
          </h1>
          <p className="mt-4 font-display text-[20px] leading-[1.45] text-muted">
            The Ark is software, not a broker, a bank, or an adviser. If you do not agree with what
            follows, close the tab and nothing has happened.
          </p>
        </header>

        <div className="mt-14 pb-4">
          <Section id="what" kicker="One" title="What The Ark is">
            <p>
              The Ark is a set of contracts on Arc and a website that talks to them. You launch and
              trade from your own wallet, straight to those contracts. We never take custody of your
              tokens or your USDC, we hold no keys over a token once it is launched, and there is no
              account to open and nothing for us to freeze, reverse, or refund. If a transaction
              settles the wrong way, it has settled.
            </p>
            <p>
              Anyone can launch here. There is no listing to apply for, no approval step, and no
              review. That is the point of the product and it is also the largest risk in it.
            </p>
          </Section>

          <Section id="novetting" kicker="Two" title="Nothing here is vetted or endorsed">
            <p>
              Tokens on this site are created and promoted by third parties. The name, symbol,
              image, and links attached to a token were typed by whoever deployed it, and none of it
              is checked by us. Appearing on The Ark means somebody paid gas. It means nothing else.
            </p>
            <p>
              The Arc tokens index goes further still. It is a scan of the chain for tokens with a
              Uniswap v3 pool, so most of what it lists was neither launched by The Ark nor has any
              relationship with it. It is a directory of what exists, not a shelf of what we
              recommend. Verify the contract address yourself before you trade, from a source that
              is not this site.
            </p>
          </Section>

          <Section id="advice" kicker="Three" title="Not financial advice">
            <p>
              Nothing on this site is investment, legal, or tax advice. These tokens are extremely
              volatile and most of them go to zero. Trade only what you are willing to lose in full,
              and do your own research before you do.
            </p>
          </Section>

          <Section id="warranty" kicker="Four" title="Unaudited, and no warranty">
            <p>
              The Ark has not had a professional security audit. The contracts and this interface are
              provided as is, with no warranty of any kind, express or implied. Bugs may exist that
              cause partial or total loss of funds. To the fullest extent the law allows, we are not
              liable for any loss arising from your use of this software.
            </p>
            <p className="text-muted">
              Immutability is a promise about what cannot change, not a promise that any given token
              is a good idea. There is no mint function, no pause switch, no blacklist, and no
              upgrade proxy. That constrains us as much as it protects you: we could not rescue a
              token from its own creator if we wanted to.
            </p>
          </Section>

          <Section id="fees" kicker="Five" title="Fees, taxes, and the honest part">
            <p>
              Every launch, plain or tax, opens a Uniswap v3 pool at the 1 percent fee tier, and the
              entire launch position is held by a contract with no owner and no withdrawal path. The
              principal can never leave it. The swap fees it earns can: collecting them is
              permissionless, and when anyone does, the token side is burned and the USDC side is
              divided between the creator and the protocol treasury in a ratio fixed at deployment
              and readable on-chain. So The Ark can earn from trading against a launch, including
              while it is still on the curve. Read that ratio rather than assuming which way it
              falls.
            </p>
            <p>
              A creator can launch a plain token or a tax token. On a tax token the creator also sets
              a buy tax and a sell tax at launch, 0 to 10 percent each with at least one above zero,
              and fixes how the collected tax is divided between the creator wallet, buybacks, and
              holder dividends. The rates can only ever be lowered afterwards, never raised. The
              division between the three is fixed outright and cannot be changed at all. The Ark
              takes a protocol fee out of the collected tax before that division. All of it is
              visible on-chain.
            </p>
            <p>
              The sell tax is best effort, and we would rather say so here than let you find out.
              Uniswap v3 requires a pool to receive exactly what it was sent, so the sell tax is
              charged against what the seller still holds afterwards. A wallet selling its entire
              balance has nothing left to charge, and neither do routes that forward exactly what
              they take, which includes multi-hop paths and most aggregators. Those sells pay
              nothing. The alternative was making whole-bag sells revert, which is the signature of
              a honeypot, so we chose this. The full mechanism is in the{" "}
              <Link href="/docs" className={LINK}>
                docs
              </Link>
              .
            </p>
          </Section>

          <Section id="numbers" kicker="Six" title="What the numbers on this site are">
            <p>
              Prices, market caps, and progress bars are derived from on-chain state at the time the
              page was built or last revalidated, which means some of them are minutes old. The Arc
              tokens index is a periodic scan with a liquidity floor applied, so it is neither
              complete nor current, and a market cap computed from a nearly empty pool is arithmetic
              rather than a valuation.
            </p>
            <p>
              Arc has no Quoter contract deployed, so any trade estimate shown here is computed
              locally against the pool as it stands. It assumes liquidity does not change and that
              your trade does not cross a tick, which makes every estimate an optimistic upper
              bound. What you actually receive can be less. Nothing displayed is a quote, an offer,
              or a promise of execution.
            </p>
          </Section>

          <Section id="besteffort" kicker="Seven" title="Best effort, not an obligation">
            <p>
              The Ark runs bots that convert collected tax to USDC and push dividends out to holders.
              They are a convenience and not a commitment. If they stop, nothing is lost: those
              functions are permissionless, balances keep accruing on-chain, and anyone at all can
              call them and pay the gas.
            </p>
            <p>
              The website itself carries no uptime guarantee either. It can go down, and the
              contracts keep running without it. We may change, restrict, or withdraw any part of
              this interface at any time.
            </p>
          </Section>

          <Section id="you" kicker="Eight" title="Your side of it">
            <p>
              You are responsible for obeying the law where you are, including any restriction on
              trading digital assets and any tax you owe. Do not use this site where doing so would
              be unlawful, and do not use it if you are subject to sanctions. You are responsible for
              the security of your wallet and your keys, and for checking the address you are about
              to trade against.
            </p>
            <p>
              Do not use The Ark to launch a token that infringes someone else, impersonates a
              person or a project, or exists to defraud its buyers.
            </p>
          </Section>

          <Section id="thirdparty" kicker="Nine" title="Third parties">
            <p>
              Using this site involves software we do not control: your wallet, Arc RPC endpoints,
              the Uniswap v3 contracts trades route through, the block explorer behind our links, and
              the image hosts token logos come from. Each is independent of The Ark and carries its
              own terms. What each of them can see is set out in the{" "}
              <Link href="/privacy" className={LINK}>
                privacy notice
              </Link>
              .
            </p>
          </Section>

          <Section id="changes" kicker="Ten" title="Changes">
            <p>
              These terms can change, and continuing to use the site means accepting the version
              published here. The acknowledgment your browser stores is versioned, so a material
              change re-prompts everyone rather than being backdated to a click you made months ago.
            </p>
          </Section>
        </div>
      </div>
    </main>
  );
}
