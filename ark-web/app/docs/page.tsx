import type {Metadata} from "next";

export const metadata: Metadata = {
  title: "Docs",
  description:
    "How Argus works on Arc: every launch opens a Uniswap v4 pool, taxes are fixed at launch, tokens bond at $45,000 with nothing to migrate, and rewards pay in USDC. Contracts and integration notes.",
};

/// Static content, so the whole page stays a server component. The only
/// client-side behaviour is the browser's own anchor scrolling.
///
/// 🔴 THIS PAGE DESCRIBES PORTAL #6, 0xA5628A11c412596E1f63b75a2C0284F843C549d6,
/// current from block 20,240,260, which is where every new launch goes. "What
/// can change" was read off its contract rather than a design doc: nine
/// `onlyAdmin` functions and nothing else. Seven govern the three pointers and
/// the timelock (queuePointer, queueHookCode, cancelPointer, executePointer,
/// queueTimelockDelay, executeTimelockDelay, cancelTimelockDelay); two are new
/// and INSTANT (approveQuote, revokeQuote), and revokeQuote refuses USDC.
/// `treasury`, `treasuryBps`, `devBuyMaxBps`, `tokenImpl` and `admin` are all
/// `immutable` with no setters. The pointers (`hookStore`, `splitterImpl`,
/// `lockerImpl`) and the quote are read only inside `launch()`, so a launched
/// token holds deployed addresses and a quote that a later change cannot
/// follow.
///
/// Five older Portals are still live. The two legacy v3 ones are DIFFERENT
/// PRODUCTS, not older builds: a transfer tax inside the token, and a creator
/// who can lower it. A reader arriving from one of those tokens would otherwise
/// read this page as a description of what they hold, so {Older} is the aside
/// that says where a statement is true only of the new line.
///
/// 🔴 Tailwind opacity modifiers stay on the scale of 5 (`/30`, `/40`). An
/// off-scale step emits no CSS at all, and nothing warns.

const CONTENTS = [
  {id: "glance", label: "At a glance"},
  {id: "lifecycle", label: "Launch lifecycle"},
  {id: "snipe", label: "Snipe protection"},
  {id: "bond", label: "Bonding"},
  {id: "fees", label: "Fees"},
  {id: "split", label: "Where the money goes"},
  {id: "payouts", label: "Payouts"},
  {id: "change", label: "What can change"},
  {id: "contracts", label: "Contracts"},
  {id: "integrate", label: "Integrators"},
] as const;

type SectionId = (typeof CONTENTS)[number]["id"];

const pad = (n: number) => String(n).padStart(2, "0");

const LINK = "text-gold hover:text-gold-hi hover:underline";

/// Number, title and heading all come from CONTENTS, so the nav and the page
/// cannot drift apart.
function Section({id, children}: {id: SectionId; children: React.ReactNode}) {
  const n = CONTENTS.findIndex((c) => c.id === id);
  return (
    <section id={id} className="scroll-mt-8 mt-16 first:mt-0">
      {/* The rule is warm gold shadow rather than neutral grey, so it reads as
          ruled paper, not as a dashboard divider. */}
      <div className="flex items-baseline gap-3">
        <span className="font-mono text-[12px] tabular-nums text-gold">{pad(n + 1)}</span>
        <h2 className="font-display text-[27px] font-medium leading-[1.15] text-bone">
          {CONTENTS[n].label}
        </h2>
        <span aria-hidden className="h-px flex-1 self-center bg-gold-lo/30" />
      </div>
      <div className="mt-5 space-y-5 text-[15px] leading-[1.6]">{children}</div>
    </section>
  );
}

function Sub({children}: {children: React.ReactNode}) {
  return (
    <h3 className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
      {children}
    </h3>
  );
}

