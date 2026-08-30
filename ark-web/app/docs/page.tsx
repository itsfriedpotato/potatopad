import type {Metadata} from "next";

export const metadata: Metadata = {
  title: "Docs | The Ark",
  description:
    "How The Ark works: boarding, graduation, creator-set taxes, and dividends paid in USDC.",
};

/// Static prose, so the whole page stays a server component. The only
/// client-side behaviour here is the browser's own anchor scrolling, which
/// needs no JavaScript from us.

const CONTENTS = [
  {id: "what", label: "What The Ark is"},
  {id: "boarding", label: "Boarding, then graduated"},
  {id: "tax", label: "Tax tokens"},
  {id: "split", label: "Where the tax goes"},
  {id: "rations", label: "Rations, paid in USDC"},
  {id: "fixed", label: "Fixed at launch"},
  {id: "selltax", label: "The sell tax, honestly"},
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
            How The Ark works
          </h1>
          <p className="mt-4 font-display text-[20px] leading-[1.45] text-muted">
            The launchpad that carries them through the flood. What follows is the whole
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
          <Section id="what" kicker="One" title="What The Ark is">
            <p>
              The Ark is a launchpad on Arc. You create a token, it opens on a bonding curve,
              and when that curve fills the token graduates into a Uniswap v3 market with a
              full-range position minted from the USDC collected on the way up. There is no
              listing to apply for and no vote to win. Every meme gets a seat.
            </p>
            <p>
              Every number on this site is in USDC, because on Arc the gas token itself is USDC.
              You pay gas in it, you buy in it, and you are paid dividends in it. There is no
              wrapped asset to think about and nothing to convert on arrival.
            </p>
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
              trade, so the two steps have to be separate. The Ark runs a bot that sends it, and
              whoever sends it keeps a small share of the proceeds, so it happens with or without
              us. The destination is identical either way. It simply arrives in one more step.
            </p>
          </Section>

          <Section id="split" kicker="Four" title="Where the tax goes">
            <p>
              At launch the creator also fixes how the tax is divided. The three shares must add
              up to exactly 100 percent, and the split is public from the first block.
            </p>
            <dl className="my-6 space-y-5 border-l border-gold-lo/40 pl-6">
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  The captain’s share
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  USDC paid to a creator funds wallet named at launch. Art, hosting, marketing,
                  whatever the creator said it was for. The wallet address is set once and cannot
                  be changed afterwards.
                </dd>
              </div>
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  Ballast
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  USDC spent buying the token back and burning what it buys. Supply goes down and
                  never comes back, and the buying happens in the open market where anyone can see
                  it.
                </dd>
              </div>
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  Rations
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  USDC paid out to holders, pro rata to what they hold. This is the share the next
                  section is about.
                </dd>
              </div>
            </dl>
            <p>
              The Ark takes a small protocol fee out of the collected tax before that three-way
              split. We do not take a cut of the curve, and we hold no keys over the token once it
              is launched.
            </p>
          </Section>

          <Section id="rations" kicker="Five" title="Rations, paid in USDC">
            <p>
              Dividends are paid in USDC, in proportion to your balance at the time each
              distribution lands. You earn only from distributions that happen while you are
              holding. Nothing is retroactive, so buying today does not pay you for last week, and
              selling stops the accrual at the moment you sell.
            </p>
            <p>
              Holding is enough. There is no staking, no opt-in, no lockup, and nothing to sign.
              That works because the claim function is permissionless: anyone at all can call it
              on your behalf and pay the gas, and the USDC still goes to you and only to you. The
              Ark runs a bot that does this for every holder as soon as what they are owed is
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
              Everything above is chosen once, at launch, and then it is settled. The creator is
              left with exactly two powers: lower the taxes, or renounce ownership entirely.
            </p>
            <p>
              Taxes can only ever go down, never up. They do not expire on their own either, so the
              rates a token launches with are the rates it keeps until a creator lowers them. There
              is no pause switch, so trading cannot be halted. There is no blacklist, so no wallet
              can be frozen or singled out. There is no mint function, so the supply you see is the
              supply. The contracts are not upgradeable, so there is no proxy standing by to swap
              the rules out later.
            </p>
            <p className="text-muted">
              The Ark is unaudited, and immutability is a promise about what cannot change, not a
              promise that any given token is a good idea. Read the contract if you can. Assume
              you can lose what you put in.
            </p>
          </Section>

          <Section id="selltax" kicker="Seven" title="The sell tax, honestly">
            <p>
              The buy tax is collected on every route, with no exceptions. The sell tax is best
              effort, and here is why. Uniswap v3 requires that a pool receive exactly the amount
              it was sent, so a sell tax cannot be skimmed on the way into the pool without the
              sale reverting; instead it is charged as a surcharge against whatever the seller
              still holds afterwards. When there is nothing left to charge against, the sell tax
              collects nothing. That happens when someone sells their entire balance, and it
              happens on routes that take custody of exactly the tokens they forward and keep
              none, which includes multi-hop router paths and most aggregators. We keep it this
              way on purpose, because the alternative is that whole-bag sells fail, and a token
              you cannot fully sell is the exact signature of a honeypot. So treat the buy tax as
              the number you count on, and the sell tax as what it is: a tax most sells pay and
              some sells slip past.
            </p>
          </Section>
        </div>
      </div>
    </main>
  );
}
