import type {Metadata} from "next";

export const metadata: Metadata = {
  title: "Docs",
  description:
    "How Argus works: boarding, graduation, creator-set taxes, and dividends paid in USDC.",
};

/// Static prose, so the whole page stays a server component. The only
/// client-side behaviour here is the browser's own anchor scrolling, which
/// needs no JavaScript from us.

const CONTENTS = [
  {id: "what", label: "What Argus is"},
  {id: "boarding", label: "Boarding, then graduated"},
  {id: "tax", label: "Tax tokens"},
  {id: "split", label: "Where the tax goes"},
  {id: "dividends", label: "Dividends, paid in USDC"},
  {id: "fixed", label: "Fixed at launch"},
] as const;

function Section({
  id,
  kicker,
  title,
  children,
}: {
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
      {/* Section head plus a rule that fills the remaining width, per the house
          style. The rule is warm gold shadow rather than a neutral grey so it
          reads as ruled paper, not as a dashboard divider. */}
      <div className="mt-2 flex items-center gap-4">
        <h2 className="font-display text-[27px] font-medium leading-[1.15] text-bone">{title}</h2>
        <span aria-hidden className="h-px flex-1 bg-gold-lo/30" />
      </div>
      <div className="mt-4 space-y-4 text-[16px] leading-[1.7]">{children}</div>
    </section>
  );
}

/// A screenshot with a caption.
///
/// CAPTIONED, ALWAYS, and the caption is not a repeat of the alt text. The alt
/// says what the picture IS for somebody who cannot see it; the caption says
/// what to LOOK AT in it, which a sighted reader needs too - a docs screenshot
/// with no caption is decoration, and a reader has to guess which part of it
/// the surrounding paragraph was about.
///
/// A plain <img>, not next/image. These are local files of known size served
/// from /public, so the loader would buy nothing, and its fixed width/height
/// props would fight the responsive frame below.
///
/// Bordered and rounded like the cards the screenshots are OF, so a picture of
/// the product sits on the page as an object rather than as a rectangle that
/// bleeds into the prose.
function Figure({src, alt, caption}: {src: string; alt: string; caption: string}) {
  return (
    <figure className="my-6">
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        className="w-full rounded-card border border-line bg-card"
      />
      <figcaption className="mt-2.5 text-[13px] leading-[1.6] text-muted">{caption}</figcaption>
    </figure>
  );
}

