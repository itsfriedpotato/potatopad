import type {Metadata} from "next";

export const metadata: Metadata = {
  title: "Docs",
  description:
    "How Argus works: the pool from block one, buy and sell taxes taken by a Uniswap v4 hook, the bond milestone, and rewards paid in USDC.",
};

/// Static prose, so the whole page stays a server component. The only
/// client-side behaviour here is the browser's own anchor scrolling, which
/// needs no JavaScript from us.
///
/// 🔴 THIS PAGE DESCRIBES THE HOOKED LINE, Portal
/// 0xa36c443A797771Df82533B8B4A86F0AFfd970862, which is where every new launch
/// goes.
///
/// 🔴 THE "Fixed at launch" SECTION IS WRITTEN FOR PORTAL #5 AND MUST SHIP WITH
/// IT, NOT BEFORE. Portal #5 is the first on this line to have an admin: a
/// 2-of-3 Safe that can change `hookStore`, `splitterImpl` and `lockerImpl`
/// behind a four hour timelock, for FUTURE launches only. Every Portal live
/// today, this one included, has no admin, so publishing that section while
/// 0xa36c443A is still the current Portal would describe a role that does not
/// exist yet. It goes live in the same push that repoints
/// NEXT_PUBLIC_ARGUS_PORTALS at Portal #5.
///
/// The claims in it were read off the contract rather than a design doc: five
/// `onlyAdmin` functions (queuePointer, queueHookCode, cancelPointer,
/// executePointer, raiseTimelockDelay) and nothing else; `treasury`,
/// `treasuryBps`, `devBuyMaxBps` and `admin` all `immutable` with no setters;
/// the three pointers read only inside `launch()`, so a launched token holds
/// deployed addresses that a later change cannot follow. Three older Portals are still live and still serving the tokens they
/// launched, and they are DIFFERENT PRODUCTS rather than older builds of this
/// one: they carry a transfer tax, a creator who can lower it, and a three-way
/// split. A reader who arrived from one of those tokens' pages would otherwise
/// read this page as a description of what they hold. Where a statement here is
/// true only of the new line, it says so, and {Older} is the aside that says it.