/// A picture with a caption. ALWAYS captioned, and the caption is not the alt:
/// the alt says what the picture IS, the caption says what to LOOK AT.
///
/// A plain <img>, not next/image: local files from /public, so the loader buys
/// nothing and its fixed width/height props would fight the responsive frame.
///
/// The figures carry shapes and few numbers, so the exact numbers always sit in
/// HTML beside them (a table or a stat row), where they can be read and copied.
function Figure({src, alt, caption}: {src: string; alt: string; caption: string}) {
  return (
    <figure>
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        className="w-full rounded-card border border-line bg-card"
      />
      <figcaption className="mt-2 text-[13px] leading-[1.5] text-muted">{caption}</figcaption>
    </figure>
  );
}

/// A scope note for a statement true of the older Portals and not of this one.
/// A LEFT RULE RATHER THAN A TINTED BOX, because a box reads as a warning and
/// none of these is one.
function Older({children}: {children: React.ReactNode}) {
  return (
    <aside className="border-l-2 border-gold-lo/40 pl-4 text-[14px] leading-[1.55] text-muted">
      <span className="font-sans text-[10.5px] font-semibold uppercase tracking-[0.14em] text-gold">
        On older launches
      </span>
      <div className="mt-1">{children}</div>
    </aside>
  );
}