export default function DocsPage() {
  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 pt-12">
      {/* The reading column sits inside the site container, so its left edge
          lines up with the logo and the footer rather than floating. */}
      <div className="max-w-[760px]">
        <header>
          <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
            Documentation
          </p>
          <h1 className="mt-3 font-display text-[44px] font-medium leading-[1.08] text-bone">
            How Argus works
          </h1>
          <p className="mt-4 font-display text-[20px] leading-[1.45] text-muted">
            Anyone can launch, and everyone can watch. What follows is the whole
            mechanism, including the part of it that does not work perfectly.
          </p>
        </header>

        <nav aria-label="Contents" className="mt-10 border-y border-gold-lo/30 py-5">
          {/* Column-wise flow, so the eye reads 1 to 4 down the left and 5 to 7
              down the right rather than zig-zagging across the pair. */}
          <ol className="grid gap-x-10 gap-y-2.5 text-[13.5px] sm:grid-flow-col sm:grid-rows-4">
            {CONTENTS.map((item, i) => (
              <li key={item.id} className="flex gap-3">
                <span className="tabular-nums text-muted">{i + 1}</span>
                <a href={`#${item.id}`} className="text-gold hover:text-gold-hi hover:underline">
                  {item.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mt-14 pb-4">
          <Section id="what" kicker="One" title="What Argus is">
            <p>
              Argus is a launchpad on Arc. You create a token, it opens on a bonding curve,
              and when that curve fills the token graduates into a Uniswap v3 market with a
              full-range position minted from the USDC collected on the way up. There is no
              listing to apply for and no vote to win. Every idea gets a seat.
            </p>
            <p>
              Every number on this site is in USDC, because on Arc the gas token itself is USDC.
              You pay gas in it, you buy in it, and you are paid dividends in it. There is no
              wrapped asset to think about and nothing to convert on arrival.
            </p>
            <Figure
              src="/docs/board.jpg"
              alt="The Argus board, showing two launched tokens as cards with market cap, price and tax."
              caption="The board. Each card carries the market cap, the price, and the buy and sell tax a trade actually pays right now - not the rate the creator set at launch, which can since have been lowered or expired."
            />
          </Section>

          <Section id="boarding" kicker="Two" title="Boarding, then graduated">
            <p>
              A token still on its curve is <span className="text-gold">BOARDING</span>. The
              percentage on the gold bar is how much of the curve has been filled, and every buy
              moves it up. Price rises along the curve as seats are taken, and it is the same
              curve for everyone, with no private allocation ahead of it.
            </p>
            <p>
              At 100 percent the curve closes for good. The collected USDC and the remaining
              supply are placed as a full-range Uniswap v3 position, and the token is{" "}
              <span className="text-gold">GRADUATED</span>. From then on it trades as an ordinary
              v3 market that any router or terminal can reach. Graduation is one-way; nothing
              returns to the curve.
            </p>
            <p>
              While a token is boarding, transfers to or from its own market are refused, and only
              wallet-to-wallet transfers go through. That is deliberate. Nobody gets to open that
              market and sell into buyers who think they are early.
            </p>
            <p>
              The limit of that is worth stating plainly. A pool at some other fee tier cannot be
              blocked, because a pool is only an address and nothing on-chain marks it as one. The
              canonical market is the one graduation seeds and the one every router and aggregator
              reaches, so it is the case that matters, but this is narrower than a promise that no
              market at all can exist before graduation.
            </p>
            <Figure
              src="/docs/token-page.jpg"
              alt="The ARGUS token page: a market cap chart with 6H, 1D and 7D ranges, price, liquidity and burned supply, and the trade panel."
              caption="A graduated token. The chart is not a feed from an indexer - it is replayed from the pool's own swap events, so every point is a price that really printed. The ranges stop at 7D because each day of window costs another walk over the chain's logs."
            />
          </Section>

          <Section id="tax" kicker="Three" title="Tax tokens">
            <p>
              A creator can launch a plain token, or a tax token. On a tax token the creator sets
              two rates at launch, a buy tax and a sell tax, each anywhere from 0 to 10 percent,
              and at least one of them above zero. The rates are written into the token when it is
              created and are shown on the token wherever it appears.
            </p>
            <p>
              Before graduation the tax is taken in USDC at the moment of the trade, because the
              curve is already handling USDC and there is nothing to convert. After graduation the
              tax is taken in the token itself and accumulates inside the token contract until it
              is converted to USDC. That conversion is its own transaction, and anyone can send
              it: Uniswap v3 will not let a token swap through its own pool in the middle of a
              trade, so the two steps have to be separate. Argus runs a bot that sends it, and
              whoever sends it keeps a small share of the proceeds, so it happens with or without
              us. The destination is identical either way. It simply arrives in one more step.
            </p>
            {/* A-2, disclosed rather than fixed, and this is the paragraph it
                belongs to because the one above has already introduced the
                conversion as a separate transaction anyone can send.

                THE FLOOR IS REAL AND IT DOES NOT COVER THIS, which is the only
                part a reader could get wrong on their own.
                `ArgusTaxToken._sellAccumulated` reads `slot0()` once, derives
                `expectedUsdc6` from that same read, and requires the fill to be
                at least 85% of it. A sell that moved the price first lowers the
                expectation by the same proportion it lowered the fill, so the
                check passes and the creator is simply paid less. A bound
                referenced to spot cannot see a move in spot.

                NO PERCENTAGES HERE ON PURPOSE, and the reason is provenance
                rather than mechanism. The audit's table (0.2% of token depth
                sold costs the creator 0.29%, 1% costs 1.41%, 4% costs 5.42%,
                12% costs 14.58%) was measured on the v4 splitter's netting
                swap, with a hand-placed pot at a zero tax rate so that spot was
                the only variable. That is a different conversion from this one.
                The shape carries over; the figures were not measured here, so
                they are not quoted here.

                AND AN EARLIER 35% FIGURE FOR THIS IS WRONG. It was taken at a
                5% tax rate, where the attacker's own displacing trade is taxed
                and arrives as fresh revenue before the conversion. The tell is
                that at that setting a large dump also INCREASED the creator's
                payout, by 142%, which is not a coherent attack. Do not
                reintroduce it. */}
            <p>
              One thing worth knowing about that step. The conversion sells at whatever the price
              is in the block it lands in, so a large sell arriving just before it makes it yield
              less, roughly in proportion to how far that sell pushed the price down. The fill has
              a floor under it, but the floor is measured against the price at that moment, so it
              bounds what the conversion itself moves and not a move that happened first. Size is
              what keeps this small: the conversion fires as soon as the accumulated tax is worth
              ten dollars, and it sells in slices sized against the pool, so anyone timing a sell
              against one is paying trading fees and price impact of their own to shave a pot that
              small.
            </p>
            {/* F-2, the multi-block form of the paragraph above, disclosed on the
                round's own recommendation rather than fixed. Its wording is
                deliberate on two points. It says "holds it" rather than
                "repeats it", because the whole finding is that the attacker
                pays the round trip ONCE and collects the adverse fill on every
                conversion while the displacement stands - a per-conversion
                bound therefore limits the rate and not the total, which was
                measured three separate ways and confirmed independently in a
                sibling codebase. And it does not promise the market will close
                the gap: that defence was measured on live Arc and is absent,
                0.29 bps of depth per block on the busiest pool against the 5
                the bound would need, and 0 on a pool 87 minutes old, which is
                exactly what a launch is. What is true, and is what the
                paragraph rests on, is that the attacker finances the
                displacement for as long as he holds it. */}
            <p>
              The same thing can be done for longer. Someone willing to push the price and hold it
              there can let several conversions run at the price he chose, and he pays to move it
              once rather than once per conversion. Nothing in the contract caps what that adds up
              to, and we would rather say so than imply a limit that is not there. What it costs
              him is the part worth knowing: he funds the displacement for every block it stands,
              he pays trading fees both times, and anyone can trade against him the whole while.
              It is an expense he carries against a pot that converts at ten dollars.
            </p>
            <Figure
              src="/docs/create-basics.jpg"
              alt="The launch form: name, ticker, optional website, X and Telegram, and a token image drop zone."
              caption="Launching, step one. The image is written into the token itself at launch, which is why the form says it cannot be changed afterwards - there is no owner who could change it."
            />
            <Figure
              src="/docs/create-tax.jpg"
              alt="The launch form's tax section: buy and sell tax sliders, and an allocation split between creator funds, buyback and burn, and dividends."
              caption="Step two, and the only screen where these numbers are ever decided. Buy and sell tax are set here and can afterwards only be lowered, never raised. The allocation splits whatever the tax collects, and it has to reach 100% before the launch will go."
            />
          </Section>

          <Section id="split" kicker="Four" title="Where the tax goes">
            <p>
              At launch the creator also fixes how the tax is divided. The three shares must add
              up to exactly 100 percent, and the split is public from the first block.
            </p>
            {/* THE SAME THREE WORDS THE LAUNCH FORM USES, and that is the whole
                reason they changed. These read "The captain's share", "Ballast"
                and "Rations" - nautical names from The Argus, which this product
                is no longer called. The cost was not that they were whimsical:
                a creator setting the split sees "Creator Funds Wallet",
                "Buyback and Burn" and "Dividends" on the form, so the docs were
                teaching three names for three things the product calls
                something else, and a reader had to work out the mapping before
                they could follow either one. */}
            <dl className="my-6 space-y-5 border-l border-gold-lo/40 pl-6">
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  Creator funds
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  USDC, held for a creator funds wallet named at launch and collected from the
                  token&rsquo;s page whenever the creator wants it. Art, hosting, marketing,
                  whatever the creator said it was for. The wallet address is set once and cannot
                  be changed afterwards, so the money can only ever go there.
                </dd>
              </div>
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  Buyback and burn
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  USDC spent buying the token back and burning what it buys. Supply goes down and
                  never comes back, and the buying happens in the open market where anyone can see
                  it.
                </dd>
              </div>
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  Dividends
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  USDC paid out to holders, in proportion to what they hold. This is the share the
                  next section is about.
                </dd>
              </div>
            </dl>
            <p>
              Argus takes a small protocol fee out of the collected tax before that three-way
              split. We do not take a cut of the curve, and we hold no keys over the token once it
              is launched.
            </p>
          </Section>

          <Section id="dividends" kicker="Five" title="Dividends, paid in USDC">
            <p>
              Dividends are paid in USDC, in proportion to your balance at the time each
              distribution lands. You earn only from distributions that happen while you are
              holding. Nothing is retroactive, so buying today does not pay you for last week, and
              selling stops the accrual at the moment you sell.
            </p>
            <p>
              Holding is enough. There is no staking, no opt-in, no lockup, and nothing to sign.
              That works because the claim function is permissionless: anyone at all can call it
              on your behalf and pay the gas, and the USDC still goes to you and only to you.
              Argus runs a bot that does this for every holder as soon as what they are owed is
              worth more than the gas to send it, which is why the money simply appears. If that
              bot ever stops, nothing is lost. Your balance keeps accruing on-chain, and you, or
              anyone feeling generous, can claim it later.
            </p>
            <p>
              A few addresses hold no share by design: the pool, the token contract, the tax
              contracts, and the burn address, since paying them would only pay the system back
              into itself. Balances under a small dust minimum, also set at launch, are excluded
              too, because a distribution worth less than the gas to move it is not a payment.
            </p>
          </Section>

          <Section id="fixed" kicker="Six" title="Fixed at launch">
            <p>
              Everything above is chosen once, at launch, and then it is settled. The creator
              keeps two switches and no others. They can lower the taxes, which only ever
              move down. And they can renounce, which sets the owner to the zero address
              and takes even that away. There is no third thing, and neither can be undone.
            </p>
            <p>
              Taxes can only ever go down, never up. They do not expire on their own either, so the
              rates a token launches with are the rates it keeps until a creator lowers them. There
              is no pause switch, so trading cannot be halted. There is no blacklist, so no wallet
              can be frozen or singled out. There is no mint function, so the supply you see is the
              supply. The contracts are not upgradeable, so there is no proxy standing by to swap
              the rules out later.
            </p>
          </Section>

        </div>
      </div>
    </main>
  );
}