const CONTENTS = [
  {id: "what", label: "What Argus is"},
  {id: "pool", label: "The pool, from block one"},
  {id: "cost", label: "What a trade costs"},
  {id: "bond", label: "Bonding"},
  {id: "split", label: "Where the money goes"},
  {id: "rewards", label: "Rewards, paid in USDC"},
  {id: "fixed", label: "Fixed at launch"},
  {id: "integrate", label: "For integrators"},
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

/// A short aside for a statement that is true of the older Portals and not of
/// this one, or the other way round.
///
/// A LEFT RULE RATHER THAN A TINTED BOX, because a box reads as a warning and
/// none of these is one. They are scope notes: one product name covers four
/// Portals, and a reader holding a token from an older one needs to know which
/// paragraphs are about their token.
function Older({children}: {children: React.ReactNode}) {
  return (
    <aside className="my-5 border-l-2 border-gold-lo/40 pl-5 text-[14.5px] leading-[1.65] text-muted">
      <span className="font-sans text-[10.5px] font-semibold uppercase tracking-[0.14em] text-gold">
        On older launches
      </span>
      <div className="mt-1.5">{children}</div>
    </aside>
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
              Argus is a launchpad on Arc. You create a token, it opens as a Uniswap market in
              the same transaction, and it trades from that block onwards. There is no listing
              to apply for and no vote to win. Every idea gets a seat.
            </p>
            <p>
              Every number on this site is in USDC, because on Arc the gas token itself is USDC.
              You pay gas in it, you buy in it, and you are paid rewards in it. There is no
              wrapped asset to think about and nothing to convert on arrival.
            </p>
            <p>
              New launches open on Uniswap v4, and the tax that pays creators, burns and holders
              is taken by a hook attached to the pool. That one change decides most of what the
              rest of this page says, so it is worth stating up front: the tax applies to{" "}
              <span className="text-gold">trades</span>, and only to trades. Sending the token
              from one wallet to another is untaxed, because the token itself does not know what
              a tax is.
            </p>
            <Older>
              Three earlier Portals are still live and still serving the tokens they launched.
              Those tokens carry the tax inside the token contract, where it applies to every
              transfer, and their creator can lower the rate afterwards. Nothing about them
              changed when the new line shipped, and nothing can: each Portal is immutable, so a
              token keeps whatever it launched with. This page describes the new line unless a
              note like this one says otherwise.
            </Older>
            <Figure
              src="/docs/board.jpg"
              alt="The Argus board, showing launched tokens as cards with market cap, price and tax."
              caption="The board. Each card carries the market cap, the price, and the buy and sell tax a trade actually pays right now, read from the chain rather than from anything we stored."
            />
          </Section>

          <Section id="pool" kicker="Two" title="The pool, from block one">
            <p>
              There is no curve to fill and no migration to wait for. At launch the whole supply
              is minted into a single Uniswap position placed entirely above the opening price,
              and that position is handed to a locker in the same transaction. Nothing is held
              back, nothing is sold to us, and there is no second pool waiting to be seeded
              later.
            </p>
            <p>
              Because the position sits above the opening price, it holds only tokens at the
              start. Buying takes tokens out of it and leaves USDC behind, which is what moves
              the price up. That is the whole pricing mechanism. It is an ordinary Uniswap
              market from the first block, so the price you see is the pool&rsquo;s own price and
              anyone can trade it from anywhere.
            </p>
            <p>
              The position is locked permanently. The locker has no owner, no withdraw and no
              rescue, and no path that reaches Uniswap&rsquo;s decrease-liquidity call. The
              principal cannot leave. Fees the position earns can: harvesting them is
              permissionless, it takes only what the position has already earned, and on this
              line it hands both sides straight to the same place the trading tax goes. So the
              pool&rsquo;s own 1 percent fee and the creator&rsquo;s tax are one stream, split
              the same way, which is the section below.
            </p>
            <p>
              A creator can make the first buy inside the launch transaction. It happens in the
              same transaction that creates the pool, which is what makes it impossible to front
              run: there is no block in which the pool exists and the creator&rsquo;s buy does
              not. On this line there is no cap on how much of the supply that buy can take.
              What bounds it is price. The buy stops at four times the opening price, and a
              creator who sends more than that allows is filled up to the limit and refunded the
              difference rather than having the whole launch reverted.
            </p>
            <Figure
              src="/docs/token-page.jpg"
              alt="A token page: a market cap chart with 6H, 1D and 7D ranges, price, liquidity and burned supply, and the trade panel."
              caption="A token page. The chart is not a feed from an indexer, it is replayed from the pool's own swap events, so every point is a price that really printed. The ranges stop at 7D because each day of window costs another walk over the chain's logs."
            />
          </Section>

          <Section id="cost" kicker="Three" title="What a trade costs">
            <p>
              A creator sets two rates at launch, a buy tax and a sell tax, and they are
              independent. The launch form takes each one from 1 to 10 percent. The contract
              itself will accept zero on one side and refuses only the case where both are zero,
              so a token that taxes buying and not selling is possible even though the form does
              not currently offer it.
            </p>
            <p>
              The tax is taken by a hook bound to the pool, inside the swap. This is the change
              worth understanding, because it moves what gets taxed. A transfer tax lives in the
              token and charges every movement of it. A hook lives at the pool and charges the
              trade. So on this line, sending the token to a friend, to a cold wallet or to a
              multisig costs nothing beyond gas.
            </p>
            <p>
              It is not a preference. A transfer tax cannot be made to work on Uniswap v4 at
              all: v4 settles balances as internal claims rather than as ERC-20 transfers, so a
              trade can happen without the token&rsquo;s own transfer code ever running. A tax
              written there would not fire on the trades it exists to charge. The hook is where
              the fee has to live for it to be charged at all.
            </p>
            <p>
              On top of the creator&rsquo;s tax the pool takes its own 1 percent fee, the same
              as it would on any other Uniswap market at this tier. Those two are what the token
              decides. Whatever router or aggregator you arrive through may charge its own fee
              as well, and most routers on Arc take roughly another 1 percent, which nothing on
              this site controls or receives.
            </p>
            <p>
              For the first three seconds after a launch there is an additional tax on top, and
              it falls away fast: 99 percent in the first second, 6.18 percent in the second,
              0.19 percent in the third, then nothing at all. Arc mines about two blocks a
              second, so in practice that is a wall for roughly the first two blocks and a
              formality after that. It exists to make the launch block worthless to a bot
              watching for new pools. It goes to the protocol treasury rather than to the
              creator or to holders, and the creator&rsquo;s own opening buy is exempt from it.
            </p>
          </Section>

          <Section id="bond" kicker="Four" title="Bonding">
            <p>
              Every launch records one price on chain, fixed at launch and never written again.
              It is the bond milestone. When the market price first reaches it, the token is{" "}
              <span className="text-gold">bonded</span>.
            </p>
            <p>
              Nothing happens to the money. Bonding moves no funds, opens no second pool,
              migrates nothing and changes no rate. The position was locked at launch and stays
              exactly where it was, and the pool keeps liquidity above the bond price on
              purpose, so a bonded token trades exactly as it did the block before. It is a
              milestone, and treating it as a graduation to somewhere else is the most common
              way to read it wrongly.
            </p>
            <p>
              What is worth knowing is how it gets recorded. The hook checks the price at the
              end of every swap it handles, and the moment a swap carries the price across the
              milestone the flag is written in that same transaction. Not the next block, not
              when somebody notices. The same transaction as the trade that did it.
            </p>
            <p>
              So nobody has to crank it and nobody can miss it. There is no button, no bot and
              no function for anyone to call, because there is nothing to call. The price cannot
              move without the check running immediately afterwards, and a crossing that opens
              and closes inside a single block is caught the same as any other. On the older
              Portals this was a separate transaction somebody had to send, which meant a token
              could sit visibly past its milestone with the flag still unset. That gap is gone
              here, and it is gone by construction rather than by anyone watching.
            </p>
            <p>
              It also cannot be undone. The flag is written once, and there is no code anywhere
              that clears it, no owner to clear it, and no upgrade path to add one. A token that
              has bonded has bonded permanently, whatever the price does afterwards.
            </p>
            <p>
              The one caveat worth stating. The check does nothing until the milestone has been
              written into the hook, and that write happens inside the launch transaction
              itself, so on any token this Portal launched there is no window in which a trade
              could slip past unrecorded. That is a property of how the launch is ordered rather
              than a promise about some other pool that somebody else pointed at the same hook.
            </p>
          </Section>

          <Section id="split" kicker="Five" title="Where the money goes">
            <p>
              At launch the creator also fixes how the money is divided, and the split is public
              from the first block. The contract carries four destinations and they must add up
              to exactly 100 percent or the launch is refused. The same split applies to the
              trading tax and to the pool&rsquo;s own 1 percent fee, because on this line both
              arrive at the same contract.
            </p>
            {/* THE SAME WORDS THE LAUNCH FORM USES, and that is the whole reason
                they are what they are. A creator setting the split sees
                "Creator Funds Wallet", "Buyback and Burn" and "Dividends" on the
                form, so docs that taught different names would make a reader work
                out the mapping before they could follow either one.

                THE FOURTH IS DESCRIBED AND NOT PRESENTED AS A SLIDER, because
                that is the honest shape of it. `app/create/page.tsx` supports
                `liquidity` end to end and pins it at 0 in DEFAULT_ALLOC, held
                back so it ships as a feature rather than appearing as a fourth
                slider nobody announced. The CONTRACT still requires four shares
                summing to 100%, which is what anyone launching against the
                contract directly will meet, so the page states it rather than
                implying the split is three-way. */}
            <dl className="my-6 space-y-5 border-l border-gold-lo/40 pl-6">
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  Creator funds
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  USDC, for a creator funds wallet named at launch. Art, hosting, marketing,
                  whatever the creator said it was for. The wallet address is set once and
                  cannot be changed afterwards, so the money can only ever go there.
                </dd>
              </div>
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  Buyback and burn
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  Spent buying the token back and burning what it buys. Supply goes down and
                  never comes back, and the buying happens in the open market where anyone can
                  see it.
                </dd>
              </div>
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  Dividends
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  Paid out to holders in proportion to what they hold. This is the share the
                  next section is about.
                </dd>
              </div>
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  Liquidity
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  Added back to the locked position, deepening the market the token trades in.
                  The contract has carried this since the line launched. The form does not offer
                  it yet and sends it as zero, so every token launched through this site so far
                  splits three ways. It is written here because the contract, not the form, is
                  what a token is bound by.
                </dd>
              </div>
            </dl>
            <p>
              Argus takes 10 percent off the top before that split, and it is worth saying
              plainly because it is ten times what the older line took. It is fixed in the
              contract at deployment with no function to change it, so it is the same 10 percent
              on every token this Portal launches, and it cannot be raised on a token later.
            </p>
            <p>
              The tax reaches the split contract on every trade, inside the trade, with nothing
              to collect and nothing to remember to run. Getting it from there to the
              destinations is a separate transaction, because paying out means selling one side
              for the other, and a pool will not let that happen in the middle of a swap it is
              already running. That transaction is permissionless: Argus sends it, anyone else
              can send it, and the money goes to the same places either way.
            </p>
            {/* PORTED FROM THE v3 PAGE'S A-2 DISCLOSURE, and it is still here
                because the exposure did not leave with the transfer tax.
                `ArgusV4HookedSplitter.distribute()` still runs a netting swap
                through this launch's own pool, so it still fills at the price it
                finds, and `distribute()` is permissionless so anyone can choose
                the block it lands in.

                THE PROVENANCE ARGUMENT HAS INVERTED SINCE THE v3 PAGE, and that
                is worth recording so it is not re-derived backwards. That page
                withheld the audit's table (0.2% of token depth sold costs the
                creator 0.29%, 1% costs 1.41%, 4% costs 5.42%, 12% costs 14.58%)
                BECAUSE the table was measured on the v4 splitter's netting swap
                and the v3 page was describing a different conversion. On this
                line it IS that conversion, so the figures are on-topic for the
                first time. They are still not quoted, for a narrower reason:
                they were measured with a hand-placed pot at a ZERO tax rate so
                that spot was the only variable, which is not the configuration
                any live launch runs in. Quoting them would put four decimals of
                false precision on a shape this paragraph already conveys. If a
                later round measures them against a live launch, quote those. */}
            <p>
              One thing worth knowing about that step. It sells at whatever the price is in the
              block it lands in, so a large sell arriving just before it makes it yield less,
              roughly in proportion to how far that sell pushed the price down. There is a floor
              under the fill, but the floor is measured against the price at that moment, so it
              bounds what the payout itself moves and not a move that happened first. Size is
              what keeps this small: the swap is capped as a fraction of the pool&rsquo;s own
              depth and budgeted per block, so anyone timing a sell against one is paying
              trading fees and price impact of their own to shave a small pot.
            </p>
            {/* F-2, the multi-block form of the paragraph above, disclosed on the
                audit round's own recommendation rather than fixed. Its wording is
                deliberate on two points. It says "holds it" rather than "repeats
                it", because the whole finding is that the attacker pays the round
                trip ONCE and collects the adverse fill on every payout while the
                displacement stands - a per-payout bound therefore limits the rate
                and not the total. And it does not promise the market will close
                the gap: that defence was measured on live Arc and is absent, 0.29
                bps of depth per block on the busiest pool against the 5 the bound
                would need, and 0 on a pool 87 minutes old, which is exactly what a
                launch is. What is true, and is what the paragraph rests on, is
                that the attacker finances the displacement for as long as he
                holds it. */}
            <p>
              The same thing can be done for longer. Someone willing to push the price and hold
              it there can let several payouts run at the price he chose, and he pays to move it
              once rather than once per payout. Nothing in the contract caps what that adds up
              to, and we would rather say so than imply a limit that is not there. What it costs
              him is the part worth knowing: he funds the displacement for every block it
              stands, he pays trading fees both times, and anyone can trade against him the
              whole while.
            </p>
            <Figure
              src="/docs/create-basics.jpg"
              alt="The launch form: name, ticker, optional website, X and Telegram, and a token image drop zone."
              caption="Launching, step one. The image is written into the token itself at launch, which is why the form says it cannot be changed afterwards. There is no owner who could change it."
            />
            <Figure
              src="/docs/create-tax.jpg"
              alt="The launch form's tax section: buy and sell tax sliders, and an allocation split between creator funds, buyback and burn, and dividends."
              caption="Step two, and the only screen where these numbers are ever decided. The buy and sell sliders move independently, and on this line neither rate can be changed after the launch, in either direction. The allocation has to reach 100% before the launch will go."
            />
          </Section>

          <Section id="rewards" kicker="Six" title="Rewards, paid in USDC">
            <p>
              If a creator allocates a share to dividends, holders are paid in proportion to
              their balance at the time each distribution lands. You earn only from
              distributions that happen while you are holding. Nothing is retroactive, so buying
              today does not pay you for last week, and selling stops the accrual at the moment
              you sell.
            </p>
            <p>
              Holding is enough. There is no staking, no opt-in, no lockup and nothing to sign.
              The payout is pushed to you when a distribution runs. If a push cannot be
              delivered, to a contract that refuses the transfer for instance, that share is
              parked rather than lost, and the address it belongs to can withdraw it whenever it
              likes. A parked balance is claimable only by its own owner, so nobody can redirect
              somebody else&rsquo;s.
            </p>
            <p>
              A few addresses hold no share by design: the pool, the split contract and the burn
              address, since paying them would only pay the system back into itself. Balances
              under a small dust minimum, also set at launch, are excluded too, because a
              distribution worth less than the gas to move it is not a payment.
            </p>
            <p>
              Creators should know about one gate before they reach the launch form. Rewards are
              configured in a separate registry, in a transaction of your own, before the launch
              that uses it. If you allocate a share to dividends without having done that, the
              launch is refused outright rather than going through with a dividend share that
              could reach nobody. The site sends that transaction for you when you set a
              dividend share above zero. Two details catch people out. The registry the new line
              reads is not the one the older line read, so a creator who configured rewards for
              an earlier launch is genuinely unconfigured here and has to do it again. And the
              setting persists once written, so a creator launching a second time with no
              dividend share should clear it rather than assume it lapsed.
            </p>
          </Section>

          <Section id="fixed" kicker="Seven" title="Fixed at launch">
            <p>
              Everything above is chosen once, at launch, and then it is settled. On this line
              the creator keeps no switches at all. The hook that holds the tax rates has no
              owner and no function to change them, so the rates a token launches with are the
              rates it has for as long as it exists. They cannot be raised, and unlike on the
              older line they cannot be lowered either.
            </p>
            <Older>
              Tokens from the three earlier Portals do have an owner who can lower the tax, and
              who can renounce even that. Those two switches are the only ones that ever existed
              there, and taxes could only ever move down.
            </Older>
            <p>
              There is no pause switch, so trading cannot be halted. There is no blacklist, so
              no wallet can be frozen or singled out. There is no mint function, so the supply
              you see is the supply. Your token is not upgradeable and nothing stands behind it
              waiting to swap the rules out: the tax rates, the hook, the splitter and the fee
              locker it launched with are the ones it keeps for as long as it exists.
            </p>
            <p>
              The Portal that launches new tokens does have an admin, and it is worth being
              exact about it, because it is the only privileged role anywhere on this line. It
              is a Safe that needs two of its three owners to agree. It can change three things,
              and all three are about tokens that have not launched yet: the hook code future
              launches are built from, and the two implementations they clone for the splitter
              and the fee locker.
            </p>
            <p>
              It cannot reach your token. Those three settings are read once, inside the launch
              transaction, and what your token keeps afterwards are deployed contracts at fixed
              addresses. A change made next month reaches next month&rsquo;s launches and cannot
              follow yours. There is also no function anywhere to change a tax, halt trading,
              freeze a wallet, mint, move a balance, or hand the admin role to somebody else,
              and the treasury address, the fee split and the dev-buy ceiling are set once when
              the Portal is deployed with no way to change them at all.
            </p>
            <p>
              A change is announced on chain the moment it is queued, and it cannot be executed
              for at least four hours after that. Anybody can watch for it. That delay can be
              raised later, up to thirty days, and there is no function that lowers it, so four
              hours is the least notice you will ever get and it can only ever get longer.
            </p>
            <Older>
              The four Portals before this one have no admin at all. On those, nothing could be
              changed for anyone, which sounds stronger and in practice meant a fix could only
              ship as an entirely new Portal while everyone already launched stayed on the old
              code. That is the trade being made here, and it is made only for launches that
              have not happened yet.
            </Older>
            <p>
              This is unaudited software holding real money. It has been reviewed hard,
              including adversarially, and it is still unaudited. Nothing on this page is a
              claim that any token launched here is worth anything.
            </p>
          </Section>

          {/* THE FILE IS THE POINT OF THIS SECTION, not the prose. A terminal or
              an indexer wants machine-readable input, and everything above is
              the wrong shape for that.

              `argus-v4.json` is GENERATED from the compiled artifacts by
              `contracts-ark/tools/abi-bundle.mjs`, whose `--verify` pass re-reads
              every address FROM THE PORTAL and checks each artifact's bytecode
              against `eth_getCode`. So the ABI in it is provably the deployed
              build rather than a transcription that has since drifted. Regenerate
              it with that tool; do not hand-edit the JSON. */}
          <Section id="integrate" kicker="Eight" title="For integrators">
            <p>
              If you are indexing Argus rather than trading on it, take the file rather than
              this page. It carries the ABIs, every live address, the older Portals, and the
              handful of decoding rules that are easy to get wrong.
            </p>

            {/* 🔴 THE CURRENT PORTAL, ON THE PAGE RATHER THAN ONLY IN THE FILE.
                It was named in this file's own header comment and nowhere a reader
                could see it, so somebody arriving to integrate had to download a
                JSON bundle to learn the one address the rest of the page is about.
                Four addresses is the whole of what most integrators need to start;
                the file is for the rest.

                🔴 THIS IS PORTAL #5, DEPLOYED 2026-09-10 AT BLOCK 20,081,606.
                The address above changed on that date. FOUR OLDER PORTALS ARE
                STILL LIVE and are not deprecated in any sense that matters to an
                indexer: they are immutable, they have no owner, and the tokens
                they launched keep pointing at them forever. Index all five. The
                full list, with the `launchStructWords` discriminator that stops
                a silent mis-decode across generations, is in argus-v4.json. */}
            <div className="my-6 rounded border border-line bg-nav/40 p-4">
              <p className="mb-3 font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                Start from these
              </p>
              <dl className="space-y-2.5 text-[13px]">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <dt className="w-[104px] shrink-0 text-muted">Portal</dt>
                  <dd className="break-all font-mono text-bone">
                    0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E
                  </dd>
                </div>

            {/* WRITTEN FOR SOMEBODY BUILDING AGAINST THIS, NOT FOR SOMEBODY
                READING ABOUT IT. The two facts below are the ones that change an
                integration's shape, and neither is discoverable from the ABI. */}
            <p>
              Two things about this Portal that an ABI will not tell you. First, three of its
              addresses can change: the hook code future launches are built from, and the
              implementations they clone for the splitter and the fee locker. A change is
              announced on chain as <code className="font-mono text-[12px] text-bone">PointerQueued</code>{" "}
              and cannot execute for at least four hours, then lands as{" "}
              <code className="font-mono text-[12px] text-bone">PointerChanged</code>. If you cache
              which implementation a future launch will get, watch those two events. If you only
              read what a token already has, you can ignore them entirely.
            </p>
            <p>
              Second, and it is the reason the first one is safe: those pointers are read once,
              inside the launch transaction. A launched token holds deployed addresses from then
              on, so a pointer moved next month reaches next month&rsquo;s launches and cannot
              reach anything already on chain. Read a token&rsquo;s own hook, splitter and locker
              off its launch record rather than re-deriving them from the Portal&rsquo;s current
              pointers, and a pointer change costs you nothing.
            </p>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <dt className="w-[104px] shrink-0 text-muted">PoolManager</dt>
                  <dd className="break-all font-mono text-bone">
                    0x8366a39CC670B4001A1121B8F6A443A643e40951
                  </dd>
                </div>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <dt className="w-[104px] shrink-0 text-muted">StateView</dt>
                  <dd className="break-all font-mono text-bone">
                    0xF3334192D15450CdD385c8B70e03f9A6bD9E673b
                  </dd>
                </div>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <dt className="w-[104px] shrink-0 text-muted">Quote / gas</dt>
                  <dd className="break-all font-mono text-bone">
                    0x3600000000000000000000000000000000000000
                  </dd>
                </div>
              </dl>
              <p className="mt-3.5 text-[13px] leading-relaxed text-muted">
                Arc mainnet, chain 5042. Every new launch goes through that Portal. Ask it{" "}
                <code className="font-mono text-[12px] text-bone">LAUNCH_STRUCT_WORDS()</code>{" "}
                before decoding a launch record: it answers 10 here and reverts on the older
                Portals, and a nine-word decoder reads a ten-word record without complaining
                while silently dropping the bond tick.
              </p>
            </div>
            <dl className="my-6 space-y-5 border-l border-gold-lo/40 pl-6">
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  <a href="/argus-v4.json" className="text-gold hover:text-gold-hi hover:underline">
                    argus-v4.json
                  </a>
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  ABIs and addresses, generated from the compiled contracts rather than written
                  by hand. Every address in it is re-read from the Portal and every ABI is
                  checked against the deployed bytecode before it ships.
                </dd>
              </div>
              <div>
                <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
                  <a href="/argus-v4-example.mjs" className="text-gold hover:text-gold-hi hover:underline">
                    argus-v4-example.mjs
                  </a>
                </dt>
                <dd className="mt-1.5 text-[15.5px] leading-[1.65]">
                  A runnable read-only script: it reads a launch record, prices the token, and
                  works out whether it has bonded. Four commented traps in it are the ones that
                  fail silently rather than throwing.
                </dd>
              </div>
            </dl>
            <p>
              The one worth repeating here. Ask the Portal{" "}
              <code className="text-gold">LAUNCH_STRUCT_WORDS()</code> before you decode a
              launch record. The current line returns ten words, the older hooked Portal returns
              nine, and the two oldest return ten of different types in a different order. A
              nine-field decode of a ten-word answer does not fail, it succeeds and quietly
              drops the last field, which is the bond milestone.
            </p>
          </Section>

        </div>
      </div>
    </main>
  );
}