/// Question and answer rows. Stacked below `sm`, and the answer may break a
/// long token (an address, a URL), so nothing pushes the page sideways at 375px.
function Facts({rows}: {rows: [string, React.ReactNode][]}) {
  return (
    <dl className="rounded-card border border-line bg-card text-[14px] leading-[1.55]">
      {rows.map(([k, v]) => (
        <div
          key={k}
          className="grid gap-x-6 gap-y-0.5 border-b border-line px-4 py-2.5 last:border-b-0 sm:grid-cols-[168px_1fr]"
        >
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 break-words text-bone">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/// Rows that share columns. The wrapper scrolls, but only a table given a
/// `min-w-*` ever overflows it: a bare `w-full` table shrinks and wraps instead.
function Table({
  head,
  rows,
  className = "",
}: {
  head: string[];
  rows: React.ReactNode[][];
  className?: string;
}) {
  return (
    <div className="overflow-x-auto rounded-card border border-line bg-card">
      <table className={`w-full border-collapse text-left text-[14px] ${className}`}>
        <thead>
          <tr className="border-b border-line">
            {head.map((h) => (
              <th
                key={h}
                scope="col"
                className="px-4 py-2.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-line last:border-b-0">
              {row.map((cell, j) => (
                <td
                  key={j}
                  className={`px-4 py-2.5 align-top text-bone ${j === 0 ? "font-medium" : ""}`}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/// The exact numbers beside a figure. Each tile draws its own border, so a row
/// that does not fill its last line leaves a gap rather than a coloured block.
function Stats({items}: {items: [string, string][]}) {
  return (
    <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-card border border-line bg-card px-3.5 py-3">
          <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">{k}</dt>
          <dd className="mt-1 font-display text-[20px] font-medium leading-[1.2] tabular-nums text-bone">
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Steps({items}: {items: [string, string][]}) {
  return (
    <ol className="grid gap-2.5 sm:grid-cols-2">
      {items.map(([title, line], i) => (
        <li key={title} className="rounded-card border border-line bg-card p-4">
          <p className="font-mono text-[12px] tabular-nums text-gold">{pad(i + 1)}</p>
          <p className="mt-1 font-display text-[18px] font-medium leading-[1.25] text-bone">{title}</p>
          <p className="mt-1.5 text-[14px] leading-[1.5] text-muted">{line}</p>
        </li>
      ))}
    </ol>
  );
}

function Bullets({items}: {items: React.ReactNode[]}) {
  return (
    <ul className="space-y-2">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3">
          <span aria-hidden className="mt-[10px] h-1 w-1 shrink-0 rounded-full bg-gold" />
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

function Code({children}: {children: React.ReactNode}) {
  return <code className="font-mono text-[13px] text-bone">{children}</code>;
}

/// 12px so a full 42-character address fits one line in a stacked row at 375px.
function Addr({children}: {children: string}) {
  return <code className="select-all font-mono text-[12px] text-bone">{children}</code>;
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
            Launch on Arc straight into a Uniswap v4 pool. Taxes fixed at launch, rewards paid in
            USDC.
          </p>
        </header>

        <nav aria-label="Contents" className="mt-10 border-y border-gold-lo/30 py-5">
          {/* Column-wise flow, so the eye reads 1 to 5 down the left and 6 to 10
              down the right rather than zig-zagging across the pair. */}
          <ol className="grid gap-x-10 gap-y-2.5 text-[13.5px] sm:grid-flow-col sm:grid-rows-5">
            {CONTENTS.map((item, i) => (
              <li key={item.id} className="flex gap-3">
                <span className="font-mono tabular-nums text-muted">{pad(i + 1)}</span>
                <a href={`#${item.id}`} className={LINK}>
                  {item.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mt-14 pb-4">
          <Section id="glance">
            <Facts
              rows={[
                ["Chain", "Arc mainnet, chain id 5042"],
                [
                  "Quote token",
                  "Set per launch from an approved list. The site launches in USDC: on Arc the gas token itself is USDC. A token joins the list by Safe approval, or on its own after six hourly checks pass.",
                ],
                ["Venue", "Uniswap v4. Fee tier 1% (10000), tick spacing 200."],
                ["Pool opens", "In the launch transaction. Any router can trade it from block one."],
                [
                  "Bonding curve",
                  "None. No curve contract, no virtual reserves. The whole supply sits in one v4 position above the opening price, and buys walk the price up through it.",
                ],
                ["Supply", "1,000,000,000 per launch, 18 decimals"],
                ["Opening market cap", "$2,500 (FDV)"],
                ["Dev buy", "Optional, inside the launch transaction, up to 4x the opening price. Pulled from an approval."],
                ["Bond (graduation)", "$45,000 market cap, about $10,100 of net buying"],
                ["Migration", "None. Same pool before and after bonding."],
                ["Launch fee", "None. Gas only."],
                ["Creator tax", "Buy and sell set separately, each 0 to 10%. Permanent."],
                ["Snipe protection", "Opening tax on buys and sells: 99% at second 0, 0% from second 3"],
                ["Transfers", "Untaxed"],
                [
                  "LP",
                  "Locked forever. No owner, no withdraw, no rescue. Its fees are harvested permissionlessly and split like the tax.",
                ],
                [
                  "Admin",
                  "Token: none. Portal: 2-of-3 Safe, future launches only. Contract changes wait 4 hours; quote approvals are instant.",
                ],
                ["Token page", <Code>{"https://arguspad.io/token/<address>"}</Code>],
                [
                  "ABIs and addresses",
                  <a href="/argus-v4.json" className={LINK}>
                    /argus-v4.json
                  </a>,
                ],
              ]}
            />
            <Older>
              The two legacy v3 Portals are a different product: the tax sits inside the token and
              applies to every transfer, and the creator can lower it. Everything else here
              describes the current line.
            </Older>
          </Section>

          <Section id="lifecycle">
            <Steps
              items={[
                [
                  "Create",
                  "Name, ticker, image, taxes and split. Gas only. A dev buy adds an approval, one confirmation where the wallet can batch.",
                ],
                ["Trade on Uniswap v4", "The pool opens in that same transaction. Any router can trade it."],
                ["Bond", "At $45,000 market cap the hook flags the token bonded, inside that swap."],
                ["Keep trading", "Same pool, same rates. Nothing migrates. The LP stays locked."],
              ]}
            />
            <Figure
              src="/docs/fig-launch.png"
              alt="Diagram of the launch transaction in block N: mint the supply, one position above the opening price, the locker, then the creator's first buy up to 4x the open. Block N-1 has no pool; block N+1 is open to everyone."
              caption="One transaction: no block has the pool without the creator's buy."
            />
            <Stats
              items={[
                ["Supply", "1B"],
                ["Opening cap", "$2,500"],
                ["Dev buy limit", "4x price"],
                ["Cap at limit", "$10,000"],
              ]}
            />
            <Sub>Dev buy</Sub>
            <Bullets
              items={[
                "Optional first buy inside the launch transaction. No block exists with the pool and without it, so it cannot be front-run.",
                "Bounded by price, not supply: at most 4x the opening price, so a $10,000 market cap. There is no supply cap.",
                "Paid in the launch's quote token. The Portal pulls it from an approval, so approve first; the launch itself carries no value.",
                "One confirmation where the wallet supports batched calls (EIP-5792), two where it does not. The launch is one transaction either way.",
                "An oversized amount fills to the limit and the rest is refunded. The launch does not revert.",
                "Exempt from the opening tax.",
              ]}
            />
          </Section>

          <Section id="snipe">
            <Figure
              src="/docs/fig-snipe.png"
              alt="Chart of the opening tax falling from 99% to zero over the first three seconds after launch."
              caption="A wall for about two blocks, a formality after."
            />
            <Table
              head={["Second after launch", "Blocks, about", "Opening tax"]}
              rows={[
                ["0", "2", "99%"],
                ["1", "2", "6.18%"],
                ["2", "2", "0.19%"],
                ["3 onward", "All after", "0%"],
              ]}
            />
            <p className="text-[13px] leading-[1.6] text-muted">
              Rate in bps: <Code>{"9900 >> ((elapsed * 14) / 3)"}</Code>, where{" "}
              <Code>{"elapsed = block.timestamp - launchedAt"}</Code>. Hook constants, not readable
              on chain. Arc makes about 2 blocks a second.
            </p>
            <Bullets
              items={[
                "Applies to buys and sells.",
                "Exempt: the Portal (so the creator's in-launch buy) and the launch's split contract.",
                "Paid to the Argus treasury, not the creator or holders.",
                "Creator tax plus opening tax is capped at 99% of the leg.",
              ]}
            />
          </Section>

          <Section id="bond">
            <Figure
              src="/docs/fig-bond.png"
              alt="Diagram of bonding: the swap that carries the price across the milestone writes the bonded flag in the same transaction."
              caption="Bonded inside the swap that crosses $45,000. No crank, no migration."
            />
            <Stats
              items={[
                ["Opening cap", "$2,500"],
                ["Bond at", "$45,000"],
                ["Net buying", "~$10,100"],
                ["Migration", "None"],
              ]}
            />
            <Bullets
              items={[
                <>
                  $45,000 market cap on every launch. Recorded on chain per launch as{" "}
                  <Code>tickBond</Code>, so read it rather than assume it.
                </>,
                <>
                  The hook writes <Code>bonded</Code> inside the swap that crosses the milestone.
                  No crank, no bot, nobody can miss it.
                </>,
                "Written once, never cleared, whatever the price does after.",
                "Nothing migrates: no second pool, no LP move, no migration fee, no rate change.",
              ]}
            />
          </Section>

          <Section id="fees">
            <Table
              className="min-w-[520px]"
              head={["Fee", "Rate", "Goes to"]}
              rows={[
                ["Pool fee", "1% of every swap", "Locked LP, harvested to the split"],
                ["Buy tax", "0 to 10%, set by the creator", "The split"],
                ["Sell tax", "0 to 10%, set by the creator", "The split"],
                ["Argus share", "10% of the tax and the LP fees", "Argus treasury, before the split"],
                ["Opening tax", "99% to 0% in 3 seconds", "Argus treasury"],
                ["Router fee", "The router's own, about 1% on most Arc routers", "The router, not Argus"],
                ["Launch fee", "None, gas only", ""],
                ["Migration fee", "None", ""],
                ["Transfer tax", "None. The tax applies only to trades; transfers are untaxed.", ""],
              ]}
            />
            <Bullets
              items={[
                "Buy and sell tax are independent. The contract refuses only both at zero; the site offers 1 to 10%.",
                "Permanent: the hook has no owner and no function to change a rate, up or down.",
                "The hook takes the tax inside the swap. v4 settles balances as internal claims, so a transfer tax cannot work on v4.",
                "The Argus 10% is fixed in the Portal and immutable.",
              ]}
            />
            <Figure
              src="/docs/create-tax.jpg"
              alt="The launch form's tax section: buy and sell tax sliders, and an allocation split between creator funds, buyback and burn, and dividends."
              caption="The launch form: buy tax, sell tax and split. Final once launched."
            />
          </Section>

          <Section id="split">
            <Figure
              src="/docs/fig-fees.png"
              alt="Diagram of where the money goes: tax and LP fees reach the split contract, Argus takes 10%, and the rest divides into four shares."
              caption="Tax and LP fees take one route: Argus 10%, then four shares."
            />
            <Stats
              items={[
                ["Pool fee", "1%"],
                ["Buy, sell tax", "0 to 10%"],
                ["Argus share", "10%"],
                ["To the shares", "90%"],
              ]}
            />
            <p>
              Tax and LP fees land in the same split contract. After Argus&rsquo;s 10%, four shares
              set at launch divide the rest and must total exactly 100%.
            </p>
            {/* THE SAME WORDS THE LAUNCH FORM USES ("Creator Funds Wallet",
                "Buyback and Burn", "Dividends"), so a reader does not have to
                map one set of names onto another.

                THE FOURTH IS LISTED EVEN THOUGH THE FORM HIDES IT. The contract
                requires four shares summing to 100%, which is what anyone
                launching against it directly meets; `app/create/page.tsx` pins
                `liquidity` at 0 in DEFAULT_ALLOC, so site launches split three
                ways. */}
            <Table
              className="min-w-[480px]"
              head={["Share", "Paid as", "Goes to"]}
              rows={[
                ["Creator funds", "USDC", "A wallet fixed at launch, never changeable"],
                ["Buyback and burn", "Market buy of the token", "The dead address"],
                ["Dividends", "USDC", "Holders, pro rata"],
                ["Liquidity", "Added to the position", "The locked LP. The site sends 0% today."],
              ]}
            />
          </Section>

          <Section id="payouts">
            <Facts
              rows={[
                ["Source", "The tax and the LP fees, landing in the launch's split contract inside every trade"],
                ["Collected by", <><Code>distribute()</Code>, permissionless</>],
                [
                  "Schedule",
                  "The Argus keeper calls it automatically when the pending amount is worth the gas: a threshold, not a clock. A creator never needs to call it, and should not.",
                ],
                ["Holders", "USDC pushed pro rata to balance when a distribution lands. No staking, no opt-in, no claim."],
                [
                  "Creator funds",
                  <>
                    Credited in the split contract, then claimed by the creator from the token page.
                    The keeper does not claim it for them. <Code>claim(creator)</Code> is
                    permissionless and always pays the creator, so anyone may call it.
                  </>,
                ],
                ["Retroactive", "No. Only distributions that land while you hold."],
                ["Failed push", "Parked. Only its owner can withdraw it."],
                ["Excluded", "The pool, the split contract, the burn address, balances under the launch's dust minimum"],
                ["Dividend setup", "A dividend share needs a rewards registry configured first. The site sends that transaction."],
              ]}
            />
            {/* THE A-2 AND F-2 DISCLOSURES, kept to two sentences on purpose.
                `distribute()` runs a netting swap through the launch's own pool
                and anyone can choose its block, so it fills at whatever price it
                finds. The second sentence says "held down across several
                payouts" rather than "repeated" because an attacker pays the
                displacement ONCE and collects on every payout while it stands:
                a per-block bound limits the rate, not the total. Do not add a
                mitigating clause about the market closing the gap; that was
                measured on live Arc and is absent (0.29 bps of depth per block
                on the busiest pool, 0 on a new one).

                The audit's percentages (0.2% of depth sold costs 0.29%, 12%
                costs 14.58%) are NOT quoted: they were measured with a
                hand-placed pot at a zero tax rate, which no live launch runs. */}
            {/* 🔴 WHY A CREATOR IS TOLD NOT TO CRANK, WHICH IS NOT ABOUT GAS.
                This row used to end "Anyone else may call it too", which is true
                of the contract and was read as an instruction. ARGOS's creator
                called distribute() thirteen times in 28 hours alongside the
                keeper's thirteen, and every one of theirs was reported by
                trading bots as a DEV SELL - because a bot labels whoever
                submitted the transaction, not whose tokens moved. The tokens
                came out of the splitter and never touched the creator's
                balance, but the badge said otherwise and their holders saw a
                founder dumping. The permissionlessness is a safety property, not
                a workflow, and the docs now say so. */}
            <p className="text-[14px] leading-[1.6] text-muted">
              <span className="font-semibold text-bone">Creators: let the keeper do it.</span>{" "}
              <Code>distribute()</Code> is permissionless so that the pad cannot hold anyone&apos;s
              fees hostage, not because a creator is meant to run it. The keeper already does, on
              every launch. A creator who calls it themselves is recorded as the sender of the
              swap it performs, and trading bots label that a dev sell even though the tokens come
              out of the split contract and never touch the creator&apos;s balance.
            </p>
            <p className="text-[14px] leading-[1.6] text-muted">
              <span className="font-semibold text-bone">Known limitation.</span>{" "}
              <Code>distribute()</Code> sells at the price in the block it lands in, so a large sell
              just before it makes it yield less. The swap is capped as a fraction of pool depth per
              block, which keeps the effect small, but nothing caps what a price held down across
              several payouts adds up to.
            </p>
          </Section>

          <Section id="change">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="rounded-card border border-line bg-card p-4 text-[14px]">
                <Sub>Admin can change</Sub>
                <p className="mt-1 text-[13px] text-muted">Future launches only</p>
                <div className="mt-3">
                  <Bullets
                    items={[
                      "Hook code, timelocked",
                      "Splitter implementation, timelocked",
                      "Locker implementation, timelocked",
                      "Approved quote tokens, instant",
                    ]}
                  />
                </div>
              </div>
              <div className="rounded-card border border-line bg-card p-4 text-[14px]">
                <Sub>Nobody can change</Sub>
                <p className="mt-1 text-[13px] text-muted">On any launched token</p>
                <div className="mt-3">
                  <Bullets
                    items={[
                      "Its hook, splitter, locker and quote token",
                      "Tax rates, up or down",
                      "The creator funds wallet",
                      "The locked LP principal",
                      "Treasury address, Argus 10%, dev-buy ceiling",
                      "Owner, pause, blacklist, mint, upgrade: none exist",
                    ]}
                  />
                </div>
              </div>
            </div>
            <Facts
              rows={[
                ["Admin", "2-of-3 Safe, on the Portal. The token has none."],
                [
                  "Timelock",
                  <>
                    Contract changes are queued as <Code>PointerQueued</Code>, executable no sooner
                    than 4 hours later as <Code>PointerChanged</Code>
                  </>,
                ],
                ["Delay", "Can be raised to 30 days. Never lowered."],
                [
                  "Quote tokens",
                  <>
                    Two ways in. The Safe approves or revokes one instantly, no timelock, as{" "}
                    <Code>QuoteApproved</Code> and <Code>QuoteRevoked</Code>. Or anyone nominates one
                    and it admits itself, no signature, after six hourly checks over 6 hours: $250k
                    market cap for an Argus launch, or $30k of locked liquidity otherwise. It keeps
                    the lowest reading, so the bar has to hold for the whole window. A missed hour
                    lapses the nomination rather than delaying it, and anyone can challenge a live
                    one. USDC can never be revoked.
                  </>,
                ],
                [
                  "Launched tokens",
                  "Out of reach. The pointers and the quote token are read once, inside the launch transaction.",
                ],
              ]}
            />
            <Older>On the legacy v3 Portals the creator can lower the tax.</Older>
          </Section>

          {/* 🔴 PORTAL #6, DEPLOYED 2026-09-11 (UTC) AT BLOCK 20,240,260. The five
              older Portals are not deprecated in any sense that matters to an
              indexer: the tokens they launched point at them forever, and no
              admin on any of them can reach a launched token. Index all six.
              Addresses are EIP-55 from viem `getAddress`, not hand-typed. */}
          <Section id="contracts">
            <Facts
              rows={[
                [
                  "Portal (factory)",
                  <>
                    <Addr>0xA5628A11c412596E1f63b75a2C0284F843C549d6</Addr>
                    <span className="block text-[12px] text-muted">Current, from block 20,240,260</span>
                  </>,
                ],
                ["v4 PoolManager", <Addr>0x8366a39CC670B4001A1121B8F6A443A643e40951</Addr>],
                ["v4 PositionManager", <Addr>0x6049c9a0e26405C0985f9E3685C87d0aE917f82B</Addr>],
                ["Universal Router", <Addr>0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1</Addr>],
                ["StateView", <Addr>0xF3334192D15450CdD385c8B70e03f9A6bD9E673b</Addr>],
                ["USDC", <Addr>0x3600000000000000000000000000000000000000</Addr>],
                ["Argus treasury", <Addr>0x934DEA9Ab179De155db10519aA89a8C418C50705</Addr>],
                ["LaunchConfig", <Addr>0x8Bf56C35faEA89D81E8eEe45c2FfB3994148A840</Addr>],
                ["Admin (2-of-3 Safe)", <Addr>0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB</Addr>],
              ]}
            />
            <p className="text-[14px] leading-[1.6]">
              Per launch, deployed in the launch transaction: the token, its hook, its split contract
              and its locker. Read them from the launch record, never from the Portal&rsquo;s
              current pointers.
            </p>
            <Sub>Older Portals, still live</Sub>
            <Table
              className="min-w-[600px]"
              head={["Portal", "Line", "From block"]}
              rows={[
                [<Addr>0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E</Addr>, "Hooked v4", "20,081,606"],
                [<Addr>0xa36c443A797771Df82533B8B4A86F0AFfd970862</Addr>, "Hooked v4", "19,690,658"],
                [<Addr>0x7A17Ab0106C46C0be30623F3EB7F299CC0058338</Addr>, "Hooked v4", "19,674,154"],
                [<Addr>0xBed9880A0ba12722ba4b8791c0B6F8c74338246C</Addr>, "Legacy v3", "19,056,397"],
                [<Addr>0x0F1C7Cb26D6cD36BD4189E41947658b39437587A</Addr>, "Legacy v3", "18,817,867"],
              ]}
            />
          </Section>

          {/* `argus-v4.json` is GENERATED from the compiled artifacts by
              `contracts-ark/tools/abi-bundle.mjs`, whose `--verify` pass re-reads
              every address FROM THE PORTAL and checks each artifact's bytecode
              against `eth_getCode`. That is why the bullet can say "verified".
              Regenerate it with that tool; do not hand-edit the JSON. */}
          <Section id="integrate">
            <Bullets
              items={[
                <>
                  <a href="/argus-v4.json" className={LINK}>
                    /argus-v4.json
                  </a>
                  : ABIs and every address, generated and verified against deployed bytecode.
                </>,
                <>
                  <a href="/argus-v4-example.mjs" className={LINK}>
                    /argus-v4-example.mjs
                  </a>
                  : a runnable, read-only example.
                </>,
                <>
                  Call <Code>LAUNCH_STRUCT_WORDS()</Code> before decoding a launch record. The
                  current Portal answers 11, the two hooked Portals before it answer 10, older
                  Portals revert. Legacy records are also ten words, of different types, so either
                  decode succeeds and returns garbage.
                </>,
                <>
                  The eleventh word is the launch&rsquo;s quote token. Build the pool key, prices and
                  decimals from it, not from a constant.
                </>,
                <>
                  Uniswap v4 <Code>Swap</Code> amounts are signed from the swapper&rsquo;s side,
                  opposite of v3: on v4 a buy has the token leg &gt; 0.
                </>,
                "Pool legs are in the quote token's decimals. USDC is 6 as an ERC-20 and 18 natively, one balance.",
                <>
                  Creator funds: <Code>Accrued</Code> when credited, <Code>Claimed</Code> when{" "}
                  <Code>claim(creator)</Code> delivers them, both on the launch&rsquo;s split contract.
                </>,
                <>
                  <Code>PointerQueued</Code>, <Code>PointerChanged</Code>, <Code>QuoteApproved</Code>{" "}
                  and <Code>QuoteRevoked</Code> only matter for predicting future launches. Launched
                  tokens never follow them.
                </>,
              ]}
            />
          </Section>
        </div>
      </div>
    </main>
  );
}
